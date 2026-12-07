import { db, enqueueSyncOutbox } from './db';
import { toSaleDate } from '../utils/dateUtils';
import { findMatchingProduct } from '../utils/stockMath';

const makeId = () => {
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
};

const getProdTables = (database) => {
  const tables = [database.products, database.stock_movements];
  if (database.sync_outbox) tables.push(database.sync_outbox);
  return tables;
};

export const getAllProducts = async (database = db) => {
  const list = await database.products.toArray();
  return list.sort((a, b) => (a.srNo || 0) - (b.srNo || 0));
};

export const addProduct = async (productInput, database = db) => {
  const now = new Date().toISOString();
  const existing = await database.products.toArray();
  const maxSrNo = existing.reduce((max, p) => Math.max(max, p.srNo || 0), 0);
  const initialQty = parseInt(productInput.openingQty, 10) || 0;

  const created = {
    id: productInput.id || `PROD-${makeId().slice(0, 8)}`,
    srNo: maxSrNo + 1,
    name: productInput.name.trim().toUpperCase(),
    brand: (productInput.brand || 'Other').trim(),
    weight: (productInput.weight || '1PC').trim().toUpperCase(),
    mrp: parseFloat(productInput.mrp) || 0,
    openingQty: initialQty,
    alreadySoldYesterday: 0,
    currentStock: initialQty,
    needsQtySetup: false,
    needsPriceSetup: false,
    isActive: true,
    createdAt: now,
    updatedAt: now
  };

  const movements = [];
  if (initialQty > 0) {
    movements.push({
      id: makeId(),
      productId: created.id,
      type: 'opening',
      qtyDelta: initialQty,
      billId: null,
      saleDate: toSaleDate(now),
      reason: 'New product added',
      createdAt: now
    });
  }

  await database.transaction('rw', getProdTables(database), async () => {
    await database.products.put(created);
    if (movements.length > 0) await database.stock_movements.bulkPut(movements);
    await enqueueSyncOutbox(database, 'upsert_products', { products: [created], movements });
  });

  return created;
};

export const deleteProductsByIds = async (productIds = [], database = db) => {
  if (!productIds.length) return;
  const deleteSet = new Set(productIds);
  const now = new Date().toISOString();
  const tables = [database.products];
  if (database.sync_outbox) tables.push(database.sync_outbox);

  await database.transaction('rw', tables, async () => {
    await database.products.bulkDelete(productIds);
    const remaining = (await database.products.toArray())
      .filter((p) => !deleteSet.has(p.id))
      .sort((a, b) => (a.srNo || 0) - (b.srNo || 0))
      .map((p, idx) => ({ ...p, srNo: idx + 1, updatedAt: now }));
    if (remaining.length > 0) {
      await database.products.bulkPut(remaining);
    }
    await enqueueSyncOutbox(database, 'delete_products', { productIds, reindexed: remaining });
  });
};

export const clearAllProducts = async (database = db) => {
  const tables = [database.products];
  if (database.sync_outbox) tables.push(database.sync_outbox);
  await database.transaction('rw', tables, async () => {
    await database.products.clear();
    await enqueueSyncOutbox(database, 'clear_products', {});
  });
};

export const zeroStockForProducts = async (productIds = [], reason = 'Manual zero stock', database = db) => {
  if (!productIds.length) return;
  const now = new Date().toISOString();
  const saleDate = toSaleDate(now);

  await database.transaction('rw', getProdTables(database), async () => {
    const targets = await database.products.bulkGet(productIds);
    const updates = [];
    const movements = [];

    for (const prod of targets) {
      if (!prod) continue;
      const prev = parseInt(prod.currentStock, 10) || 0;
      if (prev !== 0) {
        movements.push({
          id: makeId(),
          productId: prod.id,
          type: 'adjust',
          qtyDelta: -prev,
          billId: null,
          saleDate,
          reason,
          createdAt: now
        });
      }
      updates.push({ ...prod, currentStock: 0, updatedAt: now });
    }

    if (updates.length) await database.products.bulkPut(updates);
    if (movements.length) await database.stock_movements.bulkPut(movements);
    await enqueueSyncOutbox(database, 'upsert_products', { products: updates, movements });
  });
};

