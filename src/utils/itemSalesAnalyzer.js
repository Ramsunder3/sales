/**
 * itemSalesAnalyzer.js
 * Analyzes bills to compute live item-by-item sales metrics, apportioned net revenue,
 * order frequency, date-by-date breakdowns, stock depletion, and live transaction feeds.
 */

import { toSaleDate, getWeekday, formatBillTimestamp } from './dateUtils';
import { findMatchingProduct, normalizeStr } from './stockMath';
import { filterBillsByStall } from '../db/reportsRepo';

export { normalizeStr, findMatchingProduct };

/**
 * Filter bills by canonical saleDate ('all', specific 'YYYY-MM-DD', or range) and weekday.
 */
export const filterBillsByDate = (
  bills,
  dateRange = 'all',
  customDateOrRange = null,
  weekdayFilter = 'all'
) => {
  if (!bills || !Array.isArray(bills)) return [];

  return bills.filter((b) => {
    const billSaleDate = b.saleDate || toSaleDate(b.createdAt || b.dateTime);
    const billWeekday = b.weekday || getWeekday(billSaleDate);

    if (weekdayFilter && weekdayFilter !== 'all' && billWeekday !== weekdayFilter) {
      return false;
    }

    if (!dateRange || dateRange === 'all') {
      return true;
    }

    if (/^\d{4}-\d{2}-\d{2}$/.test(dateRange)) {
      return billSaleDate === dateRange;
    }

    if (dateRange === 'range' && customDateOrRange) {
      const { from, to } = customDateOrRange;
      if (from && billSaleDate < from) return false;
      if (to && billSaleDate > to) return false;
      return true;
    }

    if (dateRange === 'custom' && customDateOrRange) {
      return billSaleDate === toSaleDate(customDateOrRange);
    }

    return true;
  });
};

/**
 * Main analyzer function: extracts live item sales metrics by scanning active bills.
 * Uses apportioned `netAmount` when available so sum of item revenues matches `grandTotal`.
 */
