import { db } from './db';
import { getSupabaseClient } from './supabaseClient';

// --- Row mappers: Local camelCase <-> Postgres snake_case ---

export const toDbProduct = (p) => ({
  id: p.id,
  sr_no: p.srNo || 0,
  name: p.name,
  brand: p.brand || 'Other',
  weight: p.weight || '-',
  mrp: Number(p.mrp) || 0,
  opening_qty: parseInt(p.openingQty, 10) || 0,
  already_sold_yesterday: parseInt(p.alreadySoldYesterday, 10) || 0,
  current_stock: parseInt(p.currentStock, 10) || 0,
  needs_qty_setup: Boolean(p.needsQtySetup),
  needs_price_setup: Boolean(p.needsPriceSetup),
  is_active: p.isActive !== false,
  created_at: p.createdAt || new Date().toISOString(),
  updated_at: p.updatedAt || new Date().toISOString()
});

export const fromDbProduct = (r) => ({
  id: r.id,
  srNo: r.sr_no ?? 0,
  name: r.name,
  brand: r.brand || 'Other',
  weight: r.weight || '-',
  mrp: Number(r.mrp) || 0,
  openingQty: parseInt(r.opening_qty, 10) || 0,
  alreadySoldYesterday: parseInt(r.already_sold_yesterday, 10) || 0,
  currentStock: parseInt(r.current_stock, 10) || 0,
  needsQtySetup: Boolean(r.needs_qty_setup),
  needsPriceSetup: Boolean(r.needs_price_setup),
  isActive: r.is_active !== false,
  createdAt: r.created_at,
  updatedAt: r.updated_at
});

export const toDbBill = (b) => ({
  id: b.id,
  bill_no: b.billNo,
  created_at: b.createdAt,
  sale_date: b.saleDate,
  weekday: b.weekday,
  stall_name: b.stallName || null,
  stall_info: b.stallInfo || null,
  customer_name: b.customerName || null,
  customer_phone: b.customerPhone || null,
  payment_mode: b.paymentMode || 'Cash',
  subtotal: Number(b.subtotal) || 0,
  extra_discount: Number(b.extraDiscount ?? 0),
  custom_total: b.customTotal ?? null,
  grand_total: Number(b.grandTotal) || 0,
  cash_received: b.cashReceived ?? null,
  change_returned: b.changeReturned ?? null,
  status: b.status === 'void' ? 'void' : 'active',
  is_edited: Boolean(b.isEdited),
  edited_at: b.editedAt || null,
  edit_reason: b.editReason || null,
  voided_at: b.voidedAt || null,
  void_reason: b.voidReason || null,
  device_id: b.deviceId || 'local-counter',
  synced_at: new Date().toISOString()
});

export const fromDbBill = (r) => ({
  id: r.id,
  billNo: r.bill_no,
  createdAt: r.created_at,
  saleDate: r.sale_date,
  weekday: r.weekday,
  stallName: r.stall_name || r.stall_info?.stallName || undefined,
  stallInfo: r.stall_info || undefined,
  customerName: r.customer_name || undefined,
  customerPhone: r.customer_phone || undefined,
  paymentMode: r.payment_mode || 'Cash',
  subtotal: Number(r.subtotal) || 0,
  extraDiscount: Number(r.extra_discount ?? 0),
  customTotal: r.custom_total !== null && r.custom_total !== undefined ? Number(r.custom_total) : null,
  grandTotal: Number(r.grand_total) || 0,
  cashReceived:
    r.cash_received !== null && r.cash_received !== undefined ? Number(r.cash_received) : null,
  changeReturned:
    r.change_returned !== null && r.change_returned !== undefined
      ? Number(r.change_returned)
      : null,
  status: r.status === 'void' ? 'void' : 'active',
  isEdited: Boolean(r.is_edited),
  editedAt: r.edited_at || null,
  editReason: r.edit_reason || undefined,
  voidedAt: r.voided_at || null,
  voidReason: r.void_reason || undefined,
  deviceId: r.device_id || 'cloud',
  syncedAt: r.synced_at || null
});

export const toDbBillItem = (i) => ({
  id: i.id,
  bill_id: i.billId,
  sale_date: i.saleDate,
  product_id: i.productId || null,
  name: i.name,
  brand: i.brand || 'Other',
  weight: i.weight || '-',
  qty: parseInt(i.qty, 10) || 0,
  rate: Number(i.rate) || 0,
  amount: Number(i.amount) || 0,
  line_discount_share: Number(i.lineDiscountShare) || 0,
  net_amount: Number(i.netAmount ?? i.amount) || 0
});

