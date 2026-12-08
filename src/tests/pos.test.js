import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { describe, it, expect, beforeEach } from 'vitest';

import { toSaleDate, getWeekday, formatSaleDate } from '../utils/dateUtils';
import { apportionDiscountToItems, findMatchingProduct } from '../utils/stockMath';
import { verifyPin, hashPin } from '../utils/pinCrypto';
import { analyzeItemSales } from '../utils/itemSalesAnalyzer';
import { buildDayWiseLedger, getAvailableStallNames, filterBillsByStall } from '../db/reportsRepo';
import { createBillAtomic, voidBillAtomic, updateBillAtomic, getAllBillsWithItems, getBillEvents, updateBillsStallMetadata } from '../db/billsRepo';
import { buildFullBackupPayload, restoreFullBackup, resetDatabaseToDefaults } from '../db/backupRepo';
import { migrateFromLocalStorage } from '../db/migrateFromLocal';
import { flushSyncOutbox, pullCloudStateToLocal, computeCountersFromBills, toDbProduct, toDbBill, toDbBillItem } from '../db/sync';
import { resolveEffectiveStall } from '../utils/pdfGenerator';
import { generateWhatsAppBillMessage } from '../utils/whatsapp';
import { detectCSVType, parseProductsCSV, parseBillsCSV, parseExportedCSV } from '../utils/csvImporter';
import {
  DAILY_SUMMARY_CSV_HEADERS,
  PRODUCT_QTY_SOLD_CSV_HEADERS,
  buildDailySummaryCSVRows,
  buildProductSalesQtyCSVRows
} from '../utils/exportUtils';
import { importProductsToDatabase, importBillsToDatabase } from '../db/importRepo';

const createTestDb = () => {
  const testDb = new Dexie(`test_db_${Math.random().toString(36).slice(2)}`);
  testDb.version(2).stores({
    products: 'id, srNo, brand, name, updatedAt',
    bills: 'id, &billNo, saleDate, status, paymentMode, createdAt',
    bill_items: 'id, billId, productId, saleDate',
    stock_movements: 'id, productId, saleDate, billId, type, createdAt',
    bill_events: 'id, billId, type, at',
    settings: 'key',
    sync_outbox: 'id, op, status, createdAt'
  });
  return testDb;
};

describe('dateUtils (Asia/Kolkata canonical dates)', () => {
  it('separates 11:58 PM IST and 12:02 AM IST onto different saleDates and weekdays', () => {
    // 2026-12-07T23:58:00+05:30 === 2026-12-07T18:28:00Z (Monday)
    // 2026-12-08T00:02:00+05:30 === 2026-12-07T18:32:00Z (Tuesday)
    const beforeMidnightUtc = '2026-12-07T18:28:00.000Z';
    const afterMidnightUtc = '2026-12-07T18:32:00.000Z';

    const dateA = toSaleDate(beforeMidnightUtc);
    const dateB = toSaleDate(afterMidnightUtc);

    expect(dateA).toBe('2026-12-07');
    expect(dateB).toBe('2026-12-08');
    expect(getWeekday(dateA)).toBe('Monday');
    expect(getWeekday(dateB)).toBe('Tuesday');
  });

  it('formats date with weekday and never relative Today/Yesterday', () => {
    const formatted = formatSaleDate('2026-12-07');
    expect(formatted).toContain('2026');
    expect(formatted).toContain('Monday');
    expect(formatted.toLowerCase()).not.toContain('today');
    expect(formatted.toLowerCase()).not.toContain('yesterday');
  });
});

