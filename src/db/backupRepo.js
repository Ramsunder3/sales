import { db, DEFAULT_PIN, DEFAULT_STALL_INFO, enqueueSyncOutbox } from './db';
import { INITIAL_PRODUCTS } from '../data/seedData';
import { toSaleDate, getWeekday } from '../utils/dateUtils';
import { apportionDiscountToItems, findMatchingProduct } from '../utils/stockMath';
import { hashPin } from '../utils/pinCrypto';

const makeId = () => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const getBackupTables = (database) => {
  const tables = [
    database.products,
    database.bills,
    database.bill_items,
    database.stock_movements,
    database.bill_events,
    database.settings
  ];
  if (database.sync_outbox) tables.push(database.sync_outbox);
  return tables;
};

/**
 * Build a complete JSON backup payload covering all IndexedDB tables and settings.
 */
export const buildFullBackupPayload = async (database = db) => {
  const [products, bills, bill_items, stock_movements, bill_events, settingsRows] =
    await Promise.all([
      database.products.toArray(),
      database.bills.toArray(),
      database.bill_items.toArray(),
      database.stock_movements.toArray(),
      database.bill_events.toArray(),
      database.settings.toArray()
    ]);

  const settingsMap = {};
  for (const row of settingsRows) {
    settingsMap[row.key] = row.value;
  }

  const itemsByBill = new Map();
  for (const item of bill_items) {
    const list = itemsByBill.get(item.billId) || [];
    list.push(item);
    itemsByBill.set(item.billId, list);
  }
  const hydratedBills = bills.map((b) => ({
    ...b,
    dateTime: b.createdAt,
    items: itemsByBill.get(b.id) || []
  }));

  const exportedAt = new Date().toISOString();
  await database.settings.put({ key: 'lastBackupAt', value: exportedAt, updatedAt: exportedAt });
  await database.settings.put({
    key: 'billsAtLastBackup',
    value: bills.length,
    updatedAt: exportedAt
  });

  return {
    app: 'KRL Consolidates POS',
    version: '2.0',
    exportedAt,
    products: products.sort((a, b) => (a.srNo || 0) - (b.srNo || 0)),
    bills: hydratedBills,
    bill_items,
    stock_movements,
    bill_events,
    stallInfo: settingsMap.stallInfo || DEFAULT_STALL_INFO,
    billCounter: settingsMap.billCounter || 1001,
    settings: settingsRows.filter((s) => s.key !== 'adminPinHash')
  };
};

/**
 * Validate and restore a full JSON backup (supports both v2 IndexedDB and v1 legacy format).
 */
