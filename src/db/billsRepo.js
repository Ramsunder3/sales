import { db, enqueueSyncOutbox } from './db';
import { toSaleDate, getWeekday } from '../utils/dateUtils';
import {
  apportionDiscountToItems,
  applySaleToProducts,
  applyVoidToProducts,
  computeEditDeltas,
  findMatchingProduct
} from '../utils/stockMath';

const makeId = () => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const getTables = (database) => {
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
 * Hydrate raw bill rows with their bill_items rows, sorted newest-first.
 */
export const hydrateBills = (billRows = [], itemRows = []) => {
  const itemsByBillId = new Map();
  for (const item of itemRows) {
    const list = itemsByBillId.get(item.billId) || [];
    list.push(item);
    itemsByBillId.set(item.billId, list);
  }

  return [...billRows]
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
    .map((b) => ({
      ...b,
      dateTime: b.createdAt,
      discount: b.extraDiscount ?? 0,
      cashGiven: b.cashReceived ?? undefined,
      changeToReturn: b.changeReturned ?? undefined,
      items: itemsByBillId.get(b.id) || []
    }));
};

export const getAllBillsWithItems = async (database = db) => {
  const [billRows, itemRows] = await Promise.all([
    database.bills.toArray(),
    database.bill_items.toArray()
  ]);
  return hydrateBills(billRows, itemRows);
};

export const getBillEvents = async (billId, database = db) => {
  const events = await database.bill_events.where('billId').equals(billId).toArray();
  return events.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());
};

/**
 * Atomically create a bill, insert apportioned bill_items, deduct stock,
 * log stock_movements + bill_events, increment counter, and enqueue cloud sync.
 */