export const fromDbBillItem = (r) => ({
  id: r.id,
  billId: r.bill_id,
  saleDate: r.sale_date,
  productId: r.product_id || null,
  name: r.name,
  brand: r.brand || 'Other',
  weight: r.weight || '-',
  qty: parseInt(r.qty, 10) || 0,
  rate: Number(r.rate) || 0,
  amount: Number(r.amount) || 0,
  lineDiscountShare: Number(r.line_discount_share) || 0,
  netAmount: Number(r.net_amount ?? r.amount) || 0
});

export const toDbMovement = (m) => ({
  id: m.id,
  product_id: m.productId,
  type: m.type,
  qty_delta: parseInt(m.qtyDelta, 10) || 0,
  bill_id: m.billId || null,
  sale_date: m.saleDate,
  reason: m.reason || null,
  created_at: m.createdAt
});

export const fromDbMovement = (r) => ({
  id: r.id,
  productId: r.product_id,
  type: r.type,
  qtyDelta: parseInt(r.qty_delta, 10) || 0,
  billId: r.bill_id || null,
  saleDate: r.sale_date,
  reason: r.reason || '',
  createdAt: r.created_at
});

export const toDbEvent = (e) => ({
  id: e.id,
  bill_id: e.billId,
  type: e.type,
  before_snapshot: e.before || null,
  after_snapshot: e.after || null,
  at: e.at
});

export const fromDbEvent = (r) => ({
  id: r.id,
  billId: r.bill_id,
  type: r.type,
  before: r.before_snapshot || null,
  after: r.after_snapshot || null,
  at: r.at
});

/**
 * Compute highest bill counter per prefix from bills list so counters never collide.
 */
export const computeCountersFromBills = (bills = []) => {
  const maxByKey = new Map();
  for (const b of bills) {
    const match = String(b.billNo || '').match(/^([A-Z0-9]+)-(\d+)$/i);
    if (!match) continue;
    const prefix = match[1].toUpperCase();
    const num = parseInt(match[2], 10);
    const key = prefix === 'BILL' ? 'billCounter' : `billCounter_${prefix}`;
    const prev = maxByKey.get(key) || 1000;
    if (num > prev) maxByKey.set(key, num);
  }
  return maxByKey;
};

/**
 * Push one outbox entry to Supabase using atomic RPCs / upserts.
 */
const processOutboxEntry = async (client, entry) => {
  const { op, payload } = entry;

  if (op === 'create_bill') {
    const { error } = await client.rpc('rpc_create_bill', {
      p_bill: toDbBill(payload.bill),
      p_items: (payload.items || []).map(toDbBillItem),
      p_movements: (payload.movements || []).map(toDbMovement),
      p_event: toDbEvent(payload.event)
    });
    if (error) {
      const msg = String(error.message || '');
      // Ignore idempotent duplicate bill_no collisions instead of wedging the outbox queue
      if (error.code === '23505' || msg.includes('bills_bill_no_key')) {
        return;
      }
      throw error;
    }
    return;
  }

  if (op === 'void_bill') {
    const { error } = await client.rpc('rpc_void_bill', {
      p_bill_id: payload.billId,
      p_voided_at: payload.voidedAt,
      p_void_reason: payload.voidReason || 'Voided at counter',
      p_movements: (payload.movements || []).map(toDbMovement),
      p_event: toDbEvent(payload.event)
    });
    if (error) throw error;
    return;
  }

  if (op === 'update_bill') {
    const { error } = await client.rpc('rpc_update_bill', {
      p_bill: toDbBill(payload.bill),
      p_items: (payload.items || []).map(toDbBillItem),
      p_movements: (payload.movements || []).map(toDbMovement),
      p_event: toDbEvent(payload.event)
    });
    if (error) throw error;
    return;
  }

  if (op === 'upsert_products') {
    const CHUNK = 100;
    if (payload.products?.length > 0) {
      const mapped = payload.products.map(toDbProduct);
      for (let i = 0; i < mapped.length; i += CHUNK) {
        const { error } = await client
          .from('products')
          .upsert(mapped.slice(i, i + CHUNK), { onConflict: 'id' });
        if (error) throw error;
      }
    }
    if (payload.movements?.length > 0) {
      const mappedMovs = payload.movements.map(toDbMovement);
      for (let i = 0; i < mappedMovs.length; i += CHUNK) {
        const { error } = await client
          .from('stock_movements')
          .upsert(mappedMovs.slice(i, i + CHUNK), { onConflict: 'id' });
        if (error) throw error;
      }
    }
    return;
  }

  if (op === 'delete_products') {
    if (payload.productIds?.length > 0) {
      const { error } = await client
        .from('products')
        .delete()
        .in('id', payload.productIds);
      if (error) throw error;
    }
    if (payload.reindexed?.length > 0) {
      const { error } = await client
        .from('products')
        .upsert(payload.reindexed.map(toDbProduct), { onConflict: 'id' });
      if (error) throw error;
    }
    return;
  }

  if (op === 'clear_products') {
    const { error } = await client.from('products').delete().neq('id', '');
    if (error) throw error;
    return;
  }

  if (op === 'upsert_setting') {
    const { error } = await client.from('settings').upsert(
      {
        key: payload.key,
        value: payload.value,
        updated_at: payload.updatedAt || new Date().toISOString()
      },
      { onConflict: 'key' }
    );
    if (error) throw error;
    return;
  }

  if (op === 'update_bills_stall') {
    if (payload.billIds?.length > 0) {
      const { error } = await client
        .from('bills')
        .update({
          stall_name: payload.stallName,
          stall_info: payload.stallInfo,
          synced_at: new Date().toISOString()
        })
        .in('id', payload.billIds);
      if (error) throw error;
    }
    return;
  }

  if (op === 'full_restore') {
    const { error: clearErr } = await client.rpc('rpc_replace_all_data', {
      p_products: (payload.products || []).map(toDbProduct),
      p_bills: (payload.bills || []).map(toDbBill),
      p_items: (payload.bill_items || []).map(toDbBillItem),
      p_movements: (payload.stock_movements || []).map(toDbMovement),
      p_events: (payload.bill_events || []).map(toDbEvent),
      p_stall_info: payload.stallInfo || null
    });
    if (clearErr) throw clearErr;
  }
};

