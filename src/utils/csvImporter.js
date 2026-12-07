/**
 * csvImporter.js
 * Strictly parses CSV files exported by this website (Inventory 9-column CSV
 * and Sales Log 15-column CSV from exportUtils.js) and rejects any other format.
 */

import { toSaleDate, getWeekday } from './dateUtils';
import { INVENTORY_CSV_HEADERS, SALES_LOG_CSV_HEADERS } from './exportUtils';

/**
 * Parse raw CSV text into a 2D array of strings, handling quotes, escaped quotes,
 * commas inside quotes, CRLF/LF newlines, and UTF-8 BOM.
 */
export const parseCSVText = (rawText = '') => {
  const text = String(rawText).replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    const next = text[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
      i += 1;
    } else if (ch === '\n' || ch === '\r') {
      row.push(cell.trim());
      if (row.some((v) => v !== '')) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((v) => v !== '')) rows.push(row);

  return rows;
};

const parseNumber = (val, fallback = 0) => {
  if (val === undefined || val === null || val === '') return fallback;
  const cleaned = String(val).replace(/[₹,\s]/g, '');
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : fallback;
};

const headersMatchExact = (headers = [], expected = []) =>
  Array.isArray(headers) &&
  headers.length === expected.length &&
  expected.every((col, idx) => String(headers[idx] || '').trim() === col);

/**
 * Strictly identify whether a header row matches this website's exported
 * Inventory CSV (9 columns) or Sales Log CSV (15 columns). Returns null otherwise.
 */
export const detectCSVType = (headers = []) => {
  if (headersMatchExact(headers, INVENTORY_CSV_HEADERS)) return 'products';
  if (headersMatchExact(headers, SALES_LOG_CSV_HEADERS)) return 'bills';
  return null;
};

/**
 * Parse "Items Detail" exported by exportBillsCSV:
 * e.g. "PONKATHIR WHITE PUTTUPODI (500GM) x2 @ ₹67 | BANANA CHIPS (250GM) x1 @ ₹112"
 */
export const parseItemsDetailString = (detailStr = '', fallbackTotal = 0) => {
  const raw = String(detailStr || '').trim();
  if (!raw) {
    return [
      {
        name: 'Imported Bill Item',
        brand: 'Other',
        weight: '-',
        qty: 1,
        rate: fallbackTotal,
        amount: fallbackTotal
      }
    ];
  }

  const parts = raw
    .split('|')
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.map((part) => {
    // Full format: NAME (WEIGHT) xQTY @ ₹RATE
    const fullMatch = part.match(/^(.+?)\s*\(([^)]*)\)\s*x(\d+)\s*@\s*₹?\s*([\d.]+)$/i);
    if (fullMatch) {
      const qty = Math.max(1, parseInt(fullMatch[3], 10) || 1);
      const rate = Math.max(0, parseFloat(fullMatch[4]) || 0);
      return {
        name: fullMatch[1].trim(),
        brand: 'Other',
        weight: fullMatch[2].trim() || '-',
        qty,
        rate,
        amount: Number((qty * rate).toFixed(2))
      };
    }

    // Simpler format: NAME xQTY @ RATE
    const simpleMatch = part.match(/^(.+?)\s*x(\d+)\s*@\s*₹?\s*([\d.]+)$/i);
    if (simpleMatch) {
      const qty = Math.max(1, parseInt(simpleMatch[2], 10) || 1);
      const rate = Math.max(0, parseFloat(simpleMatch[3]) || 0);
      return {
        name: simpleMatch[1].trim(),
        brand: 'Other',
        weight: '-',
        qty,
        rate,
        amount: Number((qty * rate).toFixed(2))
      };
    }

    // Name + optional (qty)
    const countMatch = part.match(/^(.+?)\s*\((\d+)\)$/);
    if (countMatch) {
      const qty = Math.max(1, parseInt(countMatch[2], 10) || 1);
      return {
        name: countMatch[1].trim(),
        brand: 'Other',
        weight: '-',
        qty,
        rate: 0,
        amount: 0
      };
    }

    return {
      name: part,
      brand: 'Other',
      weight: '-',
      qty: 1,
      rate: parts.length === 1 ? fallbackTotal : 0,
      amount: parts.length === 1 ? fallbackTotal : 0
    };
  });
};