export const analyzeItemSales = (bills = [], products = [], options = {}) => {
  const {
    dateRange = 'all',
    customDate = null,
    weekdayFilter = 'all',
    stallFilter = 'all',
    fallbackStallName = '',
    includeVoid = false,
    searchQuery = '',
    selectedCategory = 'All',
    salesStatusFilter = 'all',
    sortBy = 'qty_desc'
  } = options;

  const isAllStalls = !stallFilter || stallFilter === 'all';
  const stallBills = filterBillsByStall(bills, stallFilter, fallbackStallName);
  const candidateBills = stallBills.filter((b) => (includeVoid ? true : b.status !== 'void'));
  const activeBills = filterBillsByDate(candidateBills, dateRange, customDate, weekdayFilter);

  const isSpecificDate = /^\d{4}-\d{2}-\d{2}$/.test(dateRange);
  const itemMap = new Map();

  // 1. Initialize map with existing catalog products
  products.forEach((p) => {
    const key = p.id || `PROD-${p.srNo}`;
    const legacyPrior =
      dateRange === 'all' && isAllStalls ? parseInt(p.alreadySoldYesterday, 10) || 0 : 0;

    itemMap.set(key, {
      id: p.id || key,
      srNo: p.srNo || 0,
      name: p.name || 'Unnamed Item',
      brand: p.brand || 'Other',
      weight: p.weight || '-',
      mrp: parseFloat(p.mrp) || 0,
      openingQty: parseInt(p.openingQty, 10) || 0,
      alreadySoldYesterday: parseInt(p.alreadySoldYesterday, 10) || 0,
      soldPriorDatesQty: 0,
      currentStock: parseInt(p.currentStock, 10) || 0,
      needsQtySetup: !!p.needsQtySetup,
      needsPriceSetup: !!p.needsPriceSetup,

      billsSoldQty: 0,
      totalSoldQty: legacyPrior,
      billsRevenue: 0,
      totalRevenue: legacyPrior * (parseFloat(p.mrp) || 0),
      billCount: 0,
      lastSoldDateTime: null,
      lastSoldBillNo: null,
      lastCustomer: null,
      billsHistory: [],
      salesByDateMap: new Map(),
      paymentSplit: {
        Cash: { qty: 0, amount: 0 },
        UPI: { qty: 0, amount: 0 },
        Card: { qty: 0, amount: 0 }
      },
      hourlySales: {},
      isFromCatalog: true
    });
  });

  // Derive units sold on prior dates when inspecting a specific saleDate
  if (isSpecificDate) {
    candidateBills.forEach((bill) => {
      const billSaleDate = bill.saleDate || toSaleDate(bill.createdAt || bill.dateTime);
      if (billSaleDate >= dateRange || !Array.isArray(bill.items)) return;
      bill.items.forEach((lineItem) => {
        const matched = findMatchingProduct(products, lineItem);
        const key = matched ? matched.id || `PROD-${matched.srNo}` : null;
        if (key && itemMap.has(key)) {
          itemMap.get(key).soldPriorDatesQty += parseInt(lineItem.qty, 10) || 0;
        }
      });
    });
  }

  // 2. Iterate through filtered active bills
  activeBills.forEach((bill) => {
    if (!bill.items || !Array.isArray(bill.items)) return;

    const billCreatedAt = bill.createdAt || bill.dateTime;
    const billSaleDate = bill.saleDate || toSaleDate(billCreatedAt);
    const billWeekday = bill.weekday || getWeekday(billSaleDate);

    bill.items.forEach((lineItem) => {
      const qty = parseInt(lineItem.qty, 10) || 0;
      const rate = parseFloat(lineItem.rate) || 0;
      const grossAmount =
        lineItem.amount !== undefined && lineItem.amount !== null
          ? Number(lineItem.amount)
          : qty * rate;
      const netAmount =
        lineItem.netAmount !== undefined && lineItem.netAmount !== null
          ? Number(lineItem.netAmount)
          : grossAmount;
      const paymentMode = bill.paymentMode || 'Cash';

      const matched = findMatchingProduct(products, lineItem);
      let itemKey = matched ? matched.id || `PROD-${matched.srNo}` : null;

      if (!itemKey) {
        itemKey = `EXTRA-${normalizeStr(lineItem.name)}-${normalizeStr(lineItem.weight)}`;
        if (!itemMap.has(itemKey)) {
          itemMap.set(itemKey, {
            id: lineItem.productId || itemKey,
            srNo: products.length + itemMap.size + 1,
            name: lineItem.name || 'Unknown Item',
            brand: lineItem.brand || 'Other',
            weight: lineItem.weight || '-',
            mrp: rate,
            openingQty: 0,
            alreadySoldYesterday: 0,
            soldPriorDatesQty: 0,
            currentStock: 0,
            needsQtySetup: false,
            needsPriceSetup: false,
            billsSoldQty: 0,
            totalSoldQty: 0,
            billsRevenue: 0,
            totalRevenue: 0,
            billCount: 0,
            lastSoldDateTime: null,
            lastSoldBillNo: null,
            lastCustomer: null,
            billsHistory: [],
            salesByDateMap: new Map(),
            paymentSplit: {
              Cash: { qty: 0, amount: 0 },
              UPI: { qty: 0, amount: 0 },
              Card: { qty: 0, amount: 0 }
            },
            hourlySales: {},
            isFromCatalog: false
          });
        }
      }

      const itemStats = itemMap.get(itemKey);
      if (itemStats) {
        itemStats.billsSoldQty += qty;
        itemStats.totalSoldQty += qty;
        itemStats.billsRevenue += netAmount;
        itemStats.totalRevenue += netAmount;
        itemStats.billCount += 1;

        if (
          !itemStats.lastSoldDateTime ||
          new Date(billCreatedAt) > new Date(itemStats.lastSoldDateTime)
        ) {
          itemStats.lastSoldDateTime = billCreatedAt;
          itemStats.lastSoldBillNo = bill.billNo;
          itemStats.lastCustomer = bill.customerName || bill.customerPhone || null;
        }

        const dateEntry = itemStats.salesByDateMap.get(billSaleDate) || {
          saleDate: billSaleDate,
          weekday: billWeekday,
          qty: 0,
          revenue: 0,
          billCount: 0
        };
        dateEntry.qty += qty;
        dateEntry.revenue += netAmount;
        dateEntry.billCount += 1;
        itemStats.salesByDateMap.set(billSaleDate, dateEntry);

        itemStats.billsHistory.push({
          billId: bill.id,
          billNo: bill.billNo,
          dateTime: billCreatedAt,
          saleDate: billSaleDate,
          weekday: billWeekday,
          customerName: bill.customerName || 'Walk-in Customer',
          customerPhone: bill.customerPhone || '',
          paymentMode,
          qty,
          rate,
          amount: grossAmount,
          netAmount,
          billGrandTotal: bill.grandTotal,
          billStatus: bill.status || 'active'
        });

        const safeMode = ['Cash', 'UPI', 'Card'].includes(paymentMode) ? paymentMode : 'Cash';
        itemStats.paymentSplit[safeMode].qty += qty;
        itemStats.paymentSplit[safeMode].amount += netAmount;

        if (billCreatedAt) {
          const hour = new Date(billCreatedAt).getHours();
          const hourKey = `${String(hour).padStart(2, '0')}:00`;
          itemStats.hourlySales[hourKey] = (itemStats.hourlySales[hourKey] || 0) + qty;
        }
      }
    });
  });

  // 3. Process computed fields & depletion rates
  let itemsList = Array.from(itemMap.values()).map((item) => {
    item.billsHistory.sort((a, b) => new Date(b.dateTime) - new Date(a.dateTime));

    const salesByDate = Array.from(item.salesByDateMap.values()).sort((a, b) =>
      b.saleDate.localeCompare(a.saleDate)
    );

    const opening = item.openingQty || item.totalSoldQty + item.currentStock || 0;
    const depletionPercent =
      opening > 0 ? Math.min(100, Math.round((item.totalSoldQty / opening) * 100)) : 0;

    let salesStatus = 'no_sales';
    if (item.currentStock <= 0 && item.isFromCatalog) {
      salesStatus = 'out_of_stock';
    } else if (item.currentStock > 0 && item.currentStock <= 5) {
      salesStatus = 'low_stock';
    } else if (item.totalSoldQty >= 15 || depletionPercent >= 50) {
      salesStatus = 'fast_selling';
    } else if (item.totalSoldQty > 0) {
      salesStatus = 'active';
    }

    const { salesByDateMap: _discarded, ...rest } = item;

    return {
      ...rest,
      totalRevenue: Number(item.totalRevenue.toFixed(2)),
      billsRevenue: Number(item.billsRevenue.toFixed(2)),
      salesByDate,
      effectiveOpening: opening,
      depletionPercent,
      salesStatus,
      avgQtyPerOrder: item.billCount > 0 ? (item.billsSoldQty / item.billCount).toFixed(1) : '0'
    };
  });

  // 4. Filtering
  if (selectedCategory && selectedCategory !== 'All') {
    itemsList = itemsList.filter((item) => item.brand === selectedCategory);
  }

  if (salesStatusFilter && salesStatusFilter !== 'all') {
    itemsList = itemsList.filter((item) => {
      if (salesStatusFilter === 'sold') return item.totalSoldQty > 0;
      if (salesStatusFilter === 'unsold') return item.totalSoldQty === 0;
      if (salesStatusFilter === 'fast') return item.salesStatus === 'fast_selling';
      if (salesStatusFilter === 'low_stock') return item.salesStatus === 'low_stock';
      if (salesStatusFilter === 'out_of_stock') return item.salesStatus === 'out_of_stock';
      return true;
    });
  }

  if (searchQuery && searchQuery.trim()) {
    const q = searchQuery.toLowerCase().trim();
    itemsList = itemsList.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.brand.toLowerCase().includes(q) ||
        item.weight.toLowerCase().includes(q) ||
        String(item.srNo) === q ||
        (item.lastSoldBillNo && item.lastSoldBillNo.toLowerCase().includes(q))
    );
  }

  // 5. Sorting
  itemsList.sort((a, b) => {
    if (sortBy === 'qty_desc') return b.totalSoldQty - a.totalSoldQty;
    if (sortBy === 'qty_asc') return a.totalSoldQty - b.totalSoldQty;
    if (sortBy === 'revenue_desc') return b.totalRevenue - a.totalRevenue;
    if (sortBy === 'revenue_asc') return a.totalRevenue - b.totalRevenue;
    if (sortBy === 'orders_desc') return b.billCount - a.billCount;
    if (sortBy === 'name_asc') return a.name.localeCompare(b.name);
    if (sortBy === 'stock_asc') return a.currentStock - b.currentStock;
    if (sortBy === 'recent') {
      const timeA = a.lastSoldDateTime ? new Date(a.lastSoldDateTime).getTime() : 0;
      const timeB = b.lastSoldDateTime ? new Date(b.lastSoldDateTime).getTime() : 0;
      return timeB - timeA;
    }
    return b.totalSoldQty - a.totalSoldQty;
  });

  return {
    items: itemsList,
    totalBillsAnalyzed: activeBills.length,
    activeBills
  };
};