/**
 * Flush all pending items from local IndexedDB sync_outbox to Supabase.
 */
export const flushSyncOutbox = async (database = db, client = getSupabaseClient()) => {
  if (!client || !database?.sync_outbox) {
    return { flushed: 0, remaining: 0 };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    const remaining = await database.sync_outbox.count();
    return { flushed: 0, remaining, offline: true };
  }

  const pending = (await database.sync_outbox.toArray()).sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt)
  );
  let flushed = 0;

  for (const entry of pending) {
    try {
      await processOutboxEntry(client, entry);
      await database.sync_outbox.delete(entry.id);
      flushed += 1;
    } catch (err) {
      await database.sync_outbox.update(entry.id, {
        attempts: (entry.attempts || 0) + 1,
        lastError: err?.message || 'Sync error'
      });
      throw err;
    }
  }

  const remaining = await database.sync_outbox.count();
  return { flushed, remaining };
};

/**
 * Push entire current local IndexedDB snapshot to Supabase (used to seed an empty cloud DB
 * or manually sync existing local history).
 */
export const pushLocalSnapshotToCloud = async (database = db, client = getSupabaseClient()) => {
  if (!client) throw new Error('Supabase is not configured.');

  const [products, bills, bill_items, stock_movements, bill_events, stallSetting, pinSetting] =
    await Promise.all([
      database.products.toArray(),
      database.bills.toArray(),
      database.bill_items.toArray(),
      database.stock_movements.toArray(),
      database.bill_events.toArray(),
      database.settings.get('stallInfo'),
      database.settings.get('adminPinHash')
    ]);

  const { error } = await client.rpc('rpc_replace_all_data', {
    p_products: products.map(toDbProduct),
    p_bills: bills.map(toDbBill),
    p_items: bill_items.map(toDbBillItem),
    p_movements: stock_movements.map(toDbMovement),
    p_events: bill_events.map(toDbEvent),
    p_stall_info: stallSetting?.value || null
  });
  if (error) throw error;

  if (pinSetting?.value) {
    await client.from('settings').upsert(
      {
        key: 'adminPinHash',
        value: pinSetting.value,
        updated_at: new Date().toISOString()
      },
      { onConflict: 'key' }
    );
  }

  if (database.sync_outbox) {
    await database.sync_outbox.clear();
  }

  return { productsCount: products.length, billsCount: bills.length };
};

/**
 * Pull shared state from Supabase into IndexedDB so any user opening the Vercel link
 * immediately gets full sales history, stock counts, and stall settings.
 * Flushes any pending local outbox changes first to avoid overwriting offline sales.
 */