describe('stockMath & pinCrypto', () => {
  it('apportions bill discounts so item netAmount sums exactly to grandTotal', () => {
    const items = [
      { productId: 'PROD-01', name: 'Item A', weight: '500GM', qty: 1, rate: 100, amount: 100 },
      { productId: 'PROD-02', name: 'Item B', weight: '500GM', qty: 2, rate: 75, amount: 150 },
      { productId: 'PROD-03', name: 'Item C', weight: '200GM', qty: 1, rate: 83, amount: 83 }
    ];
    const apportioned = apportionDiscountToItems(items, 300);
    const netSum = Number(apportioned.reduce((s, i) => s + i.netAmount, 0).toFixed(2));
    expect(netSum).toBe(300);
  });

  it('matches products by id, srNo, or normalized name+weight', () => {
    const catalog = [
      { id: 'PROD-01', srNo: 1, name: 'PONKATHIR WHITE PUTTUPODI', weight: '500GM' }
    ];
    expect(findMatchingProduct(catalog, { productId: 'PROD-01' })?.id).toBe('PROD-01');
    expect(findMatchingProduct(catalog, { productId: 1 })?.id).toBe('PROD-01');
    expect(
      findMatchingProduct(catalog, { name: ' ponkathir white puttupodi ', weight: '500gm' })?.id
    ).toBe('PROD-01');
  });

  it('hashes and verifies PINs with salted PBKDF2', async () => {
    const hashed = await hashPin('5678');
    expect(hashed.startsWith('pbkdf2$')).toBe(true);
    expect(await verifyPin('5678', hashed)).toBe(true);
    expect(await verifyPin('1234', hashed)).toBe(false);
  });
});

