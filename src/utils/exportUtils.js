import { toSaleDate, getWeekday, formatTimeOnly } from './dateUtils';
import { sanitizeFileSlug } from './pdfGenerator';
import { buildDayWiseLedger } from '../db/reportsRepo';

const roundMoney = (val) => Number((Number(val) || 0).toFixed(2));

export const exportToCSV = (filename, rows) => {
  const csvContent = rows
    .map((e) => e.map((cell) => `"${String(cell ?? '').replace(/"/g, '""')}"`).join(','))
    .join('\n');

  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};

export const INVENTORY_CSV_HEADERS = [
  'Sr No',
  'Product Name',
  'Brand',
  'Weight',
  'MRP (₹)',
  'Opening Qty',
  'Prior Adjustment Qty',
  'Current Stock',
  'Status'
];

export const SALES_LOG_CSV_HEADERS = [
  'Bill No',
  'Stall Name',
  'Date',
  'Day',
  'Time',
  'Customer Name',
  'Customer Phone',
  'Payment Mode',
  'Items Count',
  'Items Detail',
  'Subtotal (₹)',
  'Discount (₹)',
  'Grand Total (₹)',
  'Status',
  'Edited'
];

export const DAILY_SUMMARY_CSV_HEADERS = [
  'Date',
  'Day',
  'Stall Name',
  'Total Bills',
  'Voided Bills',
  'Total Items Sold (Qty)',
  'Gross Sales (₹)',
  'Discount (₹)',
  'Total Revenue (₹)',
  'Cash Revenue (₹)',
  'UPI Revenue (₹)',
  'Card Revenue (₹)',
  'Avg Bill Value (₹)'
];

export const PRODUCT_QTY_SOLD_CSV_HEADERS = [
  'Sr No',
  'Product Name',
  'Brand',
  'Weight',
  'MRP (₹)',
  'Quantity Sold',
  'Bill Count',
  'Total Revenue (₹)',
  'Cash Revenue (₹)',
  'UPI Revenue (₹)',
  'Card Revenue (₹)',
  'Remaining Stock',
  'Last Sold Date',
  'Status'
];

export const exportProductsCSV = (products, stallInfo = {}) => {
  const slug = sanitizeFileSlug(stallInfo?.stallName);
  const headers = INVENTORY_CSV_HEADERS;
  const dataRows = products.map((p) => [
    p.srNo,
    p.name,
    p.brand,
    p.weight,
    roundMoney(p.mrp),
    p.openingQty,
    p.alreadySoldYesterday || 0,
    p.currentStock,
    p.needsQtySetup || p.needsPriceSetup
      ? 'Pending Admin Review'
      : p.currentStock <= 0
      ? 'Out of Stock'
      : p.currentStock <= 5
      ? 'Low Stock'
      : 'In Stock'
  ]);

  const timestamp = toSaleDate(new Date());
  exportToCSV(`${slug}_Inventory_${timestamp}.csv`, [headers, ...dataRows]);
};

export const exportBillsCSV = (bills, filenamePrefix = null, stallInfo = {}) => {
  const fallbackStall = stallInfo?.stallName || 'KRL Consolidates';
  const slug = sanitizeFileSlug(fallbackStall);
  const prefix = filenamePrefix || `${slug}_SalesLog`;

  const headers = SALES_LOG_CSV_HEADERS;

  const dataRows = bills.map((b) => {
    const createdAt = b.createdAt || b.dateTime;
    const saleDate = b.saleDate || toSaleDate(createdAt);
    const weekday = b.weekday || getWeekday(saleDate);
    const timeStr = formatTimeOnly(createdAt);
    const itemsDetailStr = (b.items || [])
      .map((i) => `${i.name} (${i.weight}) x${i.qty} @ ₹${i.rate}`)
      .join(' | ');
    const subtotal = b.subtotal ?? (b.grandTotal || 0) + (b.extraDiscount ?? b.discount ?? 0);
    const discount = b.extraDiscount ?? b.discount ?? Math.max(0, subtotal - (b.grandTotal || 0));

    return [
      b.billNo,
      b.stallName || b.stallInfo?.stallName || fallbackStall,
      saleDate,
      weekday,
      timeStr,
      b.customerName || 'Walk-in',
      b.customerPhone || '',
      b.paymentMode || 'Cash',
      (b.items || []).reduce((acc, curr) => acc + (parseInt(curr.qty, 10) || 0), 0),
      itemsDetailStr,
      roundMoney(subtotal),
      roundMoney(discount),
      roundMoney(b.grandTotal || 0),
      b.status || 'active',
      b.isEdited ? 'Yes' : 'No'
    ];
  });

  const timestamp = toSaleDate(new Date());
  exportToCSV(`${prefix}_${timestamp}.csv`, [headers, ...dataRows]);
};

/**
 * Build rows for Day-Wise Summary CSV: Total Bills, Total Items Sold, and Total Revenue per day + ALL DAYS TOTAL.
 */