export const restoreFullBackup = async (payload, database = db) => {
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.products)) {
    throw new Error('Invalid backup format: missing products array.');
  }

  const now = new Date().toISOString();

  const normalizedProducts = payload.products.map((p, idx) => ({
    ...p,
    id: p.id || `PROD-${String(idx + 1).padStart(2, '0')}`,
    srNo: p.srNo || idx + 1,
    openingQty: parseInt(p.openingQty, 10) || 0,
    alreadySoldYesterday: parseInt(p.alreadySoldYesterday, 10) || 0,
    currentStock: parseInt(p.currentStock, 10) || 0,
    mrp: parseFloat(p.mrp) || 0,
    isActive: p.isActive !== false,
    createdAt: p.createdAt || now,
    updatedAt: p.updatedAt || now
  }));

  const rawBills = Array.isArray(payload.bills) ? payload.bills : [];
  const billRows = [];
  const itemRows = Array.isArray(payload.bill_items) ? [...payload.bill_items] : [];
  const hasSeparateItems = Array.isArray(payload.bill_items) && payload.bill_items.length > 0;

  let highestBillNum = parseInt(payload.billCounter || 1001, 10) || 1001;

  for (const b of rawBills) {
    const billId = b.id || makeId();
    const createdAt = b.createdAt || b.dateTime || now;
    const saleDate = b.saleDate || toSaleDate(createdAt);
    const weekday = b.weekday || getWeekday(saleDate);
    const billNo = b.billNo || `BILL-${highestBillNum++}`;

    const numMatch = String(billNo).match(/(\d+)$/);
    if (numMatch) {
      const n = parseInt(numMatch[1], 10);
      if (n >= highestBillNum) highestBillNum = n + 1;
    }

    const billRow = {
      id: billId,
      billNo,
      createdAt,
      saleDate,
      weekday,
      customerName: b.customerName || undefined,
      customerPhone: b.customerPhone || undefined,
      paymentMode: b.paymentMode || 'Cash',
      subtotal: Number(b.subtotal ?? b.grandTotal ?? 0),
      extraDiscount: Number(b.extraDiscount ?? b.discount ?? 0),
      customTotal: b.customTotal ?? null,
      grandTotal: Number(b.grandTotal ?? 0),
      cashReceived: b.cashReceived ?? b.cashGiven ?? null,
      changeReturned: b.changeReturned ?? b.changeToReturn ?? null,
      status: b.status === 'void' ? 'void' : 'active',
      isEdited: Boolean(b.isEdited),
      editedAt: b.editedAt || null,
      editReason: b.editReason || undefined,
      voidedAt: b.voidedAt || null,
      voidReason: b.voidReason || undefined,
      deviceId: b.deviceId || 'local-counter',
      syncedAt: b.syncedAt || null
    };
    billRows.push(billRow);

    if (!hasSeparateItems && Array.isArray(b.items)) {
      const apportioned = apportionDiscountToItems(b.items, billRow.grandTotal);
      for (const item of apportioned) {
        const matched = findMatchingProduct(normalizedProducts, item);
        itemRows.push({
          id: item.id || makeId(),
          billId,
          saleDate,
          productId: matched ? matched.id : item.productId || null,
          name: item.name,
          brand: item.brand || matched?.brand || 'Other',
          weight: item.weight || matched?.weight || '-',
          qty: item.qty,
          rate: item.rate,
          amount: item.amount,
          lineDiscountShare: item.lineDiscountShare,
          netAmount: item.netAmount
        });
      }
    }
  }

  const movements = Array.isArray(payload.stock_movements) ? payload.stock_movements : [];
  const events = Array.isArray(payload.bill_events) ? payload.bill_events : [];
  const stallInfo = payload.stallInfo
    ? { ...DEFAULT_STALL_INFO, ...payload.stallInfo }
    : DEFAULT_STALL_INFO;

  await database.transaction('rw', getBackupTables(database), async () => {
    await database.products.clear();
    await database.bills.clear();
    await database.bill_items.clear();
    await database.stock_movements.clear();
    await database.bill_events.clear();

    if (normalizedProducts.length > 0) await database.products.bulkPut(normalizedProducts);
    if (billRows.length > 0) await database.bills.bulkPut(billRows);
    if (itemRows.length > 0) await database.bill_items.bulkPut(itemRows);
    if (movements.length > 0) await database.stock_movements.bulkPut(movements);
    if (events.length > 0) await database.bill_events.bulkPut(events);

    if (Array.isArray(payload.settings)) {
      for (const s of payload.settings) {
        if (s?.key && s.key !== 'adminPinHash') {
          await database.settings.put(s);
        }
      }
    }

    await database.settings.put({
      key: 'stallInfo',
      value: stallInfo,
      updatedAt: now
    });
    await database.settings.put({
      key: 'billCounter',
      value: highestBillNum,
      updatedAt: now
    });
    await database.settings.put({ key: 'migrationDone', value: true, updatedAt: now });

    await enqueueSyncOutbox(database, 'full_restore', {
      products: normalizedProducts,
      bills: billRows,
      bill_items: itemRows,
      stock_movements: movements,
      bill_events: events,
      stallInfo
    });
  });

  return {
    productsCount: normalizedProducts.length,
    billsCount: billRows.length,
    billCounter: highestBillNum
  };
};

/**
 * Reset the database back to original seed defaults.
 */
export const resetDatabaseToDefaults = async (database = db) => {
  const now = new Date().toISOString();
  const defaultPinHash = await hashPin(DEFAULT_PIN);

  const seedProducts = INITIAL_PRODUCTS.map((p) => ({
    ...p,
    isActive: true,
    createdAt: now,
    updatedAt: now
  }));

  await database.transaction('rw', getBackupTables(database), async () => {
    await database.products.clear();
    await database.bills.clear();
    await database.bill_items.clear();
    await database.stock_movements.clear();
    await database.bill_events.clear();
    await database.settings.clear();
    if (database.sync_outbox) await database.sync_outbox.clear();

    await database.products.bulkPut(seedProducts);
    await database.settings.put({ key: 'billCounter', value: 1001, updatedAt: now });
    await database.settings.put({ key: 'stallInfo', value: DEFAULT_STALL_INFO, updatedAt: now });
    await database.settings.put({ key: 'savedStalls', value: [DEFAULT_STALL_INFO], updatedAt: now });
    await database.settings.put({ key: 'adminPinHash', value: defaultPinHash, updatedAt: now });
    await database.settings.put({ key: 'schemaVersion', value: 3, updatedAt: now });
    await database.settings.put({ key: 'migrationDone', value: true, updatedAt: now });

    await enqueueSyncOutbox(database, 'full_restore', {
      products: seedProducts,
      bills: [],
      bill_items: [],
      stock_movements: [],
      bill_events: [],
      stallInfo: DEFAULT_STALL_INFO
    });
  });
};
