import React, { useState, useMemo, useEffect } from 'react';
import {
  History,
  Search,
  Printer,
  Download,
  Eye,
  X,
  AlertOctagon,
  CheckCircle2,
  Ban,
  MessageSquare,
  Share2,
  Edit3,
  ChevronDown,
  ChevronUp,
  Package,
  Sparkles,
  ArrowUpDown,
  Layers,
  FileSpreadsheet,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  FileText,
  Store
} from 'lucide-react';
import {
  generateBillPDF,
  shareBillPDFToCustomer,
  exportSalesHistoryPDF
} from '../utils/pdfGenerator';
import { sendWhatsAppBill } from '../utils/whatsapp';
import { exportBillsCSV, exportDailySummaryCSV, downloadJSONFile } from '../utils/exportUtils';
import { getBillEvents } from '../db/billsRepo';
import {
  buildDayWiseLedger,
  computeCumulativeBillStats,
  getAvailableStallNames,
  filterBillsByStall
} from '../db/reportsRepo';
import {
  toSaleDate,
  getWeekday,
  formatDateOnly,
  formatTimeOnly,
  formatBillTimestamp,
  WEEKDAYS
} from '../utils/dateUtils';
import PrintReceiptModal from './PrintReceiptModal';
import EditBillModal from './EditBillModal';

const PAGE_SIZE = 50;

const isLineItemMatch = (item, q, selectedProdName) => {
  if (!item) return false;
  if (selectedProdName) {
    const normalizedSel = selectedProdName.trim().toUpperCase();
    const itemName = (item.name || '').trim().toUpperCase();
    const itemKey = `${itemName}__${(item.weight || '').trim().toUpperCase()}`;
    if (
      itemName === normalizedSel ||
      itemKey === normalizedSel ||
      (item.productId && item.productId === selectedProdName)
    ) {
      return true;
    }
  }
  if (q) {
    const name = (item.name || '').toLowerCase();
    const brand = (item.brand || '').toLowerCase();
    const weight = (item.weight || '').toLowerCase();
    const prodId = (item.productId || '').toString().toLowerCase();
    return name.includes(q) || brand.includes(q) || weight.includes(q) || prodId.includes(q);
  }
  return false;
};

