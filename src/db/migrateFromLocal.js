import { db, DEFAULT_PIN, DEFAULT_STALL_INFO, ensureDefaultSettings } from './db';
import { INITIAL_PRODUCTS } from '../data/seedData';
import { toSaleDate, getWeekday } from '../utils/dateUtils';
import { apportionDiscountToItems, findMatchingProduct } from '../utils/stockMath';
import { hashPin } from '../utils/pinCrypto';

const LEGACY_KEYS = {
  PRODUCTS: 'malayalee_club_products_v1',
  BILLS: 'malayalee_club_bills_v1',
  BILL_COUNTER: 'malayalee_club_bill_counter_v1',
  ADMIN_PIN: 'malayalee_club_admin_pin_v1',
  STALL_INFO: 'malayalee_club_stall_info_v1'
};

const safeParseJSON = (raw, fallback) => {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
};

const makeId = () => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

/**
 * Migrate legacy localStorage data into IndexedDB (idempotent).
 * Keeps legacy localStorage keys intact for safe rollback.
 */
export const migrateFromLocalStorage = async (
  database = db,
  storage = typeof localStorage !== 'undefined' ? localStorage : null
) => {
  const migrationFlag = await database.settings.get('migrationDone');
  if (migrationFlag?.value === true) {
    await ensureDefaultSettings(database);
    return { alreadyMigrated: true };
  }

  const now = new Date().toISOString();

  // Read any existing legacy localStorage values
  const legacyProductsRaw = storage ? storage.getItem(LEGACY_KEYS.PRODUCTS) : null;
  const legacyBillsRaw = storage ? storage.getItem(LEGACY_KEYS.BILLS) : null;
  const legacyCounterRaw = storage ? storage.getItem(LEGACY_KEYS.BILL_COUNTER) : null;
  const legacyPinRaw = storage ? storage.getItem(LEGACY_KEYS.ADMIN_PIN) : null;
  const legacyStallRaw = storage ? storage.getItem(LEGACY_KEYS.STALL_INFO) : null;

  const parsedProducts = safeParseJSON(legacyProductsRaw, null);
  const sourceProducts = Array.isArray(parsedProducts) && parsedProducts.length > 0
    ? parsedProducts
    : INITIAL_PRODUCTS;

  const parsedBills = safeParseJSON(legacyBillsRaw, []);
  const sourceBills = Array.isArray(parsedBills) ? parsedBills : [];

  const parsedStall = safeParseJSON(legacyStallRaw, null);
  const stallInfo = parsedStall && typeof parsedStall === 'object'
    ? { ...DEFAULT_STALL_INFO, ...parsedStall }
    : DEFAULT_STALL_INFO;

  const parsedCounter = parseInt(legacyCounterRaw || '1001', 10);
  const billCounter = Number.isFinite(parsedCounter) && parsedCounter >= 1001 ? parsedCounter : 1001;

  const pinHash = await hashPin(legacyPinRaw || DEFAULT_PIN);

  // Prepare records outside transaction
  const normalizedProducts = sourceProducts.map((p, idx) => ({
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

  const billRows = [];
  const billItemRows = [];
  const billEventRows = [];
  const movementRows = [];

  // Seed opening movements if products have opening stock
  normalizedProducts.forEach((p) => {
    if (p.openingQty > 0) {
      movementRows.push({
        id: makeId(),
        productId: p.id,
        type: 'opening',
        qtyDelta: p.openingQty,
        billId: null,
        saleDate: toSaleDate(now),
        reason: 'Migrated opening stock',
        createdAt: p.createdAt || now
      });
    }
  });

  // Backfill bills, bill_items, stock_movements, and initial bill_events
  const seenBillNos = new Set();
  sourceBills.forEach((b, idx) => {
    const createdAt = b.createdAt || b.dateTime || now;
    const saleDate = b.saleDate || toSaleDate(createdAt);
    const weekday = b.weekday || getWeekday(saleDate);
    const billId = b.id || makeId();
    let billNo = b.billNo || `BILL-${1001 + idx}`;
    while (seenBillNos.has(billNo)) {
      billNo = `${billNo}-${idx}`;
    }
    seenBillNos.add(billNo);

    const status = b.status === 'void' ? 'void' : 'active';
    const rawItems = Array.isArray(b.items) ? b.items : [];
    const calcSubtotal =
      b.subtotal !== undefined
        ? Number(b.subtotal)
        : rawItems.reduce((sum, i) => sum + (parseFloat(i.rate) || 0) * (parseInt(i.qty, 10) || 0), 0);
    const grandTotal = b.grandTotal !== undefined ? Number(b.grandTotal) : calcSubtotal;
    const extraDiscount =
      b.extraDiscount !== undefined
        ? Number(b.extraDiscount)
        : b.discount !== undefined
        ? Number(b.discount)
        : Math.max(0, calcSubtotal - grandTotal);

    const apportioned = apportionDiscountToItems(rawItems, grandTotal);

    const billRow = {
      id: billId,
      billNo,
      createdAt,
      saleDate,
      weekday,
      stallName: b.stallName || b.stallInfo?.stallName || stallInfo.stallName,
      stallInfo: b.stallInfo || stallInfo,
      customerName: b.customerName || undefined,
      customerPhone: b.customerPhone || undefined,
      paymentMode: b.paymentMode || 'Cash',
      subtotal: calcSubtotal,
      extraDiscount,
      customTotal: b.customTotal ?? null,
      grandTotal,
      cashReceived: b.cashReceived ?? b.cashGiven ?? null,
      changeReturned: b.changeReturned ?? b.changeToReturn ?? null,
      status,
      isEdited: Boolean(b.isEdited),
      editedAt: b.editedAt || null,
      editReason: b.editReason || undefined,
      voidedAt: b.voidedAt || (status === 'void' ? createdAt : null),
      voidReason: b.voidReason || undefined,
      deviceId: b.deviceId || 'local-counter',
      syncedAt: b.syncedAt || null
    };

    billRows.push(billRow);

    const itemsForSnapshot = apportioned.map((item) => {
      const matched = findMatchingProduct(normalizedProducts, item);
      const itemRow = {
        id: makeId(),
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
      };
      billItemRows.push(itemRow);

      if (itemRow.productId && status !== 'void') {
        movementRows.push({
          id: makeId(),
          productId: itemRow.productId,
          type: 'sale',
          qtyDelta: -itemRow.qty,
          billId,
          saleDate,
          reason: `Migrated bill ${billNo}`,
          createdAt
        });
      }

      return itemRow;
    });

    billEventRows.push({
      id: makeId(),
      billId,
      type: 'create',
      before: null,
      after: { ...billRow, items: itemsForSnapshot },
      at: createdAt
    });
  });

  await database.transaction(
    'rw',
    [database.products, database.bills, database.bill_items, database.stock_movements, database.bill_events, database.settings],
    async () => {
      const existingProdCount = await database.products.count();
      const existingBillCount = await database.bills.count();

      if (existingProdCount === 0 && normalizedProducts.length > 0) {
        await database.products.bulkPut(normalizedProducts);
      }
      if (existingBillCount === 0 && billRows.length > 0) {
        await database.bills.bulkPut(billRows);
        if (billItemRows.length > 0) await database.bill_items.bulkPut(billItemRows);
        if (billEventRows.length > 0) await database.bill_events.bulkPut(billEventRows);
      }
      if (movementRows.length > 0 && (await database.stock_movements.count()) === 0) {
        await database.stock_movements.bulkPut(movementRows);
      }

      await database.settings.put({ key: 'billCounter', value: billCounter, updatedAt: now });
      await database.settings.put({ key: 'stallInfo', value: stallInfo, updatedAt: now });
      await database.settings.put({ key: 'savedStalls', value: [stallInfo], updatedAt: now });
      await database.settings.put({ key: 'adminPinHash', value: pinHash, updatedAt: now });
      await database.settings.put({ key: 'schemaVersion', value: 3, updatedAt: now });
      await database.settings.put({
        key: 'migrationDone',
        value: true,
        migratedBillsCount: billRows.length,
        migratedProductsCount: normalizedProducts.length,
        updatedAt: now
      });
    }
  );

  // Request persistent storage so the browser avoids evicting IndexedDB
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      await navigator.storage.persist();
    }
  } catch {
    // Persistence API is optional
  }

  return {
    alreadyMigrated: false,
    migratedProductsCount: normalizedProducts.length,
    migratedBillsCount: billRows.length
  };
};