describe('Dexie transactional repos, analytics parity, backup/restore & migration', () => {
  let db;

  beforeEach(async () => {
    db = createTestDb();
    await db.products.bulkPut([
      {
        id: 'PROD-01',
        srNo: 1,
        name: 'PUTTUPODI',
        brand: 'Ponkathir',
        weight: '500GM',
        mrp: 70,
        openingQty: 20,
        alreadySoldYesterday: 0,
        currentStock: 20
      },
      {
        id: 'PROD-02',
        srNo: 2,
        name: 'BANANA CHIPS',
        brand: 'Pappadam & Chips',
        weight: '250GM',
        mrp: 112,
        openingQty: 15,
        alreadySoldYesterday: 0,
        currentStock: 15
      }
    ]);
    await db.settings.put({ key: 'billCounter', value: 1001 });
  });

  it('handles atomic checkout, edit delta, idempotent void, and revenue parity', async () => {
    const bill1 = await createBillAtomic(
      {
        createdAt: '2026-12-07T10:00:00+05:30',
        paymentMode: 'UPI',
        subtotal: 252,
        extraDiscount: 12,
        grandTotal: 240,
        items: [
          { productId: 'PROD-01', name: 'PUTTUPODI', brand: 'Ponkathir', weight: '500GM', qty: 2, rate: 70, amount: 140 },
          { productId: 'PROD-02', name: 'BANANA CHIPS', brand: 'Pappadam & Chips', weight: '250GM', qty: 1, rate: 112, amount: 112 }
        ]
      },
      db
    );

    expect(bill1.billNo).toBe('BILL-1001');
    expect(bill1.saleDate).toBe('2026-12-07');
    expect(bill1.weekday).toBe('Monday');

    let p1 = await db.products.get('PROD-01');
    let p2 = await db.products.get('PROD-02');
    expect(p1.currentStock).toBe(18);
    expect(p2.currentStock).toBe(14);
    expect((await db.settings.get('billCounter')).value).toBe(1002);

    // Edit bill1: change PROD-01 qty from 2 -> 3, grandTotal -> 310
    await updateBillAtomic(
      {
        ...bill1,
        subtotal: 322,
        extraDiscount: 12,
        grandTotal: 310,
        editReason: 'Customer added 1 more packet',
        items: [
          { productId: 'PROD-01', name: 'PUTTUPODI', brand: 'Ponkathir', weight: '500GM', qty: 3, rate: 70, amount: 210 },
          { productId: 'PROD-02', name: 'BANANA CHIPS', brand: 'Pappadam & Chips', weight: '250GM', qty: 1, rate: 112, amount: 112 }
        ]
      },
      db
    );

    p1 = await db.products.get('PROD-01');
    expect(p1.currentStock).toBe(17);

    // Revenue parity check: Day-wise ledger netRevenue === Item Sales totalRevenue === 310
    const allBills = await getAllBillsWithItems(db);
    const ledger = buildDayWiseLedger(allBills);
    const ledgerTotal = ledger.reduce((s, d) => s + d.netRevenue, 0);
    const allProds = await db.products.toArray();
    const { items: analyzedItems } = analyzeItemSales(allBills, allProds);
    const itemSalesTotal = Number(
      analyzedItems.reduce((s, i) => s + i.totalRevenue, 0).toFixed(2)
    );

    expect(ledgerTotal).toBe(310);
    expect(itemSalesTotal).toBe(310);

    // Void bill1 (and verify idempotency + blocked edit)
    const voidRes1 = await voidBillAtomic('BILL-1001', 'Cancelled', db);
    expect(voidRes1.skipped).toBe(false);

    const voidRes2 = await voidBillAtomic('BILL-1001', 'Duplicate void', db);
    expect(voidRes2.skipped).toBe(true);

    p1 = await db.products.get('PROD-01');
    p2 = await db.products.get('PROD-02');
    expect(p1.currentStock).toBe(20);
    expect(p2.currentStock).toBe(15);

    await expect(updateBillAtomic(bill1, db)).rejects.toThrow();

    const events = await getBillEvents(bill1.id, db);
    expect(events.map((e) => e.type)).toEqual(['create', 'edit', 'void']);
  });

  it('roundtrips full JSON backup -> reset -> restore exactly', async () => {
    await createBillAtomic(
      {
        createdAt: '2026-12-07T11:30:00+05:30',
        paymentMode: 'Cash',
        subtotal: 140,
        grandTotal: 140,
        items: [
          { productId: 'PROD-01', name: 'PUTTUPODI', brand: 'Ponkathir', weight: '500GM', qty: 2, rate: 70, amount: 140 }
        ]
      },
      db
    );

    const backup = await buildFullBackupPayload(db);
    expect(backup.products.length).toBe(2);
    expect(backup.bills.length).toBe(1);
    expect(backup.billCounter).toBe(1002);

    await resetDatabaseToDefaults(db);
    expect(await db.bills.count()).toBe(0);
    expect((await db.settings.get('billCounter')).value).toBe(1001);

    await restoreFullBackup(backup, db);
    expect(await db.products.count()).toBe(2);
    expect(await db.bills.count()).toBe(1);
    expect((await db.settings.get('billCounter')).value).toBe(1002);
    expect((await db.products.get('PROD-01')).currentStock).toBe(18);
  });

  it('migrates legacy localStorage data with dates, weekdays, and hashed PIN', async () => {
    const mockMap = new Map([
      [
        'malayalee_club_products_v1',
        JSON.stringify([
          { id: 'PROD-01', srNo: 1, name: 'PUTTUPODI', brand: 'Ponkathir', weight: '500GM', mrp: 70, openingQty: 10, currentStock: 8 }
        ])
      ],
      [
        'malayalee_club_bills_v1',
        JSON.stringify([
          {
            billNo: 'BILL-1005',
            dateTime: '2026-12-06T16:15:00+05:30',
            paymentMode: 'UPI',
            grandTotal: 140,
            items: [{ productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 2, rate: 70, amount: 140 }]
          }
        ])
      ],
      ['malayalee_club_bill_counter_v1', '1006'],
      ['malayalee_club_admin_pin_v1', '4321']
    ]);

    const fakeStorage = {
      getItem: (k) => mockMap.get(k) ?? null
    };

    const migrationDb = createTestDb();
    const res = await migrateFromLocalStorage(migrationDb, fakeStorage);
    expect(res.alreadyMigrated).toBe(false);
    expect(res.migratedBillsCount).toBe(1);

    const migratedBills = await getAllBillsWithItems(migrationDb);
    expect(migratedBills[0].saleDate).toBe('2026-12-06');
    expect(migratedBills[0].weekday).toBe('Sunday');
    expect(migratedBills[0].status).toBe('active');
    expect(migratedBills[0].items[0].netAmount).toBe(140);

    const pinRow = await migrationDb.settings.get('adminPinHash');
    expect(await verifyPin('4321', pinRow.value)).toBe(true);
  });
});

