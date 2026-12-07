import { db, enqueueSyncOutbox } from './db';
import { toSaleDate, getWeekday } from '../utils/dateUtils';
import {
  apportionDiscountToItems,
  applySaleToProducts,
  findMatchingProduct,
  normalizeStr
} from '../utils/stockMath';
import { computeCountersFromBills } from './sync';

const makeId = () => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

/**
 * Import normalized product records from CSV into IndexedDB and enqueue cloud sync.
 * mode: 'merge' (update matching by id or name+weight, insert new) | 'replace' (replace catalog)
 */
export const importProductsToDatabase = async (
  parsedProducts = [],
  { mode = 'merge' } = {},
  database = db
) => {
  if (!Array.isArray(parsedProducts) || parsedProducts.length === 0) {
    return { addedCount: 0, updatedCount: 0, totalCount: 0 };
  }

  const now = new Date().toISOString();
  const saleDate = toSaleDate(now);
  const tables = [database.products, database.stock_movements];
  if (database.sync_outbox) tables.push(database.sync_outbox);

  return database.transaction('rw', tables, async () => {
    const existing = mode === 'replace' ? [] : await database.products.toArray();
    let nextSrNo = existing.reduce((max, p) => Math.max(max, p.srNo || 0), 0);

    const upsertedList = [];
    const movements = [];
    let addedCount = 0;
    let updatedCount = 0;

    // Track items already processed inside this CSV batch to avoid duplicate inserts
    const workingCatalog = [...existing];

    for (const rec of parsedProducts) {
      const matched =
        mode === 'merge'
          ? workingCatalog.find(
              (p) =>
                (rec.id && p.id === rec.id) ||
                (normalizeStr(p.name) === normalizeStr(rec.name) &&
                  normalizeStr(p.weight) === normalizeStr(rec.weight))
            )
          : null;

      if (matched) {
        const prevStock = parseInt(matched.currentStock, 10) || 0;
        const nextStock = Math.max(0, parseInt(rec.currentStock, 10) || 0);
        const delta = nextStock - prevStock;

        const updatedProd = {
          ...matched,
          name: rec.name,
          brand: rec.brand || matched.brand || 'Others',
          weight: rec.weight || matched.weight || '1PC',
          mrp: rec.mrp !== undefined ? Number(rec.mrp) : matched.mrp,
          openingQty:
            rec.openingQty !== undefined ? parseInt(rec.openingQty, 10) || 0 : matched.openingQty,
          alreadySoldYesterday:
            rec.alreadySoldYesterday !== undefined
              ? parseInt(rec.alreadySoldYesterday, 10) || 0
              : matched.alreadySoldYesterday || 0,
          currentStock: nextStock,
          needsQtySetup: false,
          needsPriceSetup: false,
          isActive: true,
          updatedAt: now
        };

        const idx = workingCatalog.findIndex((p) => p.id === matched.id);
        if (idx !== -1) workingCatalog[idx] = updatedProd;
        upsertedList.push(updatedProd);
        updatedCount += 1;

        if (delta !== 0) {
          movements.push({
            id: makeId(),
            productId: updatedProd.id,
            type: delta > 0 ? 'restock' : 'adjust',
            qtyDelta: delta,
            billId: null,
            saleDate,
            reason: 'CSV import stock update',
            createdAt: now
          });
        }
      } else {
        nextSrNo += 1;
        const newId = rec.id || `PROD-${makeId().slice(0, 8)}`;
        const nextStock = Math.max(0, parseInt(rec.currentStock, 10) || 0);
        const openingQty = Math.max(0, parseInt(rec.openingQty, 10) || nextStock);

        const createdProd = {
          id: newId,
          srNo: mode === 'replace' ? nextSrNo : rec.srNo || nextSrNo,
          name: rec.name,
          brand: rec.brand || 'Others',
          weight: rec.weight || '1PC',
          mrp: Number(rec.mrp) || 0,
          openingQty,
          alreadySoldYesterday: parseInt(rec.alreadySoldYesterday, 10) || 0,
          currentStock: nextStock,
          needsQtySetup: false,
          needsPriceSetup: false,
          isActive: true,
          createdAt: now,
          updatedAt: now
        };

        workingCatalog.push(createdProd);
        upsertedList.push(createdProd);
        addedCount += 1;

        if (nextStock > 0) {
          movements.push({
            id: makeId(),
            productId: createdProd.id,
            type: 'opening',
            qtyDelta: nextStock,
            billId: null,
            saleDate,
            reason: 'CSV import new product',
            createdAt: now
          });
        }
      }
    }

    if (mode === 'replace') {
      await database.products.clear();
      await enqueueSyncOutbox(database, 'clear_products', {});
    }

    if (upsertedList.length > 0) {
      await database.products.bulkPut(upsertedList);
    }
    if (movements.length > 0) {
      await database.stock_movements.bulkPut(movements);
    }
    await enqueueSyncOutbox(database, 'upsert_products', {
      products: upsertedList,
      movements
    });

    return {
      addedCount,
      updatedCount,
      totalCount: upsertedList.length
    };
  });
};

/**
 * Import normalized bill records from CSV into IndexedDB and enqueue cloud sync.
 * duplicateStrategy: 'skip' (skip existing billNo) | 'rename' (append suffix)
 * deductStock: false by default so historical sales logs don't double-deduct inventory.
 */