const parseDateAndTimeToISO = (dateStr, timeStr) => {
  const cleanDate = String(dateStr || '').trim();
  const cleanTime = String(timeStr || '').trim();

  let isoDate = '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
    isoDate = cleanDate;
  } else if (/^\d{1,2}[/-]\d{1,2}[/-]\d{4}$/.test(cleanDate)) {
    // DD/MM/YYYY or DD-MM-YYYY (en-IN)
    const [d, m, y] = cleanDate.split(/[/-]/);
    isoDate = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
  } else if (cleanDate) {
    const parsed = new Date(cleanDate);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }

  if (!isoDate) {
    isoDate = toSaleDate(new Date());
  }

  let hours = 12;
  let minutes = 0;
  if (cleanTime) {
    const m = cleanTime.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)?$/i);
    if (m) {
      hours = parseInt(m[1], 10);
      minutes = parseInt(m[2], 10);
      const meridiem = m[3]?.toLowerCase();
      if (meridiem === 'pm' && hours < 12) hours += 12;
      if (meridiem === 'am' && hours === 12) hours = 0;
    }
  }

  const hh = String(hours).padStart(2, '0');
  const mm = String(minutes).padStart(2, '0');
  const combined = new Date(`${isoDate}T${hh}:${mm}:00+05:30`);
  return Number.isNaN(combined.getTime()) ? new Date().toISOString() : combined.toISOString();
};

/**
 * Parse a strictly validated 9-column website-exported Inventory CSV into product records.
 * Columns: Sr No, Product Name, Brand, Weight, MRP (₹), Opening Qty, Prior Adjustment Qty, Current Stock, Status
 */
export const parseProductsCSV = (rawText) => {
  const grid = parseCSVText(rawText);
  if (grid.length < 2) {
    return {
      type: 'products',
      records: [],
      errors: ['CSV must contain a header row and at least one data row.']
    };
  }

  if (!headersMatchExact(grid[0], INVENTORY_CSV_HEADERS)) {
    return {
      type: 'products',
      records: [],
      errors: [
        `Invalid Inventory CSV headers. Only website-exported Inventory CSV files (${INVENTORY_CSV_HEADERS.length} exact columns: ${INVENTORY_CSV_HEADERS.join(', ')}) are accepted.`
      ]
    };
  }

  const records = [];
  const errors = [];

  for (let r = 1; r < grid.length; r += 1) {
    const row = grid[r];
    if (row.length !== INVENTORY_CSV_HEADERS.length) {
      errors.push(
        `Row ${r + 1}: Skipped because column count (${row.length}) does not match expected ${INVENTORY_CSV_HEADERS.length} columns.`
      );
      continue;
    }

    const name = String(row[1] || '').trim();
    if (!name) {
      errors.push(`Row ${r + 1}: Skipped because Product Name is empty.`);
      continue;
    }

    const srNo = Math.round(parseNumber(row[0], r)) || r;
    const brand = String(row[2] || '').trim() || 'Others';
    const weight = String(row[3] || '').trim().toUpperCase() || '1PC';
    const mrp = Math.max(0, parseNumber(row[4], 0));
    const openingQty = Math.max(0, Math.round(parseNumber(row[5], 0)));
    const priorQty = Math.max(0, Math.round(parseNumber(row[6], 0)));
    const currentStock = Math.max(0, Math.round(parseNumber(row[7], openingQty)));

    records.push({
      srNo,
      name: name.toUpperCase(),
      brand,
      weight,
      mrp,
      openingQty,
      alreadySoldYesterday: priorQty,
      currentStock
    });
  }

  return { type: 'products', records, errors };
};

/**
 * Parse a strictly validated 15-column website-exported Sales Log CSV into bill records.
 * Columns: Bill No, Stall Name, Date, Day, Time, Customer Name, Customer Phone, Payment Mode,
 *          Items Count, Items Detail, Subtotal (₹), Discount (₹), Grand Total (₹), Status, Edited
 */