export const buildDailySummaryCSVRows = (bills = [], stallInfo = {}) => {
  const fallbackStall = stallInfo?.stallName || 'KRL Consolidates';
  const days = buildDayWiseLedger(bills);

  let totBills = 0;
  let totVoided = 0;
  let totUnits = 0;
  let totGross = 0;
  let totDiscount = 0;
  let totNet = 0;
  let totCash = 0;
  let totUpi = 0;
  let totCard = 0;

  const dataRows = days.map((d) => {
    totBills += d.activeBillsCount;
    totVoided += d.voidedBillsCount;
    totUnits += d.unitsSold;
    totGross += d.grossRevenue;
    totDiscount += d.discountTotal;
    totNet += d.netRevenue;
    totCash += d.cashTotal;
    totUpi += d.upiTotal;
    totCard += d.cardTotal;

    const stallsForDay =
      Array.from(
        new Set(
          (d.bills || [])
            .map((b) => b.stallName || b.stallInfo?.stallName || fallbackStall)
            .filter(Boolean)
        )
      ).join(' | ') || fallbackStall;

    return [
      d.saleDate,
      d.weekday,
      stallsForDay,
      d.activeBillsCount,
      d.voidedBillsCount,
      d.unitsSold,
      roundMoney(d.grossRevenue),
      roundMoney(d.discountTotal),
      roundMoney(d.netRevenue),
      roundMoney(d.cashTotal),
      roundMoney(d.upiTotal),
      roundMoney(d.cardTotal),
      d.avgTicketValue
    ];
  });

  if (days.length > 0) {
    dataRows.push([
      'TOTAL',
      `${days.length} Day${days.length === 1 ? '' : 's'}`,
      fallbackStall,
      totBills,
      totVoided,
      totUnits,
      roundMoney(totGross),
      roundMoney(totDiscount),
      roundMoney(totNet),
      roundMoney(totCash),
      roundMoney(totUpi),
      roundMoney(totCard),
      totBills > 0 ? Math.round(totNet / totBills) : 0
    ]);
  }

  return [DAILY_SUMMARY_CSV_HEADERS, ...dataRows];
};

export const exportDailySummaryCSV = (bills, stallInfo = {}, filenamePrefix = null) => {
  const slug = sanitizeFileSlug(stallInfo?.stallName);
  const prefix = filenamePrefix || `${slug}_DailySummary_Bills_Items_Revenue`;
  const timestamp = toSaleDate(new Date());
  exportToCSV(`${prefix}_${timestamp}.csv`, buildDailySummaryCSVRows(bills, stallInfo));
};

/**
 * Build rows for Product Quantity Sold CSV: clear per-product sold quantities & revenue + TOTAL row.
 */
export const buildProductSalesQtyCSVRows = (analyzedItems = []) => {
  let totQty = 0;
  let totRev = 0;
  let totCash = 0;
  let totUpi = 0;
  let totCard = 0;
  let totStock = 0;

  const dataRows = analyzedItems.map((item) => {
    const qty = Number(item.totalSoldQty) || 0;
    const rev = Number(item.totalRevenue) || 0;
    const cash = Number(item.paymentSplit?.Cash?.amount) || 0;
    const upi = Number(item.paymentSplit?.UPI?.amount) || 0;
    const card = Number(item.paymentSplit?.Card?.amount) || 0;
    const stock = Number(item.currentStock) || 0;

    totQty += qty;
    totRev += rev;
    totCash += cash;
    totUpi += upi;
    totCard += card;
    totStock += stock;

    const lastSaleDate = item.lastSoldDateTime ? toSaleDate(item.lastSoldDateTime) : 'Not Sold';

    return [
      item.srNo,
      item.name,
      item.brand,
      item.weight,
      roundMoney(item.mrp),
      qty,
      item.billCount || 0,
      roundMoney(rev),
      roundMoney(cash),
      roundMoney(upi),
      roundMoney(card),
      stock,
      lastSaleDate,
      item.salesStatus || ''
    ];
  });

  if (analyzedItems.length > 0) {
    dataRows.push([
      '',
      'TOTAL (ALL LISTED PRODUCTS)',
      '',
      '',
      '',
      totQty,
      '',
      roundMoney(totRev),
      roundMoney(totCash),
      roundMoney(totUpi),
      roundMoney(totCard),
      totStock,
      '',
      ''
    ]);
  }

  return [PRODUCT_QTY_SOLD_CSV_HEADERS, ...dataRows];
};

export const exportItemSalesCSV = (analyzedItems, dateRangeLabel = 'All_Dates', stallInfo = {}) => {
  const slug = sanitizeFileSlug(stallInfo?.stallName);
  const timestamp = toSaleDate(new Date());
  exportToCSV(
    `${slug}_ProductQtySold_${dateRangeLabel}_${timestamp}.csv`,
    buildProductSalesQtyCSVRows(analyzedItems)
  );
};

export const downloadJSONFile = (filename, data) => {
  const blob = new Blob([JSON.stringify(data, null, 2)], {
    type: 'application/json;charset=utf-8;'
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
};
