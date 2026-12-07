import { toSaleDate, getWeekday, formatTimeOnly } from './dateUtils';
import { sanitizeFileSlug } from './pdfGenerator';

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

export const exportProductsCSV = (products, stallInfo = {}) => {
  const slug = sanitizeFileSlug(stallInfo?.stallName);
  const headers = INVENTORY_CSV_HEADERS;
  const dataRows = products.map((p) => [
    p.srNo,
    p.name,
    p.brand,
    p.weight,
    p.mrp,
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
      subtotal,
      discount,
      b.grandTotal || 0,
      b.status || 'active',
      b.isEdited ? 'Yes' : 'No'
    ];
  });

  const timestamp = toSaleDate(new Date());
  exportToCSV(`${prefix}_${timestamp}.csv`, [headers, ...dataRows]);
};

export const exportItemSalesCSV = (analyzedItems, dateRangeLabel = 'All_Dates', stallInfo = {}) => {
  const slug = sanitizeFileSlug(stallInfo?.stallName);
  const headers = [
    'Sr No',
    'Product Name',
    'Brand',
    'Weight',
    'MRP (₹)',
    'Opening Qty',
    'Units Sold From Bills',
    'Total Sold Qty',
    'Net Revenue (₹)',
    'Bill Count',
    'Avg Qty / Bill',
    'Cash Sold (₹)',
    'UPI Sold (₹)',
    'Card Sold (₹)',
    'Last Sold Date',
    'Last Sold Day',
    'Last Sold Bill No',
    'Current Stock',
    'Sales Status'
  ];

  const dataRows = analyzedItems.map((item) => {
    const lastSaleDate = item.lastSoldDateTime ? toSaleDate(item.lastSoldDateTime) : 'None';
    const lastWeekday = item.lastSoldDateTime ? getWeekday(lastSaleDate) : 'None';

    return [
      item.srNo,
      item.name,
      item.brand,
      item.weight,
      item.mrp,
      item.openingQty,
      item.billsSoldQty,
      item.totalSoldQty,
      item.totalRevenue,
      item.billCount,
      item.avgQtyPerOrder,
      item.paymentSplit?.Cash?.amount || 0,
      item.paymentSplit?.UPI?.amount || 0,
      item.paymentSplit?.Card?.amount || 0,
      lastSaleDate,
      lastWeekday,
      item.lastSoldBillNo || 'N/A',
      item.currentStock,
      item.salesStatus
    ];
  });

  const timestamp = toSaleDate(new Date());
  exportToCSV(`${slug}_ItemSales_${dateRangeLabel}_${timestamp}.csv`, [headers, ...dataRows]);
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