describe('Multi-counter prefixes, sync outbox & cloud history restoration', () => {
  it('generates collision-free per-counter bill numbers and enqueues outbox ops', async () => {
    const dbA = createTestDb();
    await dbA.products.put({
      id: 'PROD-01',
      srNo: 1,
      name: 'PUTTUPODI',
      brand: 'Ponkathir',
      weight: '500GM',
      mrp: 70,
      openingQty: 20,
      currentStock: 20
    });

    const billA = await createBillAtomic(
      {
        counterPrefix: 'A',
        createdAt: '2026-12-07T14:00:00+05:30',
        paymentMode: 'Cash',
        grandTotal: 70,
        items: [{ productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 1, rate: 70, amount: 70 }]
      },
      dbA
    );
    const billB = await createBillAtomic(
      {
        counterPrefix: 'B',
        createdAt: '2026-12-07T14:01:00+05:30',
        paymentMode: 'UPI',
        grandTotal: 70,
        items: [{ productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 1, rate: 70, amount: 70 }]
      },
      dbA
    );

    expect(billA.billNo).toBe('A-1001');
    expect(billB.billNo).toBe('B-1001');
    expect(await dbA.sync_outbox.count()).toBe(2);

    const rpcCalls = [];
    const mockClient = {
      rpc: async (fn, args) => {
        rpcCalls.push({ fn, args });
        return { error: null };
      }
    };

    const flushRes = await flushSyncOutbox(dbA, mockClient);
    expect(flushRes.flushed).toBe(2);
    expect(flushRes.remaining).toBe(0);
    expect(rpcCalls.map((c) => c.fn)).toEqual(['rpc_create_bill', 'rpc_create_bill']);
  });

  it('restores full shared history and advances counter when a new user opens the link', async () => {
    const freshDeviceDb = createTestDb();
    const cloudProduct = toDbProduct({
      id: 'PROD-01',
      srNo: 1,
      name: 'PUTTUPODI',
      brand: 'Ponkathir',
      weight: '500GM',
      mrp: 70,
      openingQty: 20,
      currentStock: 17
    });
    const cloudBill = toDbBill({
      id: 'bill-uuid-1',
      billNo: 'B-1004',
      createdAt: '2026-12-07T12:00:00.000Z',
      saleDate: '2026-12-07',
      weekday: 'Monday',
      paymentMode: 'UPI',
      subtotal: 210,
      extraDiscount: 0,
      grandTotal: 210,
      status: 'active'
    });
    const cloudItem = toDbBillItem({
      id: 'item-uuid-1',
      billId: 'bill-uuid-1',
      saleDate: '2026-12-07',
      productId: 'PROD-01',
      name: 'PUTTUPODI',
      brand: 'Ponkathir',
      weight: '500GM',
      qty: 3,
      rate: 70,
      amount: 210,
      lineDiscountShare: 0,
      netAmount: 210
    });

    const tableRows = {
      products: [cloudProduct],
      bills: [cloudBill],
      bill_items: [cloudItem],
      stock_movements: [],
      bill_events: [],
      settings: [{ key: 'stallInfo', value: { stallName: 'Shared Cloud Stall' }, updated_at: '2026-12-07T12:00:00.000Z' }]
    };

    const mockSupabase = {
      from: (table) => ({
        select: () => ({
          order: async () => ({ data: tableRows[table] || [], error: null }),
          then: (resolve) => resolve({ data: tableRows[table] || [], error: null })
        })
      })
    };

    const pullRes = await pullCloudStateToLocal(freshDeviceDb, mockSupabase);
    expect(pullRes.mode).toBe('pulled');
    expect(pullRes.billsCount).toBe(1);

    const restoredBills = await getAllBillsWithItems(freshDeviceDb);
    expect(restoredBills.length).toBe(1);
    expect(restoredBills[0].billNo).toBe('B-1004');
    expect(restoredBills[0].items[0].qty).toBe(3);

    const counterB = await freshDeviceDb.settings.get('billCounter_B');
    expect(counterB.value).toBe(1005);

    const countersMap = computeCountersFromBills([{ billNo: 'A-1012' }, { billNo: 'B-1004' }]);
    expect(countersMap.get('billCounter_A')).toBe(1012);
    expect(countersMap.get('billCounter_B')).toBe(1004);
  });

  it('stores stall metadata on new bills, updates existing bills when requested, and reflects in receipts', async () => {
    const stallDb = createTestDb();
    await stallDb.products.put({
      id: 'PROD-01',
      srNo: 1,
      name: 'PUTTUPODI',
      brand: 'Ponkathir',
      weight: '500GM',
      mrp: 70,
      openingQty: 20,
      currentStock: 20
    });
    await stallDb.settings.put({
      key: 'stallInfo',
      value: { stallName: 'Stall Alpha', eventTitle: 'Onam Fest', location: 'Kochi' }
    });

    const bill1 = await createBillAtomic(
      {
        counterPrefix: 'A',
        createdAt: '2026-12-07T14:30:00+05:30',
        paymentMode: 'Cash',
        grandTotal: 70,
        items: [{ productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 1, rate: 70, amount: 70 }]
      },
      stallDb
    );

    expect(bill1.stallName).toBe('Stall Alpha');
    expect(resolveEffectiveStall(bill1, {}).stallName).toBe('Stall Alpha');
    expect(generateWhatsAppBillMessage(bill1, {})).toContain('STALL ALPHA');

    // Rename Stall Alpha -> Malabar Snacks and update matching bills
    await updateBillsStallMetadata(
      { stallName: 'Malabar Snacks', eventTitle: 'Fest 2026', location: 'Thrissur' },
      { scope: 'matching', previousStallName: 'Stall Alpha' },
      stallDb
    );

    // Create a bill for a completely separate second stall
    const bill2 = await createBillAtomic(
      {
        counterPrefix: 'B',
        stallName: 'Kochi Spice Stall',
        stallInfo: { stallName: 'Kochi Spice Stall', eventTitle: '', location: '' },
        createdAt: '2026-12-07T14:45:00+05:30',
        paymentMode: 'UPI',
        grandTotal: 70,
        items: [{ productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 1, rate: 70, amount: 70 }]
      },
      stallDb
    );

    const billsAfterRename = await getAllBillsWithItems(stallDb);
    const updatedB1 = billsAfterRename.find((b) => b.billNo === bill1.billNo);
    const keptB2 = billsAfterRename.find((b) => b.billNo === bill2.billNo);

    expect(updatedB1.stallName).toBe('Malabar Snacks');
    expect(keptB2.stallName).toBe('Kochi Spice Stall');
    expect(resolveEffectiveStall(updatedB1, {}).location).toBe('Thrissur');
    expect(generateWhatsAppBillMessage(updatedB1, {})).toContain('MALABAR SNACKS');
    expect(generateWhatsAppBillMessage(keptB2, {})).toContain('KOCHI SPICE STALL');
    expect(generateWhatsAppBillMessage(keptB2, {})).not.toContain('Nanma Onanilavu');
  });
});