export const createBillAtomic = async (billInput, database = db) => {
  const createdAt = billInput.createdAt || billInput.dateTime || new Date().toISOString();
  const saleDate = billInput.saleDate || toSaleDate(createdAt);
  const weekday = billInput.weekday || getWeekday(saleDate);
  const billId = billInput.id || makeId();
  const counterPrefix = billInput.counterPrefix ? String(billInput.counterPrefix).trim().toUpperCase() : null;
  const counterKey = counterPrefix ? `billCounter_${counterPrefix}` : 'billCounter';

  return database.transaction('rw', getTables(database), async () => {
    const counterSetting = await database.settings.get(counterKey);
    const currentCounter = parseInt(counterSetting?.value ?? 1001, 10) || 1001;
    const prefixLabel = counterPrefix || 'BILL';
    const billNo = billInput.billNo || `${prefixLabel}-${currentCounter}`;

    let nextCounter = currentCounter + 1;
    const numericMatch = String(billNo).match(/(\d+)$/);
    if (numericMatch) {
      const usedNum = parseInt(numericMatch[1], 10);
      if (usedNum >= currentCounter) {
        nextCounter = usedNum + 1;
      }
    }

    const rawItems = Array.isArray(billInput.items) ? billInput.items : [];
    const subtotal =
      billInput.subtotal !== undefined
        ? Number(billInput.subtotal)
        : rawItems.reduce((s, i) => s + (parseFloat(i.rate) || 0) * (parseInt(i.qty, 10) || 0), 0);
    const grandTotal =
      billInput.grandTotal !== undefined ? Math.max(0, Number(billInput.grandTotal)) : subtotal;
    const extraDiscount =
      billInput.extraDiscount !== undefined
        ? Number(billInput.extraDiscount)
        : billInput.discount !== undefined
        ? Number(billInput.discount)
        : Math.max(0, Number((subtotal - grandTotal).toFixed(2)));

    const allProducts = await database.products.toArray();
    const stallSetting = await database.settings.get('stallInfo');
    const activeStallInfo = billInput.stallInfo || stallSetting?.value || null;
    const stallName =
      billInput.stallName?.trim() || activeStallInfo?.stallName || 'KRL Consolidates';
    const apportionedItems = apportionDiscountToItems(rawItems, grandTotal);

    const billRow = {
      id: billId,
      billNo,
      createdAt,
      saleDate,
      weekday,
      stallName,
      stallInfo: activeStallInfo ? { ...activeStallInfo, stallName } : { stallName },
      customerName: billInput.customerName?.trim() || undefined,
      customerPhone: billInput.customerPhone?.trim() || undefined,
      paymentMode: billInput.paymentMode || 'Cash',
      subtotal,
      extraDiscount,
      customTotal: billInput.customTotal ?? null,
      grandTotal,
      cashReceived: billInput.cashReceived ?? billInput.cashGiven ?? null,
      changeReturned: billInput.changeReturned ?? billInput.changeToReturn ?? null,
      status: 'active',
      isEdited: false,
      editedAt: null,
      editReason: undefined,
      voidedAt: null,
      voidReason: undefined,
      deviceId: billInput.deviceId || (counterPrefix ? `counter-${counterPrefix}` : 'local-counter'),
      syncedAt: null
    };

    const itemRows = apportionedItems.map((item) => {
      const matched = findMatchingProduct(allProducts, item);
      return {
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
    });

    const updatedProducts = applySaleToProducts(allProducts, itemRows).map((p) => ({
      ...p,
      updatedAt: createdAt
    }));

    const movements = [];
    for (const itemRow of itemRows) {
      const matched = findMatchingProduct(allProducts, itemRow);
      if (matched && itemRow.qty > 0) {
        movements.push({
          id: makeId(),
          productId: matched.id,
          type: 'sale',
          qtyDelta: -itemRow.qty,
          billId,
          saleDate,
          reason: `Sale ${billNo}`,
          createdAt
        });
      }
    }

    const hydrated = {
      ...billRow,
      dateTime: createdAt,
      discount: extraDiscount,
      cashGiven: billRow.cashReceived ?? undefined,
      changeToReturn: billRow.changeReturned ?? undefined,
      items: itemRows
    };

    const billEvent = {
      id: makeId(),
      billId,
      type: 'create',
      before: null,
      after: hydrated,
      at: createdAt
    };

    await database.bills.put(billRow);
    if (itemRows.length > 0) await database.bill_items.bulkPut(itemRows);
    if (updatedProducts.length > 0) await database.products.bulkPut(updatedProducts);
    if (movements.length > 0) await database.stock_movements.bulkPut(movements);
    await database.bill_events.put(billEvent);
    await database.settings.put({
      key: counterKey,
      value: nextCounter,
      updatedAt: createdAt
    });

    await enqueueSyncOutbox(database, 'create_bill', {
      bill: billRow,
      items: itemRows,
      movements,
      event: billEvent
    });

    return hydrated;
  });
};

/**
 * Atomically void an active bill and restore stock. Idempotent for already-void bills.
 */
export const voidBillAtomic = async (billNo, reason = 'Voided at counter', database = db) => {
  const now = new Date().toISOString();

  return database.transaction('rw', getTables(database), async () => {
    const billRow = await database.bills.where('billNo').equals(billNo).first();
    if (!billRow || billRow.status === 'void') {
      return { skipped: true };
    }

    const itemRows = await database.bill_items.where('billId').equals(billRow.id).toArray();
    const beforeSnapshot = { ...billRow, items: itemRows };

    const allProducts = await database.products.toArray();
    const restoredProducts = applyVoidToProducts(allProducts, itemRows).map((p) => ({
      ...p,
      updatedAt: now
    }));

    const movements = [];
    for (const itemRow of itemRows) {
      const matched = findMatchingProduct(allProducts, itemRow);
      if (matched && itemRow.qty > 0) {
        movements.push({
          id: makeId(),
          productId: matched.id,
          type: 'void',
          qtyDelta: itemRow.qty,
          billId: billRow.id,
          saleDate: toSaleDate(now),
          reason: reason || `Voided ${billNo}`,
          createdAt: now
        });
      }
    }

    const updatedBill = {
      ...billRow,
      status: 'void',
      voidedAt: now,
      voidReason: reason || undefined
    };

    const billEvent = {
      id: makeId(),
      billId: billRow.id,
      type: 'void',
      before: beforeSnapshot,
      after: { ...updatedBill, items: itemRows },
      at: now
    };

    await database.bills.put(updatedBill);
    if (restoredProducts.length > 0) await database.products.bulkPut(restoredProducts);
    if (movements.length > 0) await database.stock_movements.bulkPut(movements);
    await database.bill_events.put(billEvent);

    await enqueueSyncOutbox(database, 'void_bill', {
      billId: billRow.id,
      billNo: billRow.billNo,
      voidedAt: now,
      voidReason: reason || 'Voided at counter',
      movements,
      event: billEvent
    });

    return { skipped: false, bill: updatedBill };
  });
};

/**
 * Atomically update an active bill, reconcile inventory stock deltas,
 * re-apportion line discounts, and record before/after audit snapshots.
 */
export const updateBillAtomic = async (updatedBillInput, database = db) => {
  const now = new Date().toISOString();

  return database.transaction('rw', getTables(database), async () => {
    const origBill = updatedBillInput.id
      ? await database.bills.get(updatedBillInput.id)
      : await database.bills.where('billNo').equals(updatedBillInput.billNo).first();

    if (!origBill) {
      throw new Error(`Bill ${updatedBillInput.billNo} not found`);
    }
    if (origBill.status === 'void') {
      throw new Error(`Cannot edit voided bill ${origBill.billNo}`);
    }

    const origItems = await database.bill_items.where('billId').equals(origBill.id).toArray();
    const beforeSnapshot = { ...origBill, items: origItems };

    const rawNewItems = Array.isArray(updatedBillInput.items) ? updatedBillInput.items : [];
    const subtotal =
      updatedBillInput.subtotal !== undefined
        ? Number(updatedBillInput.subtotal)
        : rawNewItems.reduce((s, i) => s + (parseFloat(i.rate) || 0) * (parseInt(i.qty, 10) || 0), 0);
    const grandTotal =
      updatedBillInput.grandTotal !== undefined
        ? Math.max(0, Number(updatedBillInput.grandTotal))
        : subtotal;
    const extraDiscount =
      updatedBillInput.extraDiscount !== undefined
        ? Number(updatedBillInput.extraDiscount)
        : updatedBillInput.discount !== undefined
        ? Number(updatedBillInput.discount)
        : Math.max(0, Number((subtotal - grandTotal).toFixed(2)));

    const allProducts = await database.products.toArray();
    const apportionedItems = apportionDiscountToItems(rawNewItems, grandTotal);
    const saleDate = origBill.saleDate || toSaleDate(origBill.createdAt);

    const newItemRows = apportionedItems.map((item) => {
      const matched = findMatchingProduct(allProducts, item);
      return {
        id: makeId(),
        billId: origBill.id,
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
    });

    const { nextProducts, deltas } = computeEditDeltas(allProducts, origItems, newItemRows);
    const stampedProducts = nextProducts.map((p) => ({ ...p, updatedAt: now }));

    const movements = deltas.map((d) => ({
      id: makeId(),
      productId: d.productId,
      type: 'edit',
      qtyDelta: d.delta,
      billId: origBill.id,
      saleDate: toSaleDate(now),
      reason: updatedBillInput.editReason || `Edited ${origBill.billNo}`,
      createdAt: now
    }));

    const nextPaymentMode = updatedBillInput.paymentMode || origBill.paymentMode;
    const cashReceived =
      nextPaymentMode === 'Cash'
        ? updatedBillInput.cashReceived ?? updatedBillInput.cashGiven ?? origBill.cashReceived ?? null
        : null;
    const changeReturned =
      nextPaymentMode === 'Cash' && cashReceived !== null && cashReceived !== undefined
        ? Math.max(0, Number(cashReceived) - grandTotal)
        : null;

    const nextBillRow = {
      ...origBill,
      stallName: updatedBillInput.stallName?.trim() || origBill.stallName,
      stallInfo: updatedBillInput.stallInfo || origBill.stallInfo,
      customerName: updatedBillInput.customerName?.trim() || undefined,
      customerPhone: updatedBillInput.customerPhone?.trim() || undefined,
      paymentMode: nextPaymentMode,
      subtotal,
      extraDiscount,
      customTotal: updatedBillInput.customTotal ?? null,
      grandTotal,
      cashReceived,
      changeReturned,
      isEdited: true,
      editedAt: now,
      editReason: updatedBillInput.editReason?.trim() || undefined
    };

    const afterSnapshot = {
      ...nextBillRow,
      dateTime: nextBillRow.createdAt,
      discount: extraDiscount,
      items: newItemRows
    };

    const billEvent = {
      id: makeId(),
      billId: origBill.id,
      type: 'edit',
      before: beforeSnapshot,
      after: afterSnapshot,
      at: now
    };

    await database.bills.put(nextBillRow);
    await database.bill_items.where('billId').equals(origBill.id).delete();
    if (newItemRows.length > 0) await database.bill_items.bulkPut(newItemRows);
    if (stampedProducts.length > 0) await database.products.bulkPut(stampedProducts);
    if (movements.length > 0) await database.stock_movements.bulkPut(movements);
    await database.bill_events.put(billEvent);

    await enqueueSyncOutbox(database, 'update_bill', {
      bill: nextBillRow,
      items: newItemRows,
      movements,
      event: billEvent
    });

    return afterSnapshot;
  });
};

/**
 * Update stallName & stallInfo snapshot on existing bills (either matching oldStallName or all bills).
 */
export const updateBillsStallMetadata = async (
  newStallInfo,
  { scope = 'matching', previousStallName = '' } = {},
  database = db
) => {
  if (!newStallInfo?.stallName) return { updatedCount: 0 };
  const nextName = newStallInfo.stallName.trim();
  const nextSnapshot = { ...newStallInfo, stallName: nextName };
  const prevNorm = previousStallName.trim().toLowerCase();

  return database.transaction('rw', getTables(database), async () => {
    const allBills = await database.bills.toArray();
    const targets = allBills.filter((b) => {
      if (scope === 'all') return true;
      const bName = (b.stallName || '').trim().toLowerCase();
      return !bName || (prevNorm && bName === prevNorm);
    });

    if (targets.length === 0) return { updatedCount: 0 };

    const updatedBills = targets.map((b) => ({
      ...b,
      stallName: nextName,
      stallInfo: nextSnapshot
    }));

    await database.bills.bulkPut(updatedBills);
    await enqueueSyncOutbox(database, 'update_bills_stall', {
      billIds: updatedBills.map((b) => b.id),
      stallName: nextName,
      stallInfo: nextSnapshot
    });

    return { updatedCount: updatedBills.length };
  });
};