export const parseBillsCSV = (rawText) => {
  const grid = parseCSVText(rawText);
  if (grid.length < 2) {
    return {
      type: 'bills',
      records: [],
      errors: ['CSV must contain a header row and at least one data row.']
    };
  }

  if (!headersMatchExact(grid[0], SALES_LOG_CSV_HEADERS)) {
    return {
      type: 'bills',
      records: [],
      errors: [
        `Invalid Sales Log CSV headers. Only website-exported Sales Log CSV files (${SALES_LOG_CSV_HEADERS.length} exact columns: ${SALES_LOG_CSV_HEADERS.join(', ')}) are accepted.`
      ]
    };
  }

  const records = [];
  const errors = [];

  for (let r = 1; r < grid.length; r += 1) {
    const row = grid[r];
    if (row.length !== SALES_LOG_CSV_HEADERS.length) {
      errors.push(
        `Row ${r + 1}: Skipped because column count (${row.length}) does not match expected ${SALES_LOG_CSV_HEADERS.length} columns.`
      );
      continue;
    }

    const billNo = String(row[0] || '').trim();
    if (!billNo) {
      errors.push(`Row ${r + 1}: Skipped because Bill No is empty.`);
      continue;
    }

    const stallName = String(row[1] || '').trim() || undefined;
    const createdAt = parseDateAndTimeToISO(row[2], row[4]);
    const saleDate = toSaleDate(createdAt);
    const weekday = String(row[3] || '').trim() || getWeekday(saleDate);

    const custNameRaw = String(row[5] || '').trim();
    const customerName =
      custNameRaw && custNameRaw !== 'N/A' && custNameRaw !== 'Walk-in'
        ? custNameRaw
        : undefined;
    const custPhoneRaw = String(row[6] || '').trim();
    const customerPhone = custPhoneRaw && custPhoneRaw !== 'N/A' ? custPhoneRaw : undefined;

    const rawMode = String(row[7] || 'Cash').trim();
    const paymentMode = ['Cash', 'UPI', 'Card'].includes(rawMode) ? rawMode : 'Cash';

    const grandTotalVal = parseNumber(row[12], NaN);
    const items = parseItemsDetailString(
      row[9],
      Number.isFinite(grandTotalVal) ? grandTotalVal : 0
    );

    const calcSubtotal = items.reduce((s, i) => s + i.amount, 0);
    const subtotal =
      row[10] !== ''
        ? Math.max(0, parseNumber(row[10], calcSubtotal))
        : calcSubtotal || (Number.isFinite(grandTotalVal) ? grandTotalVal : 0);
    const grandTotal = Number.isFinite(grandTotalVal) ? Math.max(0, grandTotalVal) : subtotal;
    const discount =
      row[11] !== ''
        ? Math.max(0, parseNumber(row[11], 0))
        : Math.max(0, Number((subtotal - grandTotal).toFixed(2)));

    const rawStatus = String(row[13] || 'active')
      .trim()
      .toLowerCase();
    const status = rawStatus === 'void' || rawStatus === 'voided' ? 'void' : 'active';

    const rawEdited = String(row[14] || '')
      .trim()
      .toLowerCase();
    const isEdited = rawEdited === 'yes' || rawEdited === 'true';

    records.push({
      billNo,
      stallName,
      createdAt,
      saleDate,
      weekday,
      customerName,
      customerPhone,
      paymentMode,
      subtotal,
      extraDiscount: discount,
      grandTotal,
      status,
      isEdited,
      items
    });
  }

  return { type: 'bills', records, errors };
};

/**
 * Auto-detect and strictly parse either a website-exported Inventory CSV or Sales Log CSV.
 */
export const parseExportedCSV = (rawText) => {
  const grid = parseCSVText(rawText);
  if (grid.length < 2) {
    return {
      type: null,
      records: [],
      errors: ['CSV must contain a header row and at least one data row.']
    };
  }

  const detected = detectCSVType(grid[0]);
  if (detected === 'products') return parseProductsCSV(rawText);
  if (detected === 'bills') return parseBillsCSV(rawText);

  return {
    type: null,
    records: [],
    errors: [
      'Unsupported CSV format. Only Inventory CSV (9 columns) or Sales Log CSV (15 columns) exported from this website are accepted.'
    ]
  };
};