/**
 * Returns a live flat feed of individual items sold across all bills,
 * in reverse chronological order (newest transaction first).
 */
export const getLiveItemSalesFeed = (bills = [], limit = 100) => {
  if (!bills || !Array.isArray(bills)) return [];

  const feed = [];

  const activeBills = bills
    .filter((b) => b.status !== 'void')
    .sort((a, b) => new Date(b.createdAt || b.dateTime) - new Date(a.createdAt || a.dateTime));

  activeBills.forEach((bill) => {
    if (!bill.items || !Array.isArray(bill.items)) return;
    const createdAt = bill.createdAt || bill.dateTime;
    const saleDate = bill.saleDate || toSaleDate(createdAt);
    const weekday = bill.weekday || getWeekday(saleDate);

    bill.items.forEach((item, itemIdx) => {
      const qty = parseInt(item.qty, 10) || 0;
      const rate = parseFloat(item.rate) || 0;
      const gross =
        item.amount !== undefined && item.amount !== null ? Number(item.amount) : qty * rate;
      const net =
        item.netAmount !== undefined && item.netAmount !== null ? Number(item.netAmount) : gross;

      feed.push({
        id: `${bill.billNo}-${item.productId || itemIdx}-${createdAt}`,
        billNo: bill.billNo,
        dateTime: createdAt,
        saleDate,
        weekday,
        customerName: bill.customerName || 'Walk-in Customer',
        customerPhone: bill.customerPhone || '',
        paymentMode: bill.paymentMode || 'Cash',
        productId: item.productId,
        name: item.name,
        brand: item.brand,
        weight: item.weight,
        qty,
        rate,
        amount: net
      });
    });
  });

  return feed.slice(0, limit);
};

