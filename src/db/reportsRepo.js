import { toSaleDate, getWeekday, formatDateOnly } from '../utils/dateUtils';

/**
 * Resolve the canonical stall name stored on a bill, falling back cleanly for legacy bills.
 */
export const resolveBillStallName = (bill, fallbackStallName = 'KRL Consolidates') =>
  String(bill?.stallName || bill?.stallInfo?.stallName || fallbackStallName || '').trim();

/**
 * Collect distinct stall names across active stall, saved stalls list, and existing bills.
 */
export const getAvailableStallNames = (bills = [], activeStallInfo = {}, savedStalls = []) => {
  const seen = new Map();
  const addName = (name) => {
    const clean = String(name || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen.has(key)) seen.set(key, clean);
  };

  addName(activeStallInfo?.stallName);
  if (Array.isArray(savedStalls)) {
    for (const s of savedStalls) addName(s?.stallName);
  }
  for (const b of bills) {
    addName(b?.stallName || b?.stallInfo?.stallName);
  }
  return Array.from(seen.values());
};

/**
 * Filter a bills array by stall name ('all' returns all bills unchanged).
 */
export const filterBillsByStall = (
  bills = [],
  stallFilter = 'all',
  fallbackStallName = 'KRL Consolidates'
) => {
  if (!Array.isArray(bills)) return [];
  if (!stallFilter || stallFilter === 'all') return bills;
  const target = String(stallFilter).trim().toLowerCase();
  return bills.filter((b) => resolveBillStallName(b, fallbackStallName).toLowerCase() === target);
};

/**
 * Build a complete day-wise ledger across all recorded bills (active + voided counts).
 */
export const buildDayWiseLedger = (bills = []) => {
  const dayMap = new Map();

  for (const bill of bills) {
    const createdAt = bill.createdAt || bill.dateTime;
    const saleDate = bill.saleDate || toSaleDate(createdAt);
    const weekday = bill.weekday || getWeekday(saleDate);

    if (!dayMap.has(saleDate)) {
      dayMap.set(saleDate, {
        saleDate,
        weekday,
        displayDate: formatDateOnly(saleDate),
        activeBillsCount: 0,
        voidedBillsCount: 0,
        unitsSold: 0,
        grossRevenue: 0,
        discountTotal: 0,
        netRevenue: 0,
        cashTotal: 0,
        upiTotal: 0,
        cardTotal: 0,
        bills: [],
        itemsBreakdown: new Map()
      });
    }

    const entry = dayMap.get(saleDate);
    entry.bills.push(bill);

    if (bill.status === 'void') {
      entry.voidedBillsCount += 1;
      continue;
    }

    entry.activeBillsCount += 1;
    const subtotal = Number(bill.subtotal ?? bill.grandTotal ?? 0);
    const grandTotal = Number(bill.grandTotal ?? 0);
    const discount = Number(bill.extraDiscount ?? bill.discount ?? Math.max(0, subtotal - grandTotal));

    entry.grossRevenue += subtotal;
    entry.discountTotal += discount;
    entry.netRevenue += grandTotal;

    const mode = bill.paymentMode || 'Cash';
    if (mode === 'UPI') entry.upiTotal += grandTotal;
    else if (mode === 'Card') entry.cardTotal += grandTotal;
    else entry.cashTotal += grandTotal;

    for (const item of bill.items || []) {
      const qty = parseInt(item.qty, 10) || 0;
      const net = Number(item.netAmount ?? item.amount ?? qty * (parseFloat(item.rate) || 0));
      entry.unitsSold += qty;
      const itemKey = `${item.name} (${item.weight || '-'})`;
      const prev = entry.itemsBreakdown.get(itemKey) || {
        name: item.name,
        weight: item.weight || '-',
        qty: 0,
        amount: 0
      };
      prev.qty += qty;
      prev.amount += net;
      entry.itemsBreakdown.set(itemKey, prev);
    }
  }

  const days = Array.from(dayMap.values()).sort((a, b) => b.saleDate.localeCompare(a.saleDate));
  const totalNetRevenue = days.reduce((s, d) => s + d.netRevenue, 0);

  return days.map((d) => ({
    ...d,
    avgTicketValue: d.activeBillsCount > 0 ? Math.round(d.netRevenue / d.activeBillsCount) : 0,
    revenueSharePct: totalNetRevenue > 0 ? Number(((d.netRevenue / totalNetRevenue) * 100).toFixed(1)) : 0,
    topItems: Array.from(d.itemsBreakdown.values()).sort((a, b) => b.qty - a.qty).slice(0, 3)
  }));
};

/**
 * Compute cumulative totals across a filtered bill list.
 */
export const computeCumulativeBillStats = (bills = []) => {
  let activeCount = 0;
  let voidedCount = 0;
  let editedCount = 0;
  let totalUnits = 0;
  let grossRevenue = 0;
  let discountTotal = 0;
  let netRevenue = 0;
  const paymentSplit = { Cash: 0, UPI: 0, Card: 0 };

  for (const bill of bills) {
    if (bill.isEdited) editedCount += 1;
    if (bill.status === 'void') {
      voidedCount += 1;
      continue;
    }

    activeCount += 1;
    const subtotal = Number(bill.subtotal ?? bill.grandTotal ?? 0);
    const grandTotal = Number(bill.grandTotal ?? 0);
    const discount = Number(bill.extraDiscount ?? bill.discount ?? Math.max(0, subtotal - grandTotal));

    grossRevenue += subtotal;
    discountTotal += discount;
    netRevenue += grandTotal;

    const mode = bill.paymentMode || 'Cash';
    if (paymentSplit[mode] !== undefined) paymentSplit[mode] += grandTotal;
    else paymentSplit.Cash += grandTotal;

    for (const item of bill.items || []) {
      totalUnits += parseInt(item.qty, 10) || 0;
    }
  }

  return {
    totalBills: bills.length,
    activeCount,
    voidedCount,
    editedCount,
    totalUnits,
    grossRevenue,
    discountTotal,
    netRevenue,
    paymentSplit
  };
};
