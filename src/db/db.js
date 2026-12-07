import Dexie from 'dexie';

export const DEFAULT_PIN = '1234';
export const DEFAULT_COUNTER_PREFIX = 'A';
const COUNTER_STORAGE_KEY = 'krl_pos_counter_prefix_v1';

export const DEFAULT_STALL_INFO = {
  stallName: 'KRL Consolidates - Nanma Onanilavu - 2026',
  eventTitle: 'Nanma Onanilavu - 2026',
  location: 'Vyapari Bhavan, Muvarasanpet',
  eventDateLabel: '15-11-2026',
  headerNote: 'Food & Gourmet Products Counter',
  footerNote: 'Thank you! Visit again.'
};

export const db = new Dexie('krl_sales_pos_db');

db.version(1).stores({
  products: 'id, srNo, brand, name, updatedAt',
  bills: 'id, &billNo, saleDate, status, paymentMode, createdAt',
  bill_items: 'id, billId, productId, saleDate',
  stock_movements: 'id, productId, saleDate, billId, type, createdAt',
  bill_events: 'id, billId, type, at',
  settings: 'key'
});

db.version(2).stores({
  products: 'id, srNo, brand, name, updatedAt',
  bills: 'id, &billNo, saleDate, status, paymentMode, createdAt',
  bill_items: 'id, billId, productId, saleDate',
  stock_movements: 'id, productId, saleDate, billId, type, createdAt',
  bill_events: 'id, billId, type, at',
  settings: 'key',
  sync_outbox: 'id, op, status, createdAt'
});

db.version(3).stores({
  products: 'id, srNo, brand, name, updatedAt',
  bills: 'id, &billNo, saleDate, status, paymentMode, stallName, createdAt',
  bill_items: 'id, billId, productId, saleDate',
  stock_movements: 'id, productId, saleDate, billId, type, createdAt',
  bill_events: 'id, billId, type, at',
  settings: 'key',
  sync_outbox: 'id, op, status, createdAt'
});

export const enqueueSyncOutbox = async (database, op, payload) => {
  if (!database?.sync_outbox) return;
  const id =
    typeof globalThis !== 'undefined' && globalThis.crypto?.randomUUID
      ? globalThis.crypto.randomUUID()
      : `sync-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

  await database.sync_outbox.put({
    id,
    op,
    payload,
    status: 'pending',
    attempts: 0,
    lastError: null,
    createdAt: new Date().toISOString()
  });
};

export const getCounterPrefix = () => {
  if (typeof window !== 'undefined') {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = params.get('counter');
      if (fromUrl && /^[A-Za-z0-9]{1,4}$/.test(fromUrl.trim())) {
        const clean = fromUrl.trim().toUpperCase();
        window.localStorage?.setItem(COUNTER_STORAGE_KEY, clean);
        return clean;
      }
      const stored = window.localStorage?.getItem(COUNTER_STORAGE_KEY);
      if (stored && /^[A-Za-z0-9]{1,4}$/.test(stored)) {
        return stored;
      }
    } catch {
      // Ignore storage/URL errors
    }
  }
  return DEFAULT_COUNTER_PREFIX;
};

export const setCounterPrefix = (prefix) => {
  const clean = String(prefix || DEFAULT_COUNTER_PREFIX)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 4) || DEFAULT_COUNTER_PREFIX;

  if (typeof window !== 'undefined') {
    try {
      window.localStorage?.setItem(COUNTER_STORAGE_KEY, clean);
    } catch {
      // Ignore storage errors
    }
  }
  return clean;
};

export const ensureDefaultSettings = async (database = db) => {
  const now = new Date().toISOString();
  const existingCounter = await database.settings.get('billCounter');
  if (!existingCounter) {
    await database.settings.put({ key: 'billCounter', value: 1001, updatedAt: now });
  }
  const existingStall = await database.settings.get('stallInfo');
  if (!existingStall) {
    await database.settings.put({ key: 'stallInfo', value: DEFAULT_STALL_INFO, updatedAt: now });
  }
  const existingSavedStalls = await database.settings.get('savedStalls');
  if (!existingSavedStalls) {
    await database.settings.put({
      key: 'savedStalls',
      value: [DEFAULT_STALL_INFO],
      updatedAt: now
    });
  }
  const existingVersion = await database.settings.get('schemaVersion');
  if (!existingVersion || existingVersion.value < 3) {
    await database.settings.put({ key: 'schemaVersion', value: 3, updatedAt: now });
  }
};