export const resetAllStocksToZero = async (database = db) => {
  const now = new Date().toISOString();
  const saleDate = toSaleDate(now);

  await database.transaction('rw', getProdTables(database), async () => {
    const all = await database.products.toArray();
    const movements = [];
    const updated = all.map((p) => {
      const prev = parseInt(p.currentStock, 10) || 0;
      if (prev !== 0) {
        movements.push({
          id: makeId(),
          productId: p.id,
          type: 'adjust',
          qtyDelta: -prev,
          billId: null,
          saleDate,
          reason: 'Reset all stocks to 0',
          createdAt: now
        });
      }
      return {
        ...p,
        openingQty: 0,
        alreadySoldYesterday: 0,
        currentStock: 0,
        needsQtySetup: true,
        updatedAt: now
      };
    });

    if (updated.length) await database.products.bulkPut(updated);
    if (movements.length) await database.stock_movements.bulkPut(movements);
    await enqueueSyncOutbox(database, 'upsert_products', { products: updated, movements });
  });
};

export const overrideProductStock = async (productId, newStock, reason = 'Manual stock override', database = db) => {
  const now = new Date().toISOString();
  const safeVal = Math.max(0, parseInt(newStock, 10) || 0);

  await database.transaction('rw', getProdTables(database), async () => {
    const prod = await database.products.get(productId);
    if (!prod) return;
    const prev = parseInt(prod.currentStock, 10) || 0;
    const delta = safeVal - prev;

    const updatedProd = {
      ...prod,
      currentStock: safeVal,
      needsQtySetup: false,
      updatedAt: now
    };
    await database.products.put(updatedProd);

    const movements = [];
    if (delta !== 0) {
      const mov = {
        id: makeId(),
        productId: prod.id,
        type: delta > 0 ? 'restock' : 'adjust',
        qtyDelta: delta,
        billId: null,
        saleDate: toSaleDate(now),
        reason: reason?.trim() || 'Manual stock override',
        createdAt: now
      };
      movements.push(mov);
      await database.stock_movements.put(mov);
    }

    await enqueueSyncOutbox(database, 'upsert_products', { products: [updatedProd], movements });
  });
};

/**
 * Save batch opening/MRP/prior-sales adjustments from AdminScreen,
 * computing sold-from-bills consistently with (b.status !== 'void').
 */
export const saveAdminBatchProducts = async (editedProducts = [], allBills = [], database = db) => {
  const now = new Date().toISOString();
  const saleDate = toSaleDate(now);

  await database.transaction('rw', getProdTables(database), async () => {
    const existingList = await database.products.toArray();
    const existingById = new Map(existingList.map((p) => [p.id, p]));
    const movements = [];

    const normalized = editedProducts.map((p, idx) => {
      const prev = existingById.get(p.id);
      const prevStock = prev ? parseInt(prev.currentStock, 10) || 0 : 0;

      const soldFromBills = (allBills || [])
        .filter((b) => b.status !== 'void' && Array.isArray(b.items))
        .reduce((acc, b) => {
          const matching = b.items.filter((i) => Boolean(findMatchingProduct([p], i)));
          return acc + matching.reduce((s, i) => s + (parseInt(i.qty, 10) || 0), 0);
        }, 0);

      const openingQty = Math.max(0, parseInt(p.openingQty, 10) || 0);
      const alreadySoldYesterday = Math.max(0, parseInt(p.alreadySoldYesterday, 10) || 0);
      const currentStock =
        p.currentStock !== undefined
          ? Math.max(0, parseInt(p.currentStock, 10) || 0)
          : Math.max(0, openingQty - alreadySoldYesterday - soldFromBills);

      const delta = currentStock - prevStock;
      if (delta !== 0) {
        movements.push({
          id: makeId(),
          productId: p.id,
          type: 'adjust',
          qtyDelta: delta,
          billId: null,
          saleDate,
          reason: 'Admin batch stock adjustment',
          createdAt: now
        });
      }

      return {
        ...p,
        srNo: p.srNo || idx + 1,
        openingQty,
        alreadySoldYesterday,
        currentStock,
        updatedAt: now
      };
    });

    if (normalized.length > 0) await database.products.bulkPut(normalized);
    if (movements.length > 0) await database.stock_movements.bulkPut(movements);
    await enqueueSyncOutbox(database, 'upsert_products', { products: normalized, movements });
  });
};