export default function BillHistoryScreen({
  bills = [],
  products = [],
  onVoidBill,
  onUpdateBill,
  stallInfo,
  savedStalls = [],
  initialSearchQuery = '',
  initialItemFilter = '',
  initialDateFilter = '',
  onClearInitialSearch
}) {
  // Sub-mode: 'bills' (Full Paged Bill List) | 'ledger' (Day-Wise Ledger)
  const [historyMode, setHistoryMode] = useState('bills');

  const [searchQuery, setSearchQuery] = useState(initialSearchQuery || '');
  const [searchScope, setSearchScope] = useState('all'); // 'all', 'items', 'billNo', 'customer'
  const [selectedProductFilter, setSelectedProductFilter] = useState(initialItemFilter || '');
  const [dateFrom, setDateFrom] = useState(initialDateFilter || '');
  const [dateTo, setDateTo] = useState(initialDateFilter || '');
  const [weekdayFilter, setWeekdayFilter] = useState('all');
  const [stallFilter, setStallFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all'); // 'all', 'Cash', 'UPI', 'Card'
  const [statusFilter, setStatusFilter] = useState('all'); // 'all', 'active', 'edited', 'void'
  const [sortBy, setSortBy] = useState('date_desc');
  const [page, setPage] = useState(1);

  const [selectedBill, setSelectedBill] = useState(null);
  const [selectedBillEvents, setSelectedBillEvents] = useState([]);
  const [showPrintModal, setShowPrintModal] = useState(null);
  const [voidConfirmBill, setVoidConfirmBill] = useState(null);
  const [voidReason, setVoidReason] = useState('');
  const [editingBill, setEditingBill] = useState(null);
  const [editSuccessMsg, setEditSuccessMsg] = useState('');

  const [expandedBillNos, setExpandedBillNos] = useState(new Set());
  const [expandedLedgerDates, setExpandedLedgerDates] = useState(new Set());

  // Load audit events whenever a bill detail modal is opened
  useEffect(() => {
    let active = true;
    if (!selectedBill?.id) return undefined;
    getBillEvents(selectedBill.id)
      .then((ev) => {
        if (active) setSelectedBillEvents(ev);
      })
      .catch(() => {
        if (active) setSelectedBillEvents([]);
      });
    return () => {
      active = false;
    };
  }, [selectedBill?.id]);

  // Unique catalog & bill items for dropdown picker
  const uniqueItemsList = useMemo(() => {
    const map = new Map();
    (products || []).forEach((p) => {
      const key = `${(p.name || '').trim().toUpperCase()}__${(p.weight || '')
        .trim()
        .toUpperCase()}`;
      map.set(key, {
        id: p.id,
        srNo: p.srNo,
        name: p.name,
        brand: p.brand || 'Other',
        weight: p.weight || '',
        mrp: p.mrp
      });
    });
    (bills || []).forEach((b) => {
      (b.items || []).forEach((item) => {
        const key = `${(item.name || '').trim().toUpperCase()}__${(item.weight || '')
          .trim()
          .toUpperCase()}`;
        if (!map.has(key)) {
          map.set(key, {
            id: item.productId || key,
            srNo: map.size + 1,
            name: item.name,
            brand: item.brand || 'Other',
            weight: item.weight || '',
            mrp: item.rate
          });
        }
      });
    });
    return Array.from(map.values()).sort((a, b) => (a.name || '').localeCompare(b.name || ''));
  }, [products, bills]);

  // Distinct stall names across bills, active stall, and saved stalls
  const availableStalls = useMemo(
    () => getAvailableStallNames(bills, stallInfo, savedStalls),
    [bills, stallInfo, savedStalls]
  );

  const getMatchingItemsInBill = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return (bill) => {
      if (!bill.items || !Array.isArray(bill.items)) return [];
      if (!q && !selectedProductFilter) return [];
      return bill.items.filter((item) => isLineItemMatch(item, q, selectedProductFilter));
    };
  }, [searchQuery, selectedProductFilter]);

  // Filter bills list across all dimensions
  const filteredBills = useMemo(() => {
    const stallScoped = filterBillsByStall(
      bills,
      stallFilter,
      stallInfo?.stallName || 'KRL Consolidates'
    );
    return stallScoped.filter((b) => {
      if (statusFilter === 'active' && b.status === 'void') return false;
      if (statusFilter === 'void' && b.status !== 'void') return false;
      if (statusFilter === 'edited' && !b.isEdited) return false;

      if (paymentFilter !== 'all' && (b.paymentMode || 'Cash') !== paymentFilter) return false;

      const createdAt = b.createdAt || b.dateTime;
      const saleDate = b.saleDate || toSaleDate(createdAt);
      const weekday = b.weekday || getWeekday(saleDate);

      if (dateFrom && saleDate < dateFrom) return false;
      if (dateTo && saleDate > dateTo) return false;
      if (weekdayFilter !== 'all' && weekday !== weekdayFilter) return false;

      if (selectedProductFilter) {
        const hasItem =
          b.items && b.items.some((item) => isLineItemMatch(item, '', selectedProductFilter));
        if (!hasItem) return false;
      }

      const q = searchQuery.toLowerCase().trim();
      if (!q) return true;

      const billNoMatch = (b.billNo || '').toLowerCase().includes(q);
      const custMatch =
        (b.customerName || '').toLowerCase().includes(q) || (b.customerPhone || '').includes(q);
      const modeMatch = (b.paymentMode || '').toLowerCase().includes(q);
      const dateMatch =
        saleDate.includes(q) ||
        formatDateOnly(saleDate).toLowerCase().includes(q) ||
        weekday.toLowerCase().includes(q);

      const itemMatch =
        b.items &&
        b.items.some((item) => {
          const name = (item.name || '').toLowerCase();
          const brand = (item.brand || '').toLowerCase();
          const weight = (item.weight || '').toLowerCase();
          const prodId = (item.productId || '').toString().toLowerCase();
          return (
            name.includes(q) || brand.includes(q) || weight.includes(q) || prodId.includes(q)
          );
        });

      if (searchScope === 'items') return itemMatch;
      if (searchScope === 'billNo') return billNoMatch;
      if (searchScope === 'customer') return custMatch;

      return billNoMatch || custMatch || modeMatch || dateMatch || itemMatch;
    });
  }, [
    bills,
    searchQuery,
    searchScope,
    selectedProductFilter,
    statusFilter,
    paymentFilter,
    stallFilter,
    stallInfo,
    dateFrom,
    dateTo,
    weekdayFilter
  ]);

  // Sort bills
  const sortedBills = useMemo(() => {
    const list = [...filteredBills];
    list.sort((a, b) => {
      const timeA = new Date(a.createdAt || a.dateTime).getTime();
      const timeB = new Date(b.createdAt || b.dateTime).getTime();
      if (sortBy === 'date_desc') return timeB - timeA;
      if (sortBy === 'date_asc') return timeA - timeB;
      if (sortBy === 'total_desc') return (b.grandTotal || 0) - (a.grandTotal || 0);
      if (sortBy === 'total_asc') return (a.grandTotal || 0) - (b.grandTotal || 0);
      if (sortBy === 'items_desc') {
        const countA = (a.items || []).reduce((acc, curr) => acc + curr.qty, 0);
        const countB = (b.items || []).reduce((acc, curr) => acc + curr.qty, 0);
        return countB - countA;
      }
      return timeB - timeA;
    });
    return list;
  }, [filteredBills, sortBy]);

  // Pagination (50 bills per page)
  const totalPages = Math.max(1, Math.ceil(sortedBills.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedBills = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return sortedBills.slice(start, start + PAGE_SIZE);
  }, [sortedBills, safePage]);

  // Cumulative totals across filtered range
  const cumulativeStats = useMemo(
    () => computeCumulativeBillStats(sortedBills),
    [sortedBills]
  );

  // Day-wise ledger built from filtered bills
  const dayWiseLedger = useMemo(() => buildDayWiseLedger(sortedBills), [sortedBills]);

  // Item search intelligence summary
  const itemMatchSummary = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q && !selectedProductFilter) return null;

    let totalMatchedBills = 0;
    let totalMatchedUnits = 0;
    let totalMatchedRevenue = 0;
    const uniqueItemNames = new Set();

    sortedBills.forEach((b) => {
      if (b.status === 'void') return;
      const matchedItems = getMatchingItemsInBill(b);
      if (matchedItems.length > 0) {
        totalMatchedBills += 1;
        matchedItems.forEach((i) => {
          const qty = parseInt(i.qty, 10) || 0;
          const rate = parseFloat(i.rate) || 0;
          const net = Number(i.netAmount ?? i.amount ?? qty * rate);
          totalMatchedUnits += qty;
          totalMatchedRevenue += net;
          uniqueItemNames.add(`${i.name} (${i.weight || '-'})`);
        });
      }
    });

    if (totalMatchedBills === 0 && !selectedProductFilter && searchScope !== 'items') {
      return null;
    }

    return {
      billsCount: totalMatchedBills,
      unitsCount: totalMatchedUnits,
      revenue: Number(totalMatchedRevenue.toFixed(2)),
      itemNames: Array.from(uniqueItemNames)
    };
  }, [sortedBills, searchQuery, selectedProductFilter, searchScope, getMatchingItemsInBill]);

  const toggleRowExpansion = (billNo) => {
    setExpandedBillNos((prev) => {
      const next = new Set(prev);
      if (next.has(billNo)) next.delete(billNo);
      else next.add(billNo);
      return next;
    });
  };

  const toggleLedgerDateExpansion = (saleDate) => {
    setExpandedLedgerDates((prev) => {
      const next = new Set(prev);
      if (next.has(saleDate)) next.delete(saleDate);
      else next.add(saleDate);
      return next;
    });
  };

  const handleToggleExpandAll = () => {
    if (expandedBillNos.size === pagedBills.length && pagedBills.length > 0) {
      setExpandedBillNos(new Set());
    } else {
      setExpandedBillNos(new Set(pagedBills.map((b) => b.billNo)));
    }
  };

  const handleClearFilters = () => {
    setSearchQuery('');
    setSelectedProductFilter('');
    setSearchScope('all');
    setDateFrom('');
    setDateTo('');
    setWeekdayFilter('all');
    setStallFilter('all');
    setPaymentFilter('all');
    setStatusFilter('all');
    setPage(1);
    if (onClearInitialSearch) {
      onClearInitialSearch();
    }
  };

  const handleQuickFilterByItem = (itemName) => {
    setSelectedProductFilter(itemName);
    setSearchQuery('');
    setSearchScope('items');
    setHistoryMode('bills');
    setPage(1);
  };

  const handleConfirmVoid = async () => {
    if (!voidConfirmBill) return;
    await onVoidBill(voidConfirmBill.billNo, voidReason.trim() || 'Voided at counter');
    setVoidConfirmBill(null);
    setVoidReason('');
    if (selectedBill && selectedBill.billNo === voidConfirmBill.billNo) {
      setSelectedBill(null);
    }
  };

  const handleSaveEditedBill = async (updatedBill) => {
    const saved = await onUpdateBill(updatedBill);
    setEditingBill(null);
    if (selectedBill && selectedBill.billNo === updatedBill.billNo) {
      setSelectedBill(saved || updatedBill);
    }
    setEditSuccessMsg(
      `Bill #${updatedBill.billNo} updated and inventory stock reconciled atomically!`
    );
    setTimeout(() => setEditSuccessMsg(''), 4000);
  };

  const rangeDescription =
    dateFrom || dateTo
      ? `${dateFrom || 'Start'} to ${dateTo || 'Latest'}`
      : 'All Dates';

  const isAnyFilterActive =
    searchQuery ||
    selectedProductFilter ||
    dateFrom ||
    dateTo ||
    weekdayFilter !== 'all' ||
    stallFilter !== 'all' ||
    paymentFilter !== 'all' ||
    statusFilter !== 'all' ||
    searchScope !== 'all';

  return (
    <div className="space-y-6">
      {/* Header & Mode Switch + Exports */}
      <div className="glass-panel p-5 flex flex-wrap items-center justify-between gap-4 border-teal-500/30">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-teal-500/20 text-teal-400 border border-teal-500/30">
            <History className="w-6 h-6" />
          </div>
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2 flex-wrap">
              Complete Sales History
              <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-slate-800 text-teal-300 border border-slate-700">
                {sortedBills.length} {sortedBills.length === 1 ? 'Bill' : 'Bills'}
              </span>
            </h2>
            <p className="text-xs text-slate-400">
              Every sale since launch with day-wise ledger, full bill paging, immutable edit/void audit trail, and range exports.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {/* Sub-view switcher: All Bills vs Day-Wise Ledger */}
          <div className="flex bg-slate-950 p-1 rounded-xl border border-slate-700 text-xs font-bold">
            <button
              onClick={() => setHistoryMode('bills')}
              className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 ${
                historyMode === 'bills'
                  ? 'bg-teal-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>All Bills</span>
            </button>
            <button
              onClick={() => setHistoryMode('ledger')}
              className={`px-3 py-1.5 rounded-lg transition flex items-center gap-1.5 ${
                historyMode === 'ledger'
                  ? 'bg-teal-600 text-white shadow'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              <span>Day-Wise Ledger ({dayWiseLedger.length})</span>
            </button>
          </div>

          {historyMode === 'bills' && (
            <button
              onClick={handleToggleExpandAll}
              className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-slate-300 rounded-xl text-xs font-bold border border-slate-700 flex items-center gap-1.5 transition shadow"
            >
              <Layers className="w-3.5 h-3.5 text-teal-400" />
              <span>
                {expandedBillNos.size === pagedBills.length && pagedBills.length > 0
                  ? 'Collapse Page'
                  : 'Expand Page'}
              </span>
            </button>
          )}

          {/* Range Exports: Bills CSV, Daily Summary CSV, JSON, PDF */}
          <button
            onClick={() =>
              exportBillsCSV(
                sortedBills,
                null,
                stallFilter !== 'all' ? { ...stallInfo, stallName: stallFilter } : stallInfo
              )
            }
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold border border-slate-700 flex items-center gap-1.5 transition"
            title="Export filtered bills one row per bill (.CSV)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span>Bills CSV</span>
          </button>
          <button
            onClick={() =>
              exportDailySummaryCSV(
                sortedBills,
                stallFilter !== 'all' ? { ...stallInfo, stallName: stallFilter } : stallInfo
              )
            }
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-teal-300 rounded-xl text-xs font-bold border border-teal-500/40 flex items-center gap-1.5 transition"
            title="Export daily summary: Total Bills, Total Items & Total Revenue per day (.CSV)"
          >
            <CalendarDays className="w-3.5 h-3.5 text-teal-400 shrink-0" />
            <span>Daily Summary CSV</span>
          </button>
          <button
            onClick={() =>
              downloadJSONFile(
                `KRLConsolidates_FilteredBills_${toSaleDate(new Date())}.json`,
                { range: rangeDescription, stall: stallFilter, count: sortedBills.length, bills: sortedBills }
              )
            }
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold border border-slate-700 flex items-center gap-1.5 transition"
            title="Export filtered sales to JSON"
          >
            <Download className="w-3.5 h-3.5 text-amber-400" />
            <span>JSON</span>
          </button>
          <button
            onClick={() =>
              exportSalesHistoryPDF(
                sortedBills,
                stallFilter !== 'all' ? { ...stallInfo, stallName: stallFilter } : stallInfo,
                rangeDescription
              )
            }
            className="px-3 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-xl text-xs font-bold border border-slate-700 flex items-center gap-1.5 transition"
            title="Export filtered sales to PDF"
          >
            <FileText className="w-3.5 h-3.5 text-teal-400" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Edit Success Toast */}
      {editSuccessMsg && (
        <div className="bg-emerald-950/90 border border-emerald-500/50 rounded-xl p-4 text-emerald-300 text-xs sm:text-sm flex items-center gap-2.5 shadow-lg animate-fadeIn">
          <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
          <span className="font-semibold">{editSuccessMsg}</span>
        </div>
      )}

      {/* Comprehensive Search & Multi-Facet Filter Toolbar */}
      <div className="glass-panel p-4 space-y-3.5">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 items-center">
          <div className="lg:col-span-6 relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-teal-400 pointer-events-none" />
            <input
              type="text"
              placeholder={
                searchScope === 'items'
                  ? "Search item name inside bills (e.g. 'Puttupodi', 'Chips')..."
                  : searchScope === 'billNo'
                  ? 'Search by Bill No (e.g. BILL-1001)...'
                  : searchScope === 'customer'
                  ? 'Search by Customer Name or Phone...'
                  : 'Search anything: Item, Bill #, Customer, Phone, Date, Weekday...'
              }
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setPage(1);
              }}
              className="w-full pl-10 pr-9 py-2.5 bg-slate-900 border border-slate-700 rounded-xl text-xs sm:text-sm text-white placeholder-slate-400 focus:outline-none focus:border-teal-500 shadow-inner"
            />
            {searchQuery && (
              <button
                onClick={() => {
                  setSearchQuery('');
                  setPage(1);
                }}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white p-1"
                title="Clear search"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="lg:col-span-3 flex items-center bg-slate-900 p-1 rounded-xl border border-slate-700 text-xs">
            {[
              { id: 'all', label: 'All' },
              { id: 'items', label: 'Items', icon: Package },
              { id: 'billNo', label: 'Bill No' },
              { id: 'customer', label: 'Cust' }
            ].map((tab) => (
              <button
                key={tab.id}
                onClick={() => {
                  setSearchScope(tab.id);
                  setPage(1);
                }}
                className={`flex-1 py-1.5 px-1.5 rounded-lg font-bold transition text-center flex items-center justify-center gap-1 ${
                  searchScope === tab.id
                    ? 'bg-teal-600 text-white shadow'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tab.icon && <tab.icon className="w-3 h-3" />}
                <span className="truncate">{tab.label}</span>
              </button>
            ))}
          </div>

          <div className="lg:col-span-3 relative">
            <Package className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-amber-400 pointer-events-none" />
            <select
              value={selectedProductFilter}
              onChange={(e) => {
                setSelectedProductFilter(e.target.value);
                setPage(1);
              }}
              className="w-full pl-9 pr-8 py-2.5 bg-slate-900 border border-slate-700 rounded-xl text-xs text-slate-200 font-semibold focus:outline-none focus:border-teal-500 appearance-none cursor-pointer"
            >
              <option value="">Pick item to find bills...</option>
              {uniqueItemsList.map((item) => (
                <option key={`${item.name}-${item.weight}`} value={item.name}>
                  {item.name} ({item.weight}) - ₹{item.mrp}
                </option>
              ))}
            </select>
            <div className="absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none text-slate-400">
              <ChevronDown className="w-4 h-4" />
            </div>
          </div>
        </div>

        {/* Date Range, Weekday, Payment Mode, Status & Sort */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-800/80 text-xs">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1">
              <span className="text-slate-400 font-semibold">From:</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setPage(1);
                }}
                className="bg-transparent text-white font-semibold focus:outline-none"
              />
            </div>

            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1">
              <span className="text-slate-400 font-semibold">To:</span>
              <input
                type="date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setPage(1);
                }}
                className="bg-transparent text-white font-semibold focus:outline-none"
              />
            </div>

            <select
              value={weekdayFilter}
              onChange={(e) => {
                setWeekdayFilter(e.target.value);
                setPage(1);
              }}
              className="bg-slate-900 border border-slate-700 text-slate-200 rounded-xl px-2.5 py-1.5 font-semibold focus:outline-none focus:border-teal-500"
            >
              <option value="all">All Weekdays</option>
              {WEEKDAYS.map((wd) => (
                <option key={wd} value={wd}>
                  {wd}
                </option>
              ))}
            </select>

            <select
              value={paymentFilter}
              onChange={(e) => {
                setPaymentFilter(e.target.value);
                setPage(1);
              }}
              className="bg-slate-900 border border-slate-700 text-slate-200 rounded-xl px-2.5 py-1.5 font-semibold focus:outline-none focus:border-teal-500"
            >
              <option value="all">All Payment Modes</option>
              <option value="Cash">Cash</option>
              <option value="UPI">UPI</option>
              <option value="Card">Card</option>
            </select>

            <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-2.5 py-1.5">
              <Store className="w-3.5 h-3.5 text-teal-400 shrink-0" />
              <select
                aria-label="Filter bills by stall"
                value={stallFilter}
                onChange={(e) => {
                  setStallFilter(e.target.value);
                  setPage(1);
                }}
                className="bg-transparent text-teal-300 font-semibold focus:outline-none cursor-pointer max-w-[180px]"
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

            <div className="flex items-center gap-1 bg-slate-900/90 p-1 rounded-xl border border-slate-800">
              {[
                { id: 'all', label: 'All' },
                { id: 'active', label: 'Active' },
                { id: 'edited', label: 'Edited' },
                { id: 'void', label: 'Voided' }
              ].map((f) => (
                <button
                  key={f.id}
                  onClick={() => {
                    setStatusFilter(f.id);
                    setPage(1);
                  }}
                  className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                    statusFilter === f.id
                      ? 'bg-slate-700 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>

            {isAnyFilterActive && (
              <button
                onClick={handleClearFilters}
                className="px-2.5 py-1 text-rose-400 hover:text-rose-300 hover:bg-rose-950/40 rounded-lg border border-rose-900/60 font-semibold flex items-center gap-1 transition"
              >
                <X className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value)}
              className="bg-slate-900 border border-slate-700 text-slate-200 text-xs rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-teal-500 font-semibold"
            >
              <option value="date_desc">Newest Bills First</option>
              <option value="date_asc">Oldest Bills First</option>
              <option value="total_desc">Highest Grand Total</option>
              <option value="total_asc">Lowest Grand Total</option>
              <option value="items_desc">Most Items in Bill</option>
            </select>
          </div>
        </div>
      </div>

      {/* Cumulative Range Totals Banner */}
      <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
        <div className="glass-panel p-3.5 border-emerald-500/30">
          <div className="text-[10px] font-bold text-slate-400 uppercase">Net Revenue</div>
          <div className="text-lg font-black text-emerald-400 font-heading">
            ₹{cumulativeStats.netRevenue.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] text-slate-500">
            Gross ₹{cumulativeStats.grossRevenue.toLocaleString('en-IN')}
          </div>
        </div>

        <div className="glass-panel p-3.5">
          <div className="text-[10px] font-bold text-slate-400 uppercase">Discounts</div>
          <div className="text-lg font-black text-amber-300 font-heading">
            ₹{cumulativeStats.discountTotal.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] text-slate-500">Range total</div>
        </div>

        <div className="glass-panel p-3.5">
          <div className="text-[10px] font-bold text-slate-400 uppercase">Active Bills</div>
          <div className="text-lg font-black text-white font-heading">
            {cumulativeStats.activeCount}
          </div>
          <div className="text-[10px] text-rose-400">
            {cumulativeStats.voidedCount} voided • {cumulativeStats.editedCount} edited
          </div>
        </div>

        <div className="glass-panel p-3.5">
          <div className="text-[10px] font-bold text-slate-400 uppercase">Units Sold</div>
          <div className="text-lg font-black text-teal-300 font-heading">
            {cumulativeStats.totalUnits.toLocaleString('en-IN')}
          </div>
          <div className="text-[10px] text-slate-500">Non-void items</div>
        </div>

        <div className="glass-panel p-3.5 col-span-2">
          <div className="text-[10px] font-bold text-slate-400 uppercase mb-1">
            Payment Split (Range)
          </div>
          <div className="flex items-center justify-between text-xs font-bold">
            <span className="text-emerald-400">
              Cash: ₹{cumulativeStats.paymentSplit.Cash.toLocaleString('en-IN')}
            </span>
            <span className="text-teal-400">
              UPI: ₹{cumulativeStats.paymentSplit.UPI.toLocaleString('en-IN')}
            </span>
            <span className="text-amber-400">
              Card: ₹{cumulativeStats.paymentSplit.Card.toLocaleString('en-IN')}
            </span>
          </div>
        </div>
      </div>

      {/* Item Search Intelligence Summary Banner */}
      {itemMatchSummary && (
        <div className="bg-gradient-to-r from-teal-950/90 via-slate-900 to-teal-950/90 border border-teal-500/50 rounded-2xl p-4 shadow-xl animate-fadeIn">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-teal-500/20 text-teal-400 border border-teal-500/40 flex items-center justify-center font-bold shrink-0">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-xs font-bold text-teal-300">Item Search Result:</span>
                  <span className="px-2.5 py-0.5 rounded-lg bg-teal-900/80 text-white font-mono font-bold text-xs border border-teal-600">
                    "{selectedProductFilter || searchQuery}"
                  </span>
                </div>
                <div className="text-xs text-slate-300 mt-1">
                  Found in <strong className="text-teal-300">{itemMatchSummary.billsCount}</strong>{' '}
                  active bills • Sold{' '}
                  <strong className="text-white">{itemMatchSummary.unitsCount} units</strong> • Net
                  sales{' '}
                  <strong className="text-emerald-400">
                    ₹{itemMatchSummary.revenue.toLocaleString('en-IN')}
                  </strong>
                </div>
              </div>
            </div>

            <button
              onClick={() => {
                setSelectedProductFilter('');
                setSearchQuery('');
              }}
              className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-xl text-xs font-semibold border border-slate-700 flex items-center gap-1 transition"
            >
              <X className="w-3.5 h-3.5" />
              <span>Show All Bills</span>
            </button>
          </div>
        </div>
      )}

      {/* VIEW 1: DAY-WISE LEDGER */}
      {historyMode === 'ledger' && (
        <div className="glass-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-900 text-slate-300 font-bold uppercase border-b border-slate-700">
                <tr>
                  <th className="py-3.5 px-3 w-10 text-center">Bills</th>
                  <th className="py-3.5 px-3">Date</th>
                  <th className="py-3.5 px-3">Day</th>
                  <th className="py-3.5 px-3 text-center">Active</th>
                  <th className="py-3.5 px-3 text-center">Voided</th>
                  <th className="py-3.5 px-3 text-center">Units</th>
                  <th className="py-3.5 px-3 text-right">Gross (₹)</th>
                  <th className="py-3.5 px-3 text-right">Discount (₹)</th>
                  <th className="py-3.5 px-3 text-right">Net Revenue (₹)</th>
                  <th className="py-3.5 px-3">Cash / UPI / Card</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {dayWiseLedger.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">
                      No sales recorded in the selected filters.
                    </td>
                  </tr>
                ) : (
                  dayWiseLedger.map((day) => {
                    const isExpanded = expandedLedgerDates.has(day.saleDate);
                    return (
                      <React.Fragment key={day.saleDate}>
                        <tr
                          onClick={() => toggleLedgerDateExpansion(day.saleDate)}
                          className="hover:bg-slate-800/50 transition cursor-pointer"
                        >
                          <td className="py-3 px-3 text-center">
                            <button
                              type="button"
                              className={`p-1 rounded-lg ${
                                isExpanded
                                  ? 'bg-teal-600 text-white'
                                  : 'bg-slate-800 text-slate-400'
                              }`}
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </td>
                          <td className="py-3 px-3">
                            <div className="font-bold text-white">{day.displayDate}</div>
                            <div className="text-[10px] font-mono text-slate-500">
                              {day.saleDate}
                            </div>
                          </td>
                          <td className="py-3 px-3 font-semibold text-teal-300">{day.weekday}</td>
                          <td className="py-3 px-3 text-center font-bold text-white">
                            {day.activeBillsCount}
                          </td>
                          <td className="py-3 px-3 text-center text-rose-400 font-semibold">
                            {day.voidedBillsCount}
                          </td>
                          <td className="py-3 px-3 text-center text-slate-200 font-semibold">
                            {day.unitsSold}
                          </td>
                          <td className="py-3 px-3 text-right text-slate-300">
                            ₹{day.grossRevenue.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3 text-right text-amber-300">
                            ₹{day.discountTotal.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3 text-right font-extrabold text-emerald-400">
                            ₹{day.netRevenue.toLocaleString('en-IN')}
                          </td>
                          <td className="py-3 px-3 text-[11px] font-mono">
                            <span className="text-emerald-400">₹{day.cashTotal}</span>
                            <span className="text-slate-600 mx-1">/</span>
                            <span className="text-teal-400">₹{day.upiTotal}</span>
                            <span className="text-slate-600 mx-1">/</span>
                            <span className="text-amber-400">₹{day.cardTotal}</span>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-slate-950/80">
                            <td colSpan={10} className="p-4">
                              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3 space-y-2">
                                <div className="text-xs font-bold text-teal-300">
                                  Bills on {day.displayDate} ({day.weekday}) — {day.bills.length}{' '}
                                  total
                                </div>
                                <div className="divide-y divide-slate-800/70">
                                  {day.bills.map((b) => (
                                    <div
                                      key={b.billNo}
                                      className="py-2 flex flex-wrap items-center justify-between gap-2 text-xs"
                                    >
                                      <div className="flex items-center gap-2">
                                        <span className="font-mono font-bold text-teal-400">
                                          {b.billNo}
                                        </span>
                                        <span className="text-slate-400">
                                          {formatTimeOnly(b.createdAt || b.dateTime)}
                                        </span>
                                        <span className="text-slate-300">
                                          {b.customerName || 'Walk-in'}
                                        </span>
                                        {b.status === 'void' && (
                                          <span className="badge-red">VOID</span>
                                        )}
                                        {b.isEdited && <span className="badge-amber">EDITED</span>}
                                      </div>
                                      <div className="flex items-center gap-3">
                                        <span className="text-slate-400">{b.paymentMode}</span>
                                        <span className="font-extrabold text-emerald-400">
                                          ₹{b.grandTotal}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() => setSelectedBill(b)}
                                          className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded text-[11px] font-semibold"
                                        >
                                          Inspect
                                        </button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* VIEW 2: FULL PAGED BILL LIST */}
      {historyMode === 'bills' && (
        <div className="glass-panel overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-slate-900 text-slate-300 font-bold uppercase border-b border-slate-700">
                <tr>
                  <th className="py-3.5 px-3 w-10 text-center">Items</th>
                  <th className="py-3.5 px-3">Bill No</th>
                  <th className="py-3.5 px-3">Date</th>
                  <th className="py-3.5 px-3">Day</th>
                  <th className="py-3.5 px-3">Customer Details</th>
                  <th className="py-3.5 px-3">Items Summary</th>
                  <th className="py-3.5 px-3 text-center">Payment</th>
                  <th className="py-3.5 px-3 text-right">Grand Total (₹)</th>
                  <th className="py-3.5 px-3 text-center">Status</th>
                  <th className="py-3.5 px-3 text-center">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800">
                {pagedBills.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="py-12 text-center text-slate-500">
                      <History className="w-10 h-10 mx-auto mb-2 opacity-30 text-slate-400" />
                      <p className="text-sm font-semibold text-slate-400">
                        {isAnyFilterActive
                          ? 'No bills matching your search or filter criteria'
                          : 'No bills found'}
                      </p>
                      {isAnyFilterActive && (
                        <button
                          onClick={handleClearFilters}
                          className="text-teal-400 hover:underline font-bold mt-1"
                        >
                          Clear filters and show all bills
                        </button>
                      )}
                    </td>
                  </tr>
                ) : (
                  pagedBills.map((bill) => {
                    const isVoid = bill.status === 'void';
                    const createdAt = bill.createdAt || bill.dateTime;
                    const saleDate = bill.saleDate || toSaleDate(createdAt);
                    const weekday = bill.weekday || getWeekday(saleDate);
                    const totalItemsQty = (bill.items || []).reduce(
                      (acc, curr) => acc + curr.qty,
                      0
                    );
                    const isExpanded = expandedBillNos.has(bill.billNo);
                    const matchedItems = getMatchingItemsInBill(bill);
                    const hasMatchedItem = matchedItems.length > 0;

                    return (
                      <React.Fragment key={bill.billNo}>
                        <tr
                          className={`hover:bg-slate-800/50 transition cursor-pointer ${
                            isVoid
                              ? 'opacity-50 bg-rose-950/10'
                              : hasMatchedItem
                              ? 'bg-teal-950/20 border-l-2 border-teal-500'
                              : ''
                          }`}
                          onClick={() => toggleRowExpansion(bill.billNo)}
                        >
                          <td
                            className="py-3 px-3 text-center"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleRowExpansion(bill.billNo);
                            }}
                          >
                            <button
                              className={`p-1 rounded-lg transition ${
                                isExpanded
                                  ? 'bg-teal-600 text-white'
                                  : 'bg-slate-800 text-slate-400 hover:text-white'
                              }`}
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </td>

                          <td className="py-3 px-3 font-mono font-bold text-teal-400">
                            <div>{bill.billNo}</div>
                            {(bill.stallName || bill.stallInfo?.stallName) && (
                              <span className="font-sans text-[10px] font-semibold text-slate-400 block truncate max-w-[140px]">
                                {bill.stallName || bill.stallInfo?.stallName}
                              </span>
                            )}
                            {bill.isEdited && (
                              <span className="text-[9px] font-bold text-amber-300/90 uppercase tracking-wider block">
                                • Edited
                              </span>
                            )}
                          </td>

                          <td className="py-3 px-3 text-slate-300 whitespace-nowrap">
                            <div className="font-semibold text-white">
                              {formatDateOnly(saleDate)}
                            </div>
                            <div className="text-[10px] text-slate-500">
                              {formatTimeOnly(createdAt)}
                            </div>
                          </td>

                          <td className="py-3 px-3 text-teal-300 font-semibold whitespace-nowrap">
                            {weekday}
                          </td>

                          <td className="py-3 px-3 text-slate-300">
                            {bill.customerName ? (
                              <div>
                                <div className="font-semibold text-white">{bill.customerName}</div>
                                <div className="text-[10px] text-slate-400">
                                  {bill.customerPhone}
                                </div>
                              </div>
                            ) : (
                              <span className="text-slate-500 italic">Walk-in Customer</span>
                            )}
                          </td>

                          <td className="py-3 px-3">
                            <div className="space-y-1">
                              <div className="flex items-center gap-2">
                                <span className="font-semibold text-slate-200">
                                  {totalItemsQty} {totalItemsQty === 1 ? 'unit' : 'units'}
                                </span>
                                <span className="text-[10px] text-slate-400">
                                  ({bill.items ? bill.items.length : 0}{' '}
                                  {bill.items && bill.items.length === 1
                                    ? 'variety'
                                    : 'varieties'}
                                  )
                                </span>
                              </div>

                              {hasMatchedItem ? (
                                <div className="flex flex-wrap gap-1 mt-1">
                                  {matchedItems.map((mItem, mIdx) => (
                                    <span
                                      key={mIdx}
                                      className="bg-teal-950 text-teal-300 border border-teal-500/70 text-[10px] font-bold px-2 py-0.5 rounded-md flex items-center gap-1 shadow-sm"
                                    >
                                      <Sparkles className="w-2.5 h-2.5 text-teal-400" />
                                      <span>
                                        {mItem.name} {mItem.weight ? `(${mItem.weight})` : ''}
                                      </span>
                                      <span className="text-teal-200 font-mono">x{mItem.qty}</span>
                                    </span>
                                  ))}
                                </div>
                              ) : (
                                bill.items &&
                                bill.items.length > 0 && (
                                  <div className="text-[10px] text-slate-400 truncate max-w-xs">
                                    {bill.items
                                      .slice(0, 2)
                                      .map((i) => `${i.name} (${i.qty})`)
                                      .join(', ')}
                                    {bill.items.length > 2
                                      ? ` +${bill.items.length - 2} more`
                                      : ''}
                                  </div>
                                )
                              )}
                            </div>
                          </td>

                          <td className="py-3 px-3 text-center">
                            <span
                              className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                bill.paymentMode === 'UPI'
                                  ? 'bg-teal-950 text-teal-400 border border-teal-800'
                                  : bill.paymentMode === 'Card'
                                  ? 'bg-amber-950 text-amber-400 border border-amber-800'
                                  : 'bg-slate-800 text-slate-300 border border-slate-700'
                              }`}
                            >
                              {bill.paymentMode}
                            </span>
                          </td>

                          <td className="py-3 px-3 text-right font-extrabold text-sm text-emerald-400 whitespace-nowrap">
                            ₹{bill.grandTotal}
                          </td>

                          <td className="py-3 px-3 text-center">
                            {isVoid ? (
                              <span className="badge-red">VOIDED</span>
                            ) : bill.isEdited ? (
                              <div className="flex flex-col items-center gap-0.5">
                                <span className="badge-green">ACTIVE</span>
                                <span className="bg-amber-950 text-amber-300 border border-amber-700/60 px-1.5 py-0.2 rounded text-[9px] font-bold">
                                  EDITED
                                </span>
                              </div>
                            ) : (
                              <span className="badge-green">ACTIVE</span>
                            )}
                          </td>

                          <td
                            className="py-3 px-3 text-center"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                onClick={() => setSelectedBill(bill)}
                                className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg transition"
                                title="View Full Bill Details & Audit Trail"
                              >
                                <Eye className="w-4 h-4" />
                              </button>

                              {!isVoid && (
                                <button
                                  onClick={() => setEditingBill(bill)}
                                  className="p-1.5 bg-amber-950/60 hover:bg-amber-900 text-amber-300 border border-amber-700/50 rounded-lg transition"
                                  title="Edit Mistyped Bill"
                                >
                                  <Edit3 className="w-4 h-4" />
                                </button>
                              )}

                              <button
                                onClick={() => generateBillPDF(bill, stallInfo)}
                                className="p-1.5 bg-slate-800 hover:bg-slate-700 text-teal-400 rounded-lg transition"
                                title="Download PDF"
                              >
                                <Download className="w-4 h-4" />
                              </button>

                              <button
                                onClick={() => sendWhatsAppBill(bill, stallInfo)}
                                className="p-1.5 bg-emerald-950/60 hover:bg-emerald-900/80 text-emerald-400 border border-emerald-800/60 rounded-lg transition"
                                title="Send via WhatsApp"
                              >
                                <MessageSquare className="w-4 h-4" />
                              </button>

                              <button
                                onClick={() => setShowPrintModal(bill)}
                                className="p-1.5 bg-slate-800 hover:bg-slate-700 text-emerald-400 rounded-lg transition"
                                title="Print Thermal Receipt"
                              >
                                <Printer className="w-4 h-4" />
                              </button>

                              {!isVoid && (
                                <button
                                  onClick={() => setVoidConfirmBill(bill)}
                                  className="p-1.5 bg-rose-950/60 hover:bg-rose-900 text-rose-400 rounded-lg transition"
                                  title="Void Bill (Restores Stock)"
                                >
                                  <Ban className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>

                        {isExpanded && (
                          <tr className="bg-slate-950/80 border-b border-slate-800">
                            <td colSpan={10} className="p-4">
                              <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-3.5 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                                  <div className="flex items-center gap-2">
                                    <Package className="w-4 h-4 text-teal-400" />
                                    <span className="font-bold text-white text-xs">
                                      Line Items Inside Bill #{bill.billNo}
                                    </span>
                                    <span className="text-slate-400 text-[11px]">
                                      ({bill.items ? bill.items.length : 0} distinct items •{' '}
                                      {totalItemsQty} total units)
                                    </span>
                                  </div>
                                  <span className="text-xs text-slate-400">
                                    Click any item to search all bills with that item
                                  </span>
                                </div>

                                <div className="overflow-x-auto">
                                  <table className="w-full text-left text-xs">
                                    <thead className="text-slate-400 font-semibold border-b border-slate-800 pb-1">
                                      <tr>
                                        <th className="pb-1.5">#</th>
                                        <th className="pb-1.5">Item Name &amp; Brand</th>
                                        <th className="pb-1.5">Weight / Pack</th>
                                        <th className="pb-1.5 text-center">Qty Sold</th>
                                        <th className="pb-1.5 text-right">Unit Rate (₹)</th>
                                        <th className="pb-1.5 text-right">Line Amount (₹)</th>
                                        <th className="pb-1.5 text-center">Quick Action</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-slate-800/60">
                                      {(bill.items || []).map((item, idx) => {
                                        const isMatched = isLineItemMatch(
                                          item,
                                          searchQuery.toLowerCase().trim(),
                                          selectedProductFilter
                                        );

                                        return (
                                          <tr
                                            key={idx}
                                            className={`hover:bg-slate-800/40 transition ${
                                              isMatched
                                                ? 'bg-teal-950/40 text-teal-200 font-semibold'
                                                : 'text-slate-300'
                                            }`}
                                          >
                                            <td className="py-2 font-mono text-slate-500">
                                              {idx + 1}
                                            </td>
                                            <td className="py-2">
                                              <div className="flex items-center gap-1.5">
                                                <span className="font-bold text-white">
                                                  {item.name}
                                                </span>
                                                {item.brand && (
                                                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-teal-400 border border-slate-700">
                                                    {item.brand}
                                                  </span>
                                                )}
                                                {isMatched && (
                                                  <span className="text-[9px] px-1.5 py-0.2 rounded bg-teal-600 text-white font-bold">
                                                    MATCHED
                                                  </span>
                                                )}
                                              </div>
                                            </td>
                                            <td className="py-2 text-slate-400 font-mono">
                                              {item.weight || '-'}
                                            </td>
                                            <td className="py-2 text-center font-extrabold text-white">
                                              <span className="px-2 py-0.5 bg-slate-800 rounded font-mono text-xs">
                                                x{item.qty}
                                              </span>
                                            </td>
                                            <td className="py-2 text-right text-slate-400 font-mono">
                                              ₹{item.rate}
                                            </td>
                                            <td className="py-2 text-right font-extrabold text-emerald-400 font-mono">
                                              ₹{item.netAmount ?? item.amount ?? item.qty * item.rate}
                                            </td>
                                            <td className="py-2 text-center">
                                              <button
                                                onClick={() => handleQuickFilterByItem(item.name)}
                                                className="px-2 py-0.5 bg-slate-800 hover:bg-teal-900 text-teal-400 hover:text-teal-200 rounded text-[10px] font-bold border border-slate-700 transition"
                                              >
                                                Find in all bills
                                              </button>
                                            </td>
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                  </table>
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>

          {/* Pagination Controls */}
          {sortedBills.length > PAGE_SIZE && (
            <div className="px-4 py-3 bg-slate-900/90 border-t border-slate-800 flex items-center justify-between text-xs">
              <span className="text-slate-400">
                Showing {(safePage - 1) * PAGE_SIZE + 1}–
                {Math.min(safePage * PAGE_SIZE, sortedBills.length)} of {sortedBills.length} bills
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 disabled:opacity-40 flex items-center gap-1"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  Prev
                </button>
                <span className="font-mono font-bold text-teal-300">
                  Page {safePage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg border border-slate-700 disabled:opacity-40 flex items-center gap-1"
                >
                  Next
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bill Detail Full Modal + Immutable Audit Trail */}
      {selectedBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg overflow-hidden shadow-2xl space-y-4 p-6 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-slate-700 pb-3">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  Bill Detail #{selectedBill.billNo}
                  {selectedBill.status === 'void' ? (
                    <span className="badge-red">VOIDED</span>
                  ) : selectedBill.isEdited ? (
                    <span className="bg-amber-950 text-amber-300 border border-amber-700/60 px-2 py-0.5 rounded text-[10px] font-bold">
                      EDITED
                    </span>
                  ) : null}
                </h3>
                <div className="text-xs text-slate-400">
                  {formatBillTimestamp(selectedBill.createdAt || selectedBill.dateTime)}
                </div>
                {(selectedBill.stallName || selectedBill.stallInfo?.stallName || stallInfo?.stallName) && (
                  <div className="text-[11px] text-teal-300 font-semibold mt-0.5">
                    Stall: {selectedBill.stallName || selectedBill.stallInfo?.stallName || stallInfo?.stallName}
                  </div>
                )}
              </div>
              <button
                onClick={() => setSelectedBill(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {(selectedBill.customerName || selectedBill.customerPhone) && (
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-2.5 text-xs flex justify-between">
                <div>
                  <span className="text-slate-400">Customer: </span>
                  <strong className="text-white">{selectedBill.customerName || 'Walk-in'}</strong>
                </div>
                {selectedBill.customerPhone && (
                  <div>
                    <span className="text-slate-400">Phone: </span>
                    <strong className="text-teal-400 font-mono">
                      {selectedBill.customerPhone}
                    </strong>
                  </div>
                )}
              </div>
            )}

            {selectedBill.editReason && (
              <div className="bg-amber-950/30 border border-amber-800/40 rounded-xl p-2.5 text-xs text-amber-300 flex items-start gap-1.5">
                <Edit3 className="w-3.5 h-3.5 mt-0.5 shrink-0 text-amber-400" />
                <div>
                  <span className="font-bold text-amber-200">Edit Note: </span>
                  <span>{selectedBill.editReason}</span>
                </div>
              </div>
            )}

            <div className="bg-slate-950 rounded-xl p-3 border border-slate-800 max-h-52 overflow-y-auto">
              <table className="w-full text-left text-xs">
                <thead className="text-slate-400 font-semibold border-b border-slate-800 pb-1">
                  <tr>
                    <th className="pb-2">Item</th>
                    <th className="pb-2 text-center">Qty</th>
                    <th className="pb-2 text-right">Rate</th>
                    <th className="pb-2 text-right">Amt</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-900">
                  {(selectedBill.items || []).map((item, i) => (
                    <tr key={i} className="text-slate-200">
                      <td className="py-2 pr-2">
                        <div className="font-bold">{item.name}</div>
                        <div className="text-[10px] text-slate-400">{item.weight}</div>
                      </td>
                      <td className="py-2 text-center font-bold">{item.qty}</td>
                      <td className="py-2 text-right text-slate-400">₹{item.rate}</td>
                      <td className="py-2 text-right font-bold text-emerald-400">
                        ₹{item.amount}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="space-y-1 text-xs pt-2 border-t border-slate-800">
              <div className="flex justify-between text-slate-400">
                <span>Payment Mode:</span>
                <span className="text-slate-200 font-semibold">{selectedBill.paymentMode}</span>
              </div>
              {(selectedBill.extraDiscount ?? selectedBill.discount ?? 0) > 0 && (
                <div className="flex justify-between text-slate-400">
                  <span>Discount:</span>
                  <span>-₹{selectedBill.extraDiscount ?? selectedBill.discount}</span>
                </div>
              )}
              <div className="flex justify-between text-base font-extrabold text-white">
                <span>Grand Total:</span>
                <span className="text-emerald-400">₹{selectedBill.grandTotal}</span>
              </div>
            </div>

            {/* Audit Trail */}
            {selectedBillEvents.length > 0 && (
              <div className="bg-slate-950/80 border border-slate-800 rounded-xl p-3 space-y-1.5">
                <div className="text-[11px] font-bold text-teal-300 uppercase tracking-wider">
                  Immutable Audit Trail ({selectedBillEvents.length})
                </div>
                {selectedBillEvents.map((ev) => (
                  <div
                    key={ev.id}
                    className="text-[11px] text-slate-300 flex items-center justify-between border-b border-slate-900 pb-1 last:border-0"
                  >
                    <span className="font-mono uppercase font-bold text-amber-300">{ev.type}</span>
                    <span className="text-slate-400">{formatBillTimestamp(ev.at)}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Footer Actions */}
            <div className="pt-2 flex flex-col gap-2">
              {selectedBill.status !== 'void' && (
                <button
                  onClick={() => setEditingBill(selectedBill)}
                  className="w-full py-2.5 bg-amber-600 hover:bg-amber-500 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 shadow border border-amber-400/40 transition"
                >
                  <Edit3 className="w-4 h-4" />
                  Edit Mistyped Bill
                </button>
              )}

              <button
                onClick={() => shareBillPDFToCustomer(selectedBill, stallInfo)}
                className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 shadow border border-emerald-400/30"
              >
                <Share2 className="w-4 h-4 text-emerald-200" />
                Share PDF Receipt to Customer{' '}
                {selectedBill.customerPhone ? `(${selectedBill.customerPhone})` : ''}
              </button>

              <div className="grid grid-cols-3 gap-1.5">
                <button
                  onClick={() => sendWhatsAppBill(selectedBill, stallInfo)}
                  className="py-2.5 bg-slate-800 hover:bg-slate-700 text-emerald-400 font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 border border-slate-700 transition"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                  WhatsApp
                </button>
                <button
                  onClick={() => generateBillPDF(selectedBill, stallInfo)}
                  className="py-2.5 bg-slate-800 hover:bg-slate-700 text-teal-400 font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 border border-slate-700"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download
                </button>
                <button
                  onClick={() => setShowPrintModal(selectedBill)}
                  className="py-2.5 bg-teal-600 hover:bg-teal-500 text-white font-semibold text-[11px] rounded-xl flex items-center justify-center gap-1 shadow"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Print
                </button>
              </div>

              {selectedBill.status !== 'void' && (
                <button
                  onClick={() => setVoidConfirmBill(selectedBill)}
                  className="w-full py-2.5 bg-rose-950/80 hover:bg-rose-900 text-rose-300 border border-rose-800 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 transition"
                >
                  <Ban className="w-4 h-4" />
                  Void Bill &amp; Restore Stock
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {editingBill && (
        <EditBillModal
          bill={editingBill}
          products={products}
          onSave={handleSaveEditedBill}
          onClose={() => setEditingBill(null)}
        />
      )}

      {showPrintModal && (
        <PrintReceiptModal
          bill={showPrintModal}
          stallInfo={stallInfo}
          onClose={() => setShowPrintModal(null)}
        />
      )}

      {/* Confirmation Void Modal */}
      {voidConfirmBill && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="w-12 h-12 bg-rose-950 text-rose-400 rounded-xl flex items-center justify-center mx-auto border border-rose-800">
              <AlertOctagon className="w-6 h-6" />
            </div>

            <div className="text-center">
              <h3 className="text-lg font-bold text-white mb-1">
                Void Bill #{voidConfirmBill.billNo}?
              </h3>
              <p className="text-xs text-slate-300">
                This marks the bill as VOID (preserved in history) and{' '}
                <strong>
                  automatically returns all sold items (
                  {(voidConfirmBill.items || []).reduce((a, c) => a + c.qty, 0)} units) back to live
                  inventory stock
                </strong>
                .
              </p>
            </div>

            <div>
              <label className="text-[11px] text-slate-400 font-semibold block mb-1">
                Reason for Void (Optional Audit Note)
              </label>
              <input
                type="text"
                placeholder="e.g. Customer cancelled / Duplicate bill"
                value={voidReason}
                onChange={(e) => setVoidReason(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-800 rounded-xl text-xs text-white focus:outline-none focus:border-rose-500"
              />
            </div>

            <div className="flex gap-3 pt-2">
              <button
                onClick={() => {
                  setVoidConfirmBill(null);
                  setVoidReason('');
                }}
                className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmVoid}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow transition"
              >
                Confirm &amp; Void Sale
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
