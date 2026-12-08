import React, { useState, useMemo } from 'react';
import {
  TrendingUp,
  ShoppingBag,
  Receipt,
  AlertTriangle,
  Search,
  Banknote,
  QrCode,
  CreditCard,
  Award,
  ArrowRight,
  Calendar,
  CalendarDays,
  BarChart3,
  Filter,
  Flame,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
  X,
  Download,
  Store
} from 'lucide-react';
import {
  buildDayWiseLedger,
  getAvailableStallNames,
  filterBillsByStall
} from '../db/reportsRepo';
import { findMatchingProduct } from '../utils/stockMath';
import { exportDailySummaryCSV } from '../utils/exportUtils';
import {
  toSaleDate,
  formatDateOnly,
  formatChipDate,
  getWeekday,
  shiftSaleDate
} from '../utils/dateUtils';

export default function DashboardScreen({
  products = [],
  bills = [],
  stallInfo = {},
  savedStalls = [],
  onNavigateToItemSales,
  onNavigateToHistoryWithDate
}) {
  const [stockFilter, setStockFilter] = useState('all'); // 'all', 'low', 'out'
  const [searchQuery, setSearchQuery] = useState('');
  const [dateRangeFilter, setDateRangeFilter] = useState('all'); // 'all' or YYYY-MM-DD
  const [stallFilter, setStallFilter] = useState('all');

  // Daily Sales Table & View Controls
  const [dailyViewMode, setDailyViewMode] = useState('cards'); // 'cards' | 'table'
  const [dailySortBy, setDailySortBy] = useState('date_desc');
  const [dailySearch, setDailySearch] = useState('');

  const currentIstDate = useMemo(() => toSaleDate(new Date()), []);

  const availableStalls = useMemo(
    () => getAvailableStallNames(bills, stallInfo, savedStalls),
    [bills, stallInfo, savedStalls]
  );

  const stallBills = useMemo(
    () => filterBillsByStall(bills, stallFilter, stallInfo?.stallName || 'KRL Consolidates'),
    [bills, stallFilter, stallInfo]
  );

  // Day-by-day summary across stall-filtered bills
  const dailySalesSummary = useMemo(() => {
    const daysList = buildDayWiseLedger(stallBills).filter((d) => d.activeBillsCount > 0);
    const allTimeTotalRevenue = daysList.reduce((s, d) => s + d.netRevenue, 0);
    const allTimeTotalBills = daysList.reduce((s, d) => s + d.activeBillsCount, 0);
    const allTimeUnitsSold = daysList.reduce((s, d) => s + d.unitsSold, 0);
    const maxDayRevenue = daysList.reduce((max, d) => Math.max(max, d.netRevenue), 0);
    const totalDaysCount = daysList.length;
    const avgDailyRevenue = totalDaysCount > 0 ? Math.round(allTimeTotalRevenue / totalDaysCount) : 0;
    const bestDay =
      daysList.length > 0
        ? [...daysList].sort((a, b) => b.netRevenue - a.netRevenue)[0]
        : null;

    return {
      daysList,
      allTimeTotalRevenue,
      allTimeTotalBills,
      allTimeUnitsSold,
      maxDayRevenue,
      totalDaysCount,
      avgDailyRevenue,
      bestDay
    };
  }, [stallBills]);

  // Filtered & Sorted daily sales list
  const filteredDailySales = useMemo(() => {
    let list = [...dailySalesSummary.daysList];

    if (dailySearch.trim()) {
      const q = dailySearch.toLowerCase().trim();
      list = list.filter(
        (d) =>
          d.displayDate.toLowerCase().includes(q) ||
          d.weekday.toLowerCase().includes(q) ||
          d.saleDate.includes(q)
      );
    }

    list.sort((a, b) => {
      if (dailySortBy === 'date_desc') return b.saleDate.localeCompare(a.saleDate);
      if (dailySortBy === 'date_asc') return a.saleDate.localeCompare(b.saleDate);
      if (dailySortBy === 'revenue_desc') return b.netRevenue - a.netRevenue;
      if (dailySortBy === 'bills_desc') return b.activeBillsCount - a.activeBillsCount;
      return 0;
    });

    return list;
  }, [dailySalesSummary.daysList, dailySearch, dailySortBy]);

  // Active (non-void) bills filtered by the selected stall & saleDate
  const activeBills = useMemo(() => {
    return stallBills.filter((b) => {
      if (b.status === 'void') return false;
      if (dateRangeFilter === 'all') return true;
      const billSaleDate = b.saleDate || toSaleDate(b.createdAt || b.dateTime);
      return billSaleDate === dateRangeFilter;
    });
  }, [stallBills, dateRangeFilter]);

  // Overall KPI statistics for selected date filter
  const kpis = useMemo(() => {
    const totalRevenue = activeBills.reduce((sum, b) => sum + (b.grandTotal || 0), 0);
    const totalBillsCount = activeBills.length;

    let totalItemsSold = 0;
    activeBills.forEach((b) => {
      (b.items || []).forEach((item) => {
        totalItemsSold += parseInt(item.qty, 10) || 0;
      });
    });

    const lowStockCount = products.filter((p) => p.currentStock > 0 && p.currentStock <= 5).length;
    const outOfStockCount = products.filter((p) => p.currentStock <= 0).length;

    return {
      totalRevenue,
      totalBillsCount,
      totalItemsSold,
      lowStockCount,
      outOfStockCount
    };
  }, [activeBills, products]);

  // Payment mode summary
  const paymentBreakdown = useMemo(() => {
    const breakdown = { Cash: 0, UPI: 0, Card: 0 };
    activeBills.forEach((b) => {
      const mode = b.paymentMode || 'Cash';
      if (breakdown[mode] !== undefined) {
        breakdown[mode] += b.grandTotal || 0;
      } else {
        breakdown.Cash += b.grandTotal || 0;
      }
    });
    return breakdown;
  }, [activeBills]);

  // Sales per product map using apportioned netAmount so totals match grandTotal
  const productSalesMap = useMemo(() => {
    const map = {};
    activeBills.forEach((b) => {
      (b.items || []).forEach((item) => {
        const matched = findMatchingProduct(products, item);
        const prodId = matched ? matched.id : item.productId;
        if (!prodId) return;
        if (!map[prodId]) {
          map[prodId] = { qtySold: 0, amountSold: 0 };
        }
        const qty = parseInt(item.qty, 10) || 0;
        const net = Number(item.netAmount ?? item.amount ?? qty * (parseFloat(item.rate) || 0));
        map[prodId].qtySold += qty;
        map[prodId].amountSold += net;
      });
    });
    return map;
  }, [activeBills, products]);

  const topSellers = useMemo(() => {
    return products
      .map((p) => {
        const legacyPrior = dateRangeFilter === 'all' ? p.alreadySoldYesterday || 0 : 0;
        return {
          ...p,
          qtySold: (productSalesMap[p.id]?.qtySold || 0) + legacyPrior,
          amountSold: Number(
            ((productSalesMap[p.id]?.amountSold || 0) + legacyPrior * p.mrp).toFixed(2)
          )
        };
      })
      .sort((a, b) => b.qtySold - a.qtySold)
      .slice(0, 5);
  }, [products, productSalesMap, dateRangeFilter]);

  const filteredProducts = useMemo(() => {
    return products.filter((p) => {
      const matchesStock =
        stockFilter === 'all'
          ? true
          : stockFilter === 'low'
          ? p.currentStock > 0 && p.currentStock <= 5
          : p.currentStock <= 0;

      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q || p.name.toLowerCase().includes(q) || p.brand.toLowerCase().includes(q);

      return matchesStock && matchesSearch;
    });
  }, [products, stockFilter, searchQuery]);

  const selectedDateLabel =
    dateRangeFilter === 'all'
      ? 'All Recorded Dates'
      : `${formatDateOnly(dateRangeFilter)} · ${getWeekday(dateRangeFilter)}`;

  const latestSalesDate = dailySalesSummary.daysList[0]?.saleDate || null;

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Top Header & Date Picker Controls */}
      <div className="glass-panel p-5 space-y-3 border-teal-500/30">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-6 h-6 text-emerald-400" />
              Live Counter Dashboard
            </h2>
            <p className="text-xs text-slate-400">
              Real-time revenue, day-by-day calendar breakdown, payment collections, and stock tracking.
            </p>
          </div>

          {/* Stall Filter + Date Picker + Prev/Next */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5 text-xs">
              <Store className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <select
                aria-label="Filter dashboard sales by stall"
                value={stallFilter}
                onChange={(e) => setStallFilter(e.target.value)}
                className="bg-transparent text-teal-300 font-semibold focus:outline-none cursor-pointer max-w-[170px]"
              >
                <option value="all" className="bg-slate-900 text-white">
                  All Stalls ({availableStalls.length})
                </option>
                {availableStalls.map((s) => (
                  <option key={s} value={s} className="bg-slate-900 text-white">
                    {s}
                  </option>
                ))}
              </select>
            </div>

            <button
              onClick={() => setDateRangeFilter('all')}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition ${
                dateRangeFilter === 'all'
                  ? 'bg-teal-600 text-white border-teal-400 shadow'
                  : 'bg-slate-900 text-slate-300 border-slate-700 hover:text-white'
              }`}
            >
              All Days
            </button>

            <div className="flex items-center bg-slate-900 border border-slate-700 rounded-xl p-0.5">
              <button
                type="button"
                onClick={() =>
                  setDateRangeFilter((prev) =>
                    shiftSaleDate(prev === 'all' ? currentIstDate : prev, -1)
                  )
                }
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
                title="Previous day"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <input
                type="date"
                value={dateRangeFilter === 'all' ? '' : dateRangeFilter}
                onChange={(e) => setDateRangeFilter(e.target.value || 'all')}
                className="bg-transparent text-xs font-bold text-white px-2 py-1 focus:outline-none"
                title="Pick calendar date"
              />
              <button
                type="button"
                onClick={() =>
                  setDateRangeFilter((prev) =>
                    shiftSaleDate(prev === 'all' ? currentIstDate : prev, 1)
                  )
                }
                className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition"
                title="Next day"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {latestSalesDate && dateRangeFilter !== latestSalesDate && (
              <button
                type="button"
                onClick={() => setDateRangeFilter(latestSalesDate)}
                className="px-3 py-1.5 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-teal-300 border border-teal-500/30 transition"
              >
                Jump to Latest ({formatChipDate(latestSalesDate)})
              </button>
            )}
          </div>
        </div>

        {/* Chips for dates that actually have sales */}
        {dailySalesSummary.daysList.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pt-2 border-t border-white/5 pb-1">
            <span className="text-[11px] font-semibold text-slate-400 shrink-0 mr-1">
              Dates with sales:
            </span>
            {dailySalesSummary.daysList.slice(0, 12).map((d) => {
              const isSelected = dateRangeFilter === d.saleDate;
              const isCurrentIst = d.saleDate === currentIstDate;
              return (
                <button
                  key={d.saleDate}
                  type="button"
                  onClick={() => setDateRangeFilter(isSelected ? 'all' : d.saleDate)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-bold whitespace-nowrap border transition flex items-center gap-1 ${
                    isSelected
                      ? 'bg-teal-600 text-white border-teal-400 shadow'
                      : 'bg-slate-900/90 text-slate-300 border-slate-800 hover:border-teal-500/40'
                  }`}
                >
                  <span>{formatChipDate(d.saleDate)}</span>
                  {isCurrentIst && (
                    <span className="text-[9px] text-emerald-300 font-semibold">(today)</span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* KPI Cards Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="glass-panel-glow p-5 rounded-2xl flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-teal-300 uppercase tracking-wider mb-1">
              {dateRangeFilter === 'all' ? 'All-Time Revenue' : formatDateOnly(dateRangeFilter)}
            </div>
            <div className="text-2xl font-extrabold text-white font-heading">
              ₹{kpis.totalRevenue.toLocaleString('en-IN')}
            </div>
            <div className="text-[11px] text-teal-200/70 mt-1">
              {dateRangeFilter === 'all'
                ? `From ${kpis.totalBillsCount} completed bills`
                : `${getWeekday(dateRangeFilter)} • ${kpis.totalBillsCount} bills`}
            </div>
          </div>
          <div className="p-3.5 bg-emerald-500/20 text-emerald-400 rounded-xl border border-emerald-500/30">
            <TrendingUp className="w-6 h-6" />
          </div>
        </div>

        <div className="glass-panel p-5 rounded-2xl flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">
              Units Sold
            </div>
            <div className="text-2xl font-extrabold text-white font-heading">
              {kpis.totalItemsSold.toLocaleString('en-IN')}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">Packaged items sold</div>
          </div>
          <div className="p-3.5 bg-teal-500/20 text-teal-400 rounded-xl border border-teal-500/30">
            <ShoppingBag className="w-6 h-6" />
          </div>
        </div>

        <div className="glass-panel p-5 rounded-2xl flex items-center justify-between">
          <div>
            <div className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-1">
              Bills Counter
            </div>
            <div className="text-2xl font-extrabold text-white font-heading">
              {kpis.totalBillsCount}
            </div>
            <div className="text-[11px] text-slate-400 mt-1">Active customer transactions</div>
          </div>
          <div className="p-3.5 bg-slate-800 text-slate-300 rounded-xl border border-slate-700">
            <Receipt className="w-6 h-6" />
          </div>
        </div>

        <div className="glass-panel p-5 rounded-2xl flex items-center justify-between border-amber-500/30">
          <div>
            <div className="text-xs font-bold text-amber-400 uppercase tracking-wider mb-1">
              Low / Zero Stock
            </div>
            <div className="text-2xl font-extrabold text-amber-300 font-heading">
              {kpis.lowStockCount + kpis.outOfStockCount}
            </div>
            <div className="text-[11px] text-amber-400/80 mt-1">
              {kpis.outOfStockCount} out of stock, {kpis.lowStockCount} critical (&le;5)
            </div>
          </div>
          <div className="p-3.5 bg-amber-500/20 text-amber-400 rounded-xl border border-amber-500/30">
            <AlertTriangle className="w-6 h-6" />
          </div>
        </div>
      </div>

      {/* SALES OF EACH DAY */}
      <div className="glass-panel p-5 sm:p-6 space-y-5 border-teal-500/40 relative overflow-hidden">
        <div className="absolute top-0 right-0 w-96 h-96 bg-teal-500/5 rounded-full blur-3xl pointer-events-none" />

        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-800 pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <div className="p-2 bg-teal-500/20 text-teal-400 rounded-xl border border-teal-500/30">
                <CalendarDays className="w-5 h-5" />
              </div>
              <h3 className="text-lg font-extrabold text-white tracking-tight flex items-center gap-2">
                Sales of Each Day
                <span className="text-xs font-bold text-teal-300 bg-teal-950/90 border border-teal-800/80 px-2.5 py-0.5 rounded-full">
                  {dailySalesSummary.totalDaysCount}{' '}
                  {dailySalesSummary.totalDaysCount === 1 ? 'Day' : 'Days'} Recorded
                </span>
              </h3>
            </div>
            <p className="text-xs text-slate-400">
              Calendar date + weekday revenue breakdown, order volume, payment mode split, and peak sales days.
            </p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            {dailySalesSummary.bestDay && (
              <div className="bg-slate-900/90 border border-amber-500/40 rounded-xl px-3 py-1.5 text-xs flex items-center gap-2 shadow-sm">
                <Flame className="w-4 h-4 text-amber-400" />
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block leading-none">
                    Best Sales Day
                  </span>
                  <span className="font-extrabold text-amber-300">
                    {formatChipDate(dailySalesSummary.bestDay.saleDate)}: ₹
                    {dailySalesSummary.bestDay.netRevenue.toLocaleString('en-IN')}
                  </span>
                </div>
              </div>
            )}

            {dailySalesSummary.totalDaysCount > 0 && (
              <div className="bg-slate-900/90 border border-slate-800 rounded-xl px-3 py-1.5 text-xs flex items-center gap-2 shadow-sm">
                <BarChart3 className="w-4 h-4 text-teal-400" />
                <div>
                  <span className="text-[10px] text-slate-400 uppercase font-semibold block leading-none">
                    Daily Average
                  </span>
                  <span className="font-extrabold text-white">
                    ₹{dailySalesSummary.avgDailyRevenue.toLocaleString('en-IN')}/day
                  </span>
                </div>
              </div>
            )}

            {stallBills.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  exportDailySummaryCSV(
                    stallBills,
                    stallFilter !== 'all' ? { ...stallInfo, stallName: stallFilter } : stallInfo
                  )
                }
                className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-teal-300 border border-teal-500/40 rounded-xl text-xs font-bold flex items-center gap-1.5 transition shadow"
                title="Export daily total bills, total items sold & total revenue (.CSV)"
              >
                <Download className="w-3.5 h-3.5 text-teal-400 shrink-0" />
                <span>Daily CSV</span>
              </button>
            )}
          </div>
        </div>

        {/* Controls Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900/60 p-2.5 rounded-xl border border-slate-800/80">
          <div className="flex items-center gap-2 flex-1 min-w-[220px] max-w-md">
            <div className="relative w-full">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search date or weekday (e.g. Monday, 07 Dec, 2026-12-07)..."
                value={dailySearch}
                onChange={(e) => setDailySearch(e.target.value)}
                className="w-full pl-9 pr-8 py-1.5 bg-slate-950 border border-slate-700/80 rounded-lg text-xs text-white placeholder-slate-500 focus:outline-none focus:border-teal-500"
              />
              {dailySearch && (
                <button
                  onClick={() => setDailySearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-0.5"
                  title="Clear search"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-lg px-2.5 py-1 text-xs text-slate-300">
              <ArrowUpDown className="w-3 h-3 text-teal-400" />
              <select
                value={dailySortBy}
                onChange={(e) => setDailySortBy(e.target.value)}
                className="bg-transparent text-white text-xs font-semibold focus:outline-none cursor-pointer"
              >
                <option value="date_desc" className="bg-slate-900">
                  Latest Date First
                </option>
                <option value="date_asc" className="bg-slate-900">
                  Oldest Date First
                </option>
                <option value="revenue_desc" className="bg-slate-900">
                  Highest Sales First
                </option>
                <option value="bills_desc" className="bg-slate-900">
                  Most Bills First
                </option>
              </select>
            </div>

            <div className="flex bg-slate-950 p-0.5 rounded-lg border border-slate-800 text-xs font-semibold">
              <button
                onClick={() => setDailyViewMode('cards')}
                className={`px-2.5 py-1 rounded-md transition ${
                  dailyViewMode === 'cards'
                    ? 'bg-teal-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Cards View
              </button>
              <button
                onClick={() => setDailyViewMode('table')}
                className={`px-2.5 py-1 rounded-md transition ${
                  dailyViewMode === 'table'
                    ? 'bg-teal-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Table View
              </button>
            </div>
          </div>
        </div>

        {/* Empty State or Views */}
        {filteredDailySales.length === 0 ? (
          <div className="text-center py-10 bg-slate-900/40 rounded-2xl border border-dashed border-slate-800 space-y-2">
            <Calendar className="w-8 h-8 text-slate-500 mx-auto" />
            <div className="text-sm font-bold text-slate-300">
              {dailySearch ? 'No matching sales days found' : 'No daily sales recorded yet'}
            </div>
            <p className="text-xs text-slate-500 max-w-sm mx-auto">
              {dailySearch
                ? `No sales records matched "${dailySearch}".`
                : 'Completed bills from the counter appear here grouped by calendar date and weekday.'}
            </p>
          </div>
        ) : dailyViewMode === 'cards' ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredDailySales.map((day) => {
              const isSelectedDay = dateRangeFilter === day.saleDate;
              const isCurrentIst = day.saleDate === currentIstDate;
              const relativeBarWidth =
                dailySalesSummary.maxDayRevenue > 0
                  ? Math.max(8, Math.round((day.netRevenue / dailySalesSummary.maxDayRevenue) * 100))
                  : 0;

              return (
                <div
                  key={day.saleDate}
                  className={`bg-slate-900/90 rounded-2xl p-4 border transition-all space-y-3.5 relative overflow-hidden flex flex-col justify-between ${
                    isSelectedDay
                      ? 'border-teal-400 ring-1 ring-teal-400/40 shadow-lg shadow-teal-950/60'
                      : 'border-slate-800 hover:border-slate-700 hover:bg-slate-900'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <div>
                        <div className="text-sm font-extrabold text-white flex items-center gap-1.5">
                          <span>{day.displayDate}</span>
                          {isCurrentIst && (
                            <span className="text-[10px] text-emerald-300 font-semibold">
                              (today)
                            </span>
                          )}
                        </div>
                        <span className="inline-block mt-1 bg-slate-800 text-teal-300 border border-slate-700 text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider">
                          {day.weekday}
                        </span>
                      </div>

                      <span className="text-[10px] font-bold text-slate-400 bg-slate-950 px-2 py-0.5 rounded-md border border-slate-800">
                        {day.revenueSharePct}% of total
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between pt-1">
                      <div>
                        <div className="text-[10px] text-slate-400 font-semibold uppercase tracking-wider">
                          Net Sales
                        </div>
                        <div className="text-2xl font-black text-emerald-400 font-heading">
                          ₹{day.netRevenue.toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-xs font-extrabold text-white">
                          {day.activeBillsCount} Bills
                        </div>
                        <div className="text-[11px] text-slate-400">{day.unitsSold} Units Sold</div>
                      </div>
                    </div>

                    <div className="mt-2.5 space-y-1">
                      <div className="w-full h-2 bg-slate-950 rounded-full overflow-hidden border border-slate-800">
                        <div
                          className="h-full bg-gradient-to-r from-teal-500 to-emerald-400 rounded-full transition-all duration-700"
                          style={{ width: `${relativeBarWidth}%` }}
                        />
                      </div>
                      <div className="flex justify-between text-[10px] text-slate-500">
                        <span>Avg ₹{day.avgTicketValue}/bill</span>
                        <span>{relativeBarWidth}% vs Peak Day</span>
                      </div>
                    </div>
                  </div>

                  <div className="space-y-2.5 pt-2 border-t border-slate-800/80">
                    <div className="grid grid-cols-3 gap-1.5 text-center">
                      <div className="bg-slate-950/80 p-1.5 rounded-lg border border-slate-800/60">
                        <span className="text-[10px] text-slate-400 block">Cash</span>
                        <span className="text-[11px] font-bold text-emerald-300">
                          ₹{day.cashTotal}
                        </span>
                      </div>
                      <div className="bg-slate-950/80 p-1.5 rounded-lg border border-slate-800/60">
                        <span className="text-[10px] text-slate-400 block">UPI</span>
                        <span className="text-[11px] font-bold text-teal-300">
                          ₹{day.upiTotal}
                        </span>
                      </div>
                      <div className="bg-slate-950/80 p-1.5 rounded-lg border border-slate-800/60">
                        <span className="text-[10px] text-slate-400 block">Card</span>
                        <span className="text-[11px] font-bold text-amber-300">
                          ₹{day.cardTotal}
                        </span>
                      </div>
                    </div>

                    {day.topItems && day.topItems.length > 0 && (
                      <div className="bg-slate-950/60 rounded-lg p-2 border border-slate-800/60 flex items-center justify-between text-xs">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <Award className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="text-[11px] text-slate-300 truncate">
                            {day.topItems[0].name}
                          </span>
                        </div>
                        <span className="text-[11px] font-extrabold text-teal-300 shrink-0 ml-1">
                          {day.topItems[0].qty} sold
                        </span>
                      </div>
                    )}

                    <div className="flex items-center gap-2 pt-1">
                      <button
                        onClick={() =>
                          setDateRangeFilter(isSelectedDay ? 'all' : day.saleDate)
                        }
                        className={`flex-1 py-1.5 px-2 rounded-lg text-xs font-bold transition flex items-center justify-center gap-1 ${
                          isSelectedDay
                            ? 'bg-teal-600 text-white'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                        }`}
                      >
                        <Filter className="w-3 h-3" />
                        <span>{isSelectedDay ? 'Viewing Day' : 'Filter Dashboard'}</span>
                      </button>

                      {onNavigateToHistoryWithDate && (
                        <button
                          onClick={() => onNavigateToHistoryWithDate(day.saleDate)}
                          className="py-1.5 px-2 bg-slate-950 hover:bg-slate-800 text-teal-400 border border-slate-800 rounded-lg text-xs font-bold transition flex items-center gap-1"
                          title="View all bills for this date in Sales History"
                        >
                          <Receipt className="w-3 h-3" />
                          <span>Bills</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-800 bg-slate-900/60">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-950 text-slate-300 font-bold uppercase border-b border-slate-800">
                <tr>
                  <th className="py-3 px-3.5">Date</th>
                  <th className="py-3 px-3">Day</th>
                  <th className="py-3 px-3 text-right">Day Sales (₹)</th>
                  <th className="py-3 px-3 text-center">Bills</th>
                  <th className="py-3 px-3 text-center">Units Sold</th>
                  <th className="py-3 px-3 text-right">Avg / Bill</th>
                  <th className="py-3 px-3 text-center">Cash</th>
                  <th className="py-3 px-3 text-center">UPI</th>
                  <th className="py-3 px-3 text-center">Card</th>
                  <th className="py-3 px-3">Top Product</th>
                  <th className="py-3 px-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredDailySales.map((day) => {
                  const isSelectedDay = dateRangeFilter === day.saleDate;
                  const isCurrentIst = day.saleDate === currentIstDate;

                  return (
                    <tr
                      key={day.saleDate}
                      className={`hover:bg-slate-800/50 transition ${
                        isSelectedDay ? 'bg-teal-950/30' : ''
                      }`}
                    >
                      <td className="py-3 px-3.5">
                        <div className="font-bold text-white flex items-center gap-1.5">
                          <span>{day.displayDate}</span>
                          {isCurrentIst && <span className="badge-blue text-[10px]">today</span>}
                        </div>
                        <div className="text-[10px] font-mono text-slate-500">{day.saleDate}</div>
                      </td>
                      <td className="py-3 px-3 font-semibold text-teal-300">{day.weekday}</td>
                      <td className="py-3 px-3 text-right font-extrabold text-sm text-emerald-400">
                        ₹{day.netRevenue.toLocaleString('en-IN')}
                        <span className="block text-[10px] text-slate-400 font-normal">
                          {day.revenueSharePct}% of total
                        </span>
                      </td>
                      <td className="py-3 px-3 text-center font-bold text-white">
                        {day.activeBillsCount}
                      </td>
                      <td className="py-3 px-3 text-center font-semibold text-slate-200">
                        {day.unitsSold}
                      </td>
                      <td className="py-3 px-3 text-right font-semibold text-slate-300">
                        ₹{day.avgTicketValue}
                      </td>
                      <td className="py-3 px-3 text-center font-bold text-emerald-400">
                        ₹{day.cashTotal}
                      </td>
                      <td className="py-3 px-3 text-center font-bold text-teal-400">
                        ₹{day.upiTotal}
                      </td>
                      <td className="py-3 px-3 text-center font-bold text-amber-400">
                        ₹{day.cardTotal}
                      </td>
                      <td className="py-3 px-3">
                        {day.topItems && day.topItems.length > 0 ? (
                          <div className="max-w-[180px] truncate">
                            <span className="font-semibold text-white">{day.topItems[0].name}</span>
                            <span className="text-teal-300 text-[11px] ml-1 font-bold">
                              ({day.topItems[0].qty} sold)
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-500">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 text-center">
                        <div className="flex items-center justify-center gap-1">
                          <button
                            onClick={() =>
                              setDateRangeFilter(isSelectedDay ? 'all' : day.saleDate)
                            }
                            className={`px-2 py-1 rounded text-[11px] font-bold transition ${
                              isSelectedDay
                                ? 'bg-teal-600 text-white'
                                : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                            }`}
                          >
                            {isSelectedDay ? 'Filtered' : 'Filter'}
                          </button>
                          {onNavigateToHistoryWithDate && (
                            <button
                              onClick={() => onNavigateToHistoryWithDate(day.saleDate)}
                              className="px-2 py-1 bg-slate-950 hover:bg-slate-800 text-teal-400 border border-slate-700 rounded text-[11px] font-bold transition"
                            >
                              Bills
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Middle Grid: Payment Breakdown & Top Selling Products */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-5 glass-panel p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Banknote className="w-5 h-5 text-teal-400" />
              Payment Collection Breakdown
            </h3>
            <span className="text-xs font-semibold text-slate-400">{selectedDateLabel}</span>
          </div>

          <div className="space-y-3">
            {[
              { label: 'Cash Collection', amount: paymentBreakdown.Cash, icon: Banknote },
              { label: 'UPI / QR Payments', amount: paymentBreakdown.UPI, icon: QrCode },
              { label: 'Card Payments', amount: paymentBreakdown.Card, icon: CreditCard }
            ].map((item) => {
              const Icon = item.icon;
              const pct =
                kpis.totalRevenue > 0 ? Math.round((item.amount / kpis.totalRevenue) * 100) : 0;

              return (
                <div
                  key={item.label}
                  className="bg-slate-900/90 border border-slate-800 rounded-xl p-3.5 space-y-2"
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2 text-slate-200 font-semibold">
                      <Icon className="w-4 h-4 text-teal-400" />
                      {item.label}
                    </div>
                    <div className="font-extrabold text-white">
                      ₹{item.amount.toLocaleString('en-IN')} ({pct}%)
                    </div>
                  </div>
                  <div className="w-full h-2 bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-teal-500 rounded-full transition-all duration-500"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 glass-panel p-5 space-y-4">
          <div className="flex justify-between items-center flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Award className="w-5 h-5 text-amber-400" />
              <h3 className="text-base font-bold text-white">Top 5 Selling Products</h3>
            </div>
            {onNavigateToItemSales && (
              <button
                onClick={onNavigateToItemSales}
                className="text-xs text-teal-400 hover:text-teal-300 font-bold flex items-center gap-1 hover:underline"
              >
                <span>View Full Item Tracker</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="space-y-2.5">
            {topSellers.map((item, idx) => (
              <div
                key={item.id}
                onClick={onNavigateToItemSales ? onNavigateToItemSales : undefined}
                className={`bg-slate-900/80 border border-slate-800 rounded-xl p-3 flex items-center justify-between gap-3 ${
                  onNavigateToItemSales
                    ? 'cursor-pointer hover:border-teal-500/60 hover:bg-slate-800/80 transition'
                    : ''
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center font-extrabold text-xs ${
                      idx === 0
                        ? 'bg-amber-500 text-slate-950 shadow-md shadow-amber-900/50'
                        : idx === 1
                        ? 'bg-slate-300 text-slate-950'
                        : idx === 2
                        ? 'bg-amber-700 text-white'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    #{idx + 1}
                  </div>
                  <div>
                    <div className="font-bold text-white text-xs leading-tight">{item.name}</div>
                    <div className="text-[11px] text-slate-400">
                      {item.brand} • {item.weight}
                    </div>
                  </div>
                </div>

                <div className="text-right">
                  <div className="text-xs font-extrabold text-emerald-400">
                    {item.qtySold} sold
                  </div>
                  <div className="text-[11px] text-slate-400">
                    ₹{item.amountSold.toLocaleString('en-IN')} total
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* BOTTOM SECTION: Live Stock Inventory Table */}
      <div className="glass-panel p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="text-base font-bold text-white">Live Stock &amp; Inventory Status</h3>
            <p className="text-xs text-slate-400">Always updated live after every counter sale</p>
          </div>

          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex bg-slate-900 p-1 rounded-xl border border-slate-700 text-xs font-semibold">
              {[
                { id: 'all', label: 'All Items' },
                { id: 'low', label: 'Low Stock (<=5)' },
                { id: 'out', label: 'Out of Stock' }
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => setStockFilter(f.id)}
                  className={`px-3 py-1 rounded-lg transition ${
                    stockFilter === f.id ? 'bg-teal-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
              <input
                type="text"
                placeholder="Search live stock..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9 pr-3 py-1.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:border-teal-500"
              />
            </div>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs border-collapse">
            <thead className="bg-slate-900 text-slate-300 font-bold uppercase border-b border-slate-700">
              <tr>
                <th className="py-3 px-3">#</th>
                <th className="py-3 px-3">Product Name &amp; Weight</th>
                <th className="py-3 px-3">Brand</th>
                <th className="py-3 px-3 text-center">MRP (₹)</th>
                <th className="py-3 px-3 text-center">Opening Qty</th>
                <th className="py-3 px-3 text-center">Total Sold Qty</th>
                <th className="py-3 px-3 text-center">Available Stock</th>
                <th className="py-3 px-3 text-right">Net Revenue (₹)</th>
                <th className="py-3 px-3 text-center">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800">
              {filteredProducts.map((p) => {
                const sales = productSalesMap[p.id] || { qtySold: 0, amountSold: 0 };
                const legacyPrior = dateRangeFilter === 'all' ? p.alreadySoldYesterday || 0 : 0;
                const totalQtySold = sales.qtySold + legacyPrior;
                const totalRev = Number((sales.amountSold + legacyPrior * p.mrp).toFixed(2));

                return (
                  <tr key={p.id} className="hover:bg-slate-800/40">
                    <td className="py-2.5 px-3 font-mono text-slate-400">{p.srNo}</td>
                    <td className="py-2.5 px-3">
                      <div className="font-bold text-white">{p.name}</div>
                      <div className="text-[11px] text-slate-400">{p.weight}</div>
                    </td>
                    <td className="py-2.5 px-3 text-teal-400 font-semibold">{p.brand}</td>
                    <td className="py-2.5 px-3 text-center font-bold text-emerald-400">₹{p.mrp}</td>
                    <td className="py-2.5 px-3 text-center text-slate-300">{p.openingQty}</td>
                    <td className="py-2.5 px-3 text-center font-bold text-white">{totalQtySold}</td>
                    <td className="py-2.5 px-3 text-center font-extrabold text-sm">
                      <span
                        className={
                          p.currentStock <= 0
                            ? 'text-rose-400'
                            : p.currentStock <= 5
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                        }
                      >
                        {p.currentStock}
                      </span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-bold text-emerald-400">
                      ₹{totalRev.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 px-3 text-center">
                      {p.currentStock <= 0 ? (
                        <span className="badge-red">Out of Stock</span>
                      ) : p.currentStock <= 5 ? (
                        <span className="badge-amber">Low Stock</span>
                      ) : (
                        <span className="badge-green">In Stock</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