export const importBillsToDatabase = async (
  parsedBills = [],
  { duplicateStrategy = 'skip', deductStock = false } = {},
  database = db
) => {
  if (!Array.isArray(parsedBills) || parsedBills.length === 0) {
    return { importedCount: 0, skippedCount: 0 };
  }

  const tables = [
    database.products,
    database.bills,
    database.bill_items,
    database.stock_movements,
    database.bill_events,
    database.settings
  ];
  if (database.sync_outbox) tables.push(database.sync_outbox);

  return database.transaction('rw', tables, async () => {
    const [existingBills, stallSetting] = await Promise.all([
      database.bills.toArray(),
      database.settings.get('stallInfo')
    ]);

    let allProducts = await database.products.toArray();
    const existingBillNos = new Set(existingBills.map((b) => String(b.billNo)));
    const defaultStall = stallSetting?.value || { stallName: 'KRL Consolidates' };

    const billRows = [];
    const itemRows = [];
    const eventRows = [];
    const allMovements = [];
    let importedCount = 0;
    let skippedCount = 0;

    for (const rec of parsedBills) {
      let billNo = String(rec.billNo || '').trim();
      if (!billNo) billNo = `IMP-${makeId().slice(0, 6).toUpperCase()}`;

      if (existingBillNos.has(billNo)) {
        if (duplicateStrategy === 'skip') {
          skippedCount += 1;
          continue;
        }
        let suffix = 1;
        while (existingBillNos.has(`${billNo}-IMP${suffix}`)) suffix += 1;
        billNo = `${billNo}-IMP${suffix}`;
      }
      existingBillNos.add(billNo);

      const billId = makeId();
      const createdAt = rec.createdAt || new Date().toISOString();
      const saleDate = rec.saleDate || toSaleDate(createdAt);
      const weekday = rec.weekday || getWeekday(saleDate);
      const status = rec.status === 'void' ? 'void' : 'active';
      const stallName = rec.stallName || defaultStall.stallName || 'KRL Consolidates';
      const stallInfoSnap =
        stallName === defaultStall.stallName
          ? { ...defaultStall, stallName }
          : { stallName, eventTitle: '', location: '', footerNote: defaultStall.footerNote || 'Thank you! Visit again.' };

      const rawItems = Array.isArray(rec.items) ? rec.items : [];
      const subtotal = Number(rec.subtotal ?? rec.grandTotal ?? 0);
      const grandTotal = Math.max(0, Number(rec.grandTotal ?? subtotal));
      const extraDiscount = Math.max(
        0,
        Number(rec.extraDiscount ?? Number((subtotal - grandTotal).toFixed(2)))
      );

      const apportioned = apportionDiscountToItems(rawItems, grandTotal);
      const currentBillItems = apportioned.map((item) => {
        const matched = findMatchingProduct(allProducts, item);
        return {
          id: makeId(),
          billId,
          saleDate,
          productId: matched ? matched.id : null,
          name: item.name,
          brand: matched?.brand || item.brand || 'Other',
          weight: matched?.weight || item.weight || '-',
          qty: item.qty,
          rate: item.rate,
          amount: item.amount,
          lineDiscountShare: item.lineDiscountShare,
          netAmount: item.netAmount
        };
      });

      const billRow = {
        id: billId,
        billNo,
        createdAt,
        saleDate,
        weekday,
        stallName,
        stallInfo: stallInfoSnap,
        customerName: rec.customerName || undefined,
        customerPhone: rec.customerPhone || undefined,
        paymentMode: rec.paymentMode || 'Cash',
        subtotal,
        extraDiscount,
        customTotal: null,
        grandTotal,
        cashReceived: null,
        changeReturned: null,
        status,
        isEdited: Boolean(rec.isEdited),
        editedAt: rec.isEdited ? createdAt : null,
        editReason: rec.isEdited ? 'Imported from CSV' : undefined,
        voidedAt: status === 'void' ? createdAt : null,
        voidReason: status === 'void' ? 'Imported as voided from CSV' : undefined,
        deviceId: 'csv-import',
        syncedAt: null
      };

      const billMovements = [];
      if (deductStock && status !== 'void') {
        for (const itemRow of currentBillItems) {
          const matched = findMatchingProduct(allProducts, itemRow);
          if (matched && itemRow.qty > 0) {
            billMovements.push({
              id: makeId(),
              productId: matched.id,
              type: 'sale',
              qtyDelta: -itemRow.qty,
              billId,
              saleDate,
              reason: `CSV import bill ${billNo}`,
              createdAt
            });
          }
        }
        allProducts = applySaleToProducts(allProducts, currentBillItems).map((p) => ({
          ...p,
          updatedAt: createdAt
        }));
      }

      const billEvent = {
        id: makeId(),
        billId,
        type: 'create',
        before: null,
        after: { ...billRow, items: currentBillItems },
        at: createdAt
      };

      billRows.push(billRow);
      itemRows.push(...currentBillItems);
      eventRows.push(billEvent);
      allMovements.push(...billMovements);
      importedCount += 1;

      await enqueueSyncOutbox(database, 'create_bill', {
        bill: billRow,
        items: currentBillItems,
        movements: billMovements,
        event: billEvent
      });
    }

    if (billRows.length > 0) await database.bills.bulkPut(billRows);
    if (itemRows.length > 0) await database.bill_items.bulkPut(itemRows);
    if (eventRows.length > 0) await database.bill_events.bulkPut(eventRows);
    if (allMovements.length > 0) await database.stock_movements.bulkPut(allMovements);
    if (deductStock && allProducts.length > 0) await database.products.bulkPut(allProducts);

    // Advance per-counter bill numbers above imported bills
    const now = new Date().toISOString();
    const maxCounters = computeCountersFromBills(billRows);
    for (const [counterKey, maxNum] of maxCounters.entries()) {
      const existingSetting = await database.settings.get(counterKey);
      const curVal = parseInt(existingSetting?.value ?? 1001, 10) || 1001;
      if (maxNum + 1 > curVal) {
        await database.settings.put({ key: counterKey, value: maxNum + 1, updatedAt: now });
      }
    }

    return { importedCount, skippedCount };
  });
};