export const pullCloudStateToLocal = async (database = db, client = getSupabaseClient()) => {
  if (!client) return { mode: 'local' };

  // 1. Flush any pending local changes first
  await flushSyncOutbox(database, client);

  // 2. Fetch shared tables from Supabase
  const [prodRes, billRes, itemRes, movRes, evtRes, setRes] = await Promise.all([
    client.from('products').select('*').order('sr_no', { ascending: true }),
    client.from('bills').select('*').order('created_at', { ascending: false }),
    client.from('bill_items').select('*'),
    client.from('stock_movements').select('*'),
    client.from('bill_events').select('*'),
    client.from('settings').select('*')
  ]);

  if (prodRes.error) throw prodRes.error;
  if (billRes.error) throw billRes.error;
  if (itemRes.error) throw itemRes.error;
  if (movRes.error) throw movRes.error;
  if (evtRes.error) throw evtRes.error;
  if (setRes.error) throw setRes.error;

  const cloudProducts = (prodRes.data || []).map(fromDbProduct);
  const cloudBills = (billRes.data || []).map(fromDbBill);
  const cloudItems = (itemRes.data || []).map(fromDbBillItem);
  const cloudMovements = (movRes.data || []).map(fromDbMovement);
  const cloudEvents = (evtRes.data || []).map(fromDbEvent);
  const cloudSettings = setRes.data || [];

  // 3. If cloud DB is completely empty while local already has data, seed cloud once
  if (cloudProducts.length === 0 && cloudBills.length === 0) {
    const localProdCount = await database.products.count();
    const localBillCount = await database.bills.count();
    if (localProdCount > 0 || localBillCount > 0) {
      await pushLocalSnapshotToCloud(database, client);
      return { mode: 'seeded_cloud', billsCount: localBillCount, productsCount: localProdCount };
    }
  }

  // 4. Replace local IndexedDB cache atomically with cloud state
  const now = new Date().toISOString();
  const maxCounters = computeCountersFromBills(cloudBills);

  await database.transaction(
    'rw',
    [
      database.products,
      database.bills,
      database.bill_items,
      database.stock_movements,
      database.bill_events,
      database.settings
    ],
    async () => {
      await database.products.clear();
      await database.bills.clear();
      await database.bill_items.clear();
      await database.stock_movements.clear();
      await database.bill_events.clear();

      if (cloudProducts.length > 0) await database.products.bulkPut(cloudProducts);
      if (cloudBills.length > 0) await database.bills.bulkPut(cloudBills);
      if (cloudItems.length > 0) await database.bill_items.bulkPut(cloudItems);
      if (cloudMovements.length > 0) await database.stock_movements.bulkPut(cloudMovements);
      if (cloudEvents.length > 0) await database.bill_events.bulkPut(cloudEvents);

      for (const s of cloudSettings) {
        if (s?.key && (s.key === 'stallInfo' || s.key === 'savedStalls' || s.key === 'adminPinHash')) {
          await database.settings.put({
            key: s.key,
            value: s.value,
            updatedAt: s.updated_at || now
          });
        }
      }

      // Advance per-counter bill numbers above anything already in cloud
      for (const [counterKey, maxNum] of maxCounters.entries()) {
        const current = await database.settings.get(counterKey);
        const curVal = parseInt(current?.value ?? 1001, 10) || 1001;
        if (maxNum + 1 > curVal) {
          await database.settings.put({
            key: counterKey,
            value: maxNum + 1,
            updatedAt: now
          });
        }
      }

      await database.settings.put({ key: 'lastCloudSyncAt', value: now, updatedAt: now });
    }
  );

  return {
    mode: 'pulled',
    productsCount: cloudProducts.length,
    billsCount: cloudBills.length
  };
};

/**
 * Subscribe to Supabase Realtime updates so multiple counters stay live in sync.
 */
export const subscribeCloudRealtime = (onRemoteChange, client = getSupabaseClient()) => {
  if (!client) return () => {};

  let debounceTimer = null;
  const trigger = () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      onRemoteChange();
    }, 350);
  };

  const channel = client
    .channel('krl-pos-live-sync')
    .on('postgres_changes', { event: '*', schema: 'public', table: 'bills' }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'bill_items' }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'products' }, trigger)
    .on('postgres_changes', { event: '*', schema: 'public', table: 'settings' }, trigger)
    .subscribe();

  return () => {
    if (debounceTimer) clearTimeout(debounceTimer);
    client.removeChannel(channel);
  };
};