/**
 * Generates overall KPI metrics from the analyzed items list.
 */
export const getItemSalesSummaryStats = (analyzedItems = [], totalBillsCount = 0) => {
  let totalUnitsSold = 0;
  let totalRevenue = 0;
  let productsWithSalesCount = 0;
  let outOfStockCount = 0;
  let lowStockCount = 0;
  let fastMovingCount = 0;

  analyzedItems.forEach((item) => {
    totalUnitsSold += item.totalSoldQty;
    totalRevenue += item.totalRevenue;
    if (item.totalSoldQty > 0) productsWithSalesCount += 1;
    if (item.currentStock <= 0) outOfStockCount += 1;
    if (item.currentStock > 0 && item.currentStock <= 5) lowStockCount += 1;
    if (item.salesStatus === 'fast_selling') fastMovingCount += 1;
  });

  const topSellingByQty = [...analyzedItems]
    .filter((i) => i.totalSoldQty > 0)
    .sort((a, b) => b.totalSoldQty - a.totalSoldQty)
    .slice(0, 5);

  const topSellingByRevenue = [...analyzedItems]
    .filter((i) => i.totalRevenue > 0)
    .sort((a, b) => b.totalRevenue - a.totalRevenue)
    .slice(0, 5);

  return {
    totalUnitsSold,
    totalRevenue: Number(totalRevenue.toFixed(2)),
    totalProducts: analyzedItems.length,
    productsWithSalesCount,
    unsoldProductsCount: Math.max(0, analyzedItems.length - productsWithSalesCount),
    totalBillsCount,
    outOfStockCount,
    lowStockCount,
    fastMovingCount,
    topSellingByQty,
    topSellingByRevenue
  };
};

/**
 * Format timestamp with explicit date and weekday (never relative "Today/Yesterday").
 */
export const formatTimeAgo = (isoDate) => {
  if (!isoDate) return 'No sales recorded';
  return formatBillTimestamp(isoDate);
};