describe('CSV Import into Database (Products & Bills)', () => {
  it('parses and merges Inventory CSV into products + sync_outbox', async () => {
    const csv = [
      'Sr No,Product Name,Brand,Weight,MRP (₹),Opening Qty,Prior Adjustment Qty,Current Stock,Status',
      '1,"PONKATHIR WHITE PUTTUPODI","Ponkathir","500GM",70,40,0,35,"In Stock"',
      '2,"JACKFRUIT HALWA, SPECIAL","Homemade","250GM",150,25,0,25,"In Stock"'
    ].join('\n');

    expect(detectCSVType(csv.split('\n')[0].split(','))).toBe('products');
    const parsed = parseProductsCSV(csv);
    expect(parsed.errors.length).toBe(0);
    expect(parsed.records.length).toBe(2);
    expect(parsed.records[1].name).toBe('JACKFRUIT HALWA, SPECIAL');

    const importDb = createTestDb();
    await importDb.products.put({
      id: 'PROD-01',
      srNo: 1,
      name: 'PONKATHIR WHITE PUTTUPODI',
      brand: 'Ponkathir',
      weight: '500GM',
      mrp: 67,
      openingQty: 10,
      currentStock: 10
    });

    const res = await importProductsToDatabase(parsed.records, { mode: 'merge' }, importDb);
    expect(res.updatedCount).toBe(1);
    expect(res.addedCount).toBe(1);

    const allProds = await importDb.products.toArray();
    expect(allProds.length).toBe(2);
    expect(allProds.find((p) => p.id === 'PROD-01').mrp).toBe(70);
    expect(allProds.find((p) => p.id === 'PROD-01').currentStock).toBe(35);

    const outbox = await importDb.sync_outbox.toArray();
    expect(outbox.some((o) => o.op === 'upsert_products')).toBe(true);
  });

  it('parses and imports Sales Log CSV into bills, bill_items, and sync_outbox without double-deducting stock', async () => {
    const csv = [
      'Bill No,Stall Name,Date,Day,Time,Customer Name,Customer Phone,Payment Mode,Items Count,Items Detail,Subtotal (₹),Discount (₹),Grand Total (₹),Status,Edited',
      '"B-1010","Malabar Snacks","2026-12-06","Sunday","04:15 pm","Asha","9876543210","UPI",3,"PONKATHIR WHITE PUTTUPODI (500GM) x2 @ ₹70 | BANANA CHIPS (250GM) x1 @ ₹112",252,12,240,"active","No"'
    ].join('\n');

    const parsed = parseBillsCSV(csv);
    expect(parsed.errors.length).toBe(0);
    expect(parsed.records.length).toBe(1);
    expect(parsed.records[0].items.length).toBe(2);

    const importDb = createTestDb();
    await importDb.products.put({
      id: 'PROD-01',
      srNo: 1,
      name: 'PONKATHIR WHITE PUTTUPODI',
      brand: 'Ponkathir',
      weight: '500GM',
      mrp: 70,
      openingQty: 20,
      currentStock: 18
    });

    const res1 = await importBillsToDatabase(parsed.records, { duplicateStrategy: 'skip', deductStock: false }, importDb);
    expect(res1.importedCount).toBe(1);
    expect(res1.skippedCount).toBe(0);

    // Duplicate import should skip existing B-1010
    const res2 = await importBillsToDatabase(parsed.records, { duplicateStrategy: 'skip', deductStock: false }, importDb);
    expect(res2.importedCount).toBe(0);
    expect(res2.skippedCount).toBe(1);

    const bills = await getAllBillsWithItems(importDb);
    expect(bills.length).toBe(1);
    expect(bills[0].billNo).toBe('B-1010');
    expect(bills[0].stallName).toBe('Malabar Snacks');
    expect(bills[0].items.length).toBe(2);
    const netSum = Number(bills[0].items.reduce((s, i) => s + i.netAmount, 0).toFixed(2));
    expect(netSum).toBe(240);

    // Stock remained untouched (18) because deductStock: false
    expect((await importDb.products.get('PROD-01')).currentStock).toBe(18);
    // Counter for B advanced past 1010
    expect((await importDb.settings.get('billCounter_B')).value).toBe(1011);
    // Sync outbox queued create_bill
    expect((await importDb.sync_outbox.toArray()).some((o) => o.op === 'create_bill')).toBe(true);
  });

  it('strictly rejects non-exported CSV headers and missing Bill No rows without IMP- fallbacks', () => {
    // 6-column arbitrary product CSV must be rejected
    const arbitraryProductCsv = [
      'Product Name,Brand,Weight,MRP (₹),Opening Qty,Current Stock',
      'PONKATHIR WHITE PUTTUPODI,Ponkathir,500GM,67,30,30'
    ].join('\n');
    expect(detectCSVType(arbitraryProductCsv.split('\n')[0].split(','))).toBeNull();
    const rejectedProd = parseProductsCSV(arbitraryProductCsv);
    expect(rejectedProd.records.length).toBe(0);
    expect(rejectedProd.errors.length).toBeGreaterThan(0);

    // Arbitrary / partial bill CSV must be rejected
    const arbitraryBillCsv = [
      'Bill No,Grand Total',
      'B-1001,250'
    ].join('\n');
    expect(detectCSVType(arbitraryBillCsv.split('\n')[0].split(','))).toBeNull();
    const rejectedBill = parseBillsCSV(arbitraryBillCsv);
    expect(rejectedBill.records.length).toBe(0);
    expect(rejectedBill.errors.length).toBeGreaterThan(0);

    // Website 15-column header with empty Bill No must skip row and NOT generate IMP-... fallback
    const missingBillNoCsv = [
      'Bill No,Stall Name,Date,Day,Time,Customer Name,Customer Phone,Payment Mode,Items Count,Items Detail,Subtotal (₹),Discount (₹),Grand Total (₹),Status,Edited',
      ',"Malabar Snacks","2026-12-06","Sunday","04:15 pm","Asha","","Cash",1,"ITEM (100GM) x1 @ ₹50",50,0,50,"active","No"'
    ].join('\n');
    const parsedMissingBillNo = parseBillsCSV(missingBillNoCsv);
    expect(parsedMissingBillNo.records.length).toBe(0);
    expect(parsedMissingBillNo.errors[0]).toContain('Bill No is empty');

    // parseExportedCSV rejects unrelated CSVs
    const unknownRes = parseExportedCSV('Col A,Col B\n1,2');
    expect(unknownRes.type).toBeNull();
    expect(unknownRes.records.length).toBe(0);
    expect(unknownRes.errors.length).toBeGreaterThan(0);
  });

  it('builds understandable Daily Summary CSV (bills, total items, revenue per day) and Product Qty Sold CSV with totals', () => {
    const sampleProducts = [
      { id: 'PROD-01', srNo: 1, name: 'PUTTUPODI', brand: 'Ponkathir', weight: '500GM', mrp: 70, openingQty: 20, currentStock: 16 },
      { id: 'PROD-02', srNo: 2, name: 'BANANA CHIPS', brand: 'Snacks', weight: '250GM', mrp: 110, openingQty: 10, currentStock: 8 }
    ];
    const sampleBills = [
      {
        billNo: 'A-1001',
        stallName: 'Main Stall',
        saleDate: '2026-12-06',
        weekday: 'Sunday',
        createdAt: '2026-12-06T11:00:00+05:30',
        paymentMode: 'Cash',
        subtotal: 250,
        extraDiscount: 10,
        grandTotal: 240,
        status: 'active',
        items: [
          { productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 2, rate: 70, amount: 140, netAmount: 134 },
          { productId: 'PROD-02', name: 'BANANA CHIPS', weight: '250GM', qty: 1, rate: 110, amount: 110, netAmount: 106 }
        ]
      },
      {
        billNo: 'A-1002',
        stallName: 'Main Stall',
        saleDate: '2026-12-07',
        weekday: 'Monday',
        createdAt: '2026-12-07T15:00:00+05:30',
        paymentMode: 'UPI',
        subtotal: 250,
        extraDiscount: 0,
        grandTotal: 250,
        status: 'active',
        items: [
          { productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 2, rate: 70, amount: 140, netAmount: 140 },
          { productId: 'PROD-02', name: 'BANANA CHIPS', weight: '250GM', qty: 1, rate: 110, amount: 110, netAmount: 110 }
        ]
      },
      {
        billNo: 'A-1003',
        stallName: 'Main Stall',
        saleDate: '2026-12-07',
        weekday: 'Monday',
        createdAt: '2026-12-07T16:00:00+05:30',
        paymentMode: 'Cash',
        subtotal: 70,
        extraDiscount: 0,
        grandTotal: 70,
        status: 'void',
        items: [{ productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 1, rate: 70, amount: 70 }]
      }
    ];

    const dailyRows = buildDailySummaryCSVRows(sampleBills, { stallName: 'Main Stall' });
    expect(dailyRows[0]).toEqual(DAILY_SUMMARY_CSV_HEADERS);
    // Row 1 = 2026-12-07 (Monday): 1 active bill, 1 voided, 3 items, ₹250 revenue (UPI)
    expect(dailyRows[1]).toEqual(['2026-12-07', 'Monday', 'Main Stall', 1, 1, 3, 250, 0, 250, 0, 250, 0, 250]);
    // Row 2 = 2026-12-06 (Sunday): 1 active bill, 0 voided, 3 items, ₹240 revenue (Cash)
    expect(dailyRows[2]).toEqual(['2026-12-06', 'Sunday', 'Main Stall', 1, 0, 3, 250, 10, 240, 240, 0, 0, 240]);
    // Row 3 = TOTAL across 2 days: 2 active bills, 1 voided, 6 items, ₹490 total revenue
    expect(dailyRows[3][0]).toBe('TOTAL');
    expect(dailyRows[3][3]).toBe(2);
    expect(dailyRows[3][4]).toBe(1);
    expect(dailyRows[3][5]).toBe(6);
    expect(dailyRows[3][8]).toBe(490);

    const { items } = analyzeItemSales(sampleBills, sampleProducts, { sortBy: 'qty_desc' });
    const prodRows = buildProductSalesQtyCSVRows(items);
    expect(prodRows[0]).toEqual(PRODUCT_QTY_SOLD_CSV_HEADERS);
    // PUTTUPODI sold 4 units (2 bills), ₹274 revenue; BANANA CHIPS sold 2 units (2 bills), ₹216 revenue
    expect(prodRows[1][1]).toBe('PUTTUPODI');
    expect(prodRows[1][5]).toBe(4);
    expect(prodRows[1][7]).toBe(274);
    expect(prodRows[2][1]).toBe('BANANA CHIPS');
    expect(prodRows[2][5]).toBe(2);
    expect(prodRows[2][7]).toBe(216);
    // TOTAL row sums 6 units sold and ₹490 revenue
    expect(prodRows[3][1]).toBe('TOTAL (ALL LISTED PRODUCTS)');
    expect(prodRows[3][5]).toBe(6);
    expect(prodRows[3][7]).toBe(490);
  });

  it('filters sales, day-wise ledger, and item sales analytics accurately by stall', () => {
    const products = [
      { id: 'PROD-01', srNo: 1, name: 'PUTTUPODI', brand: 'Ponkathir', weight: '500GM', mrp: 70, openingQty: 30, alreadySoldYesterday: 5, currentStock: 22 }
    ];
    const bills = [
      {
        billNo: 'A-1001',
        stallName: 'Stall Alpha',
        saleDate: '2026-12-07',
        weekday: 'Monday',
        createdAt: '2026-12-07T10:00:00+05:30',
        grandTotal: 140,
        status: 'active',
        items: [{ productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 2, rate: 70, amount: 140, netAmount: 140 }]
      },
      {
        billNo: 'B-1001',
        stallName: 'Malabar Snacks',
        saleDate: '2026-12-07',
        weekday: 'Monday',
        createdAt: '2026-12-07T12:00:00+05:30',
        grandTotal: 210,
        status: 'active',
        items: [{ productId: 'PROD-01', name: 'PUTTUPODI', weight: '500GM', qty: 3, rate: 70, amount: 210, netAmount: 210 }]
      }
    ];

    const stalls = getAvailableStallNames(bills, { stallName: 'Stall Alpha' }, [{ stallName: 'Kochi Pop-Up' }]);
    expect(stalls).toEqual(['Stall Alpha', 'Kochi Pop-Up', 'Malabar Snacks']);

    const malabarBills = filterBillsByStall(bills, 'Malabar Snacks');
    expect(malabarBills.map((b) => b.billNo)).toEqual(['B-1001']);
    expect(buildDayWiseLedger(malabarBills)[0].netRevenue).toBe(210);

    const { items: malabarItems, totalBillsAnalyzed } = analyzeItemSales(bills, products, {
      stallFilter: 'Malabar Snacks'
    });
    expect(totalBillsAnalyzed).toBe(1);
    expect(malabarItems[0].totalSoldQty).toBe(3);
    expect(malabarItems[0].totalRevenue).toBe(210);
  });
});
