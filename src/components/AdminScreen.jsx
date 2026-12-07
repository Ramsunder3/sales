import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Lock,
  KeyRound,
  Save,
  Download,
  Upload,
  RefreshCw,
  Plus,
  Search,
  CheckCircle,
  AlertTriangle,
  Edit3,
  X,
  FileSpreadsheet,
  HardDrive,
  PackagePlus,
  Trash2,
  Ban,
  CheckSquare,
  AlertOctagon,
  Store
} from 'lucide-react';
import {
  exportProductsCSV,
  exportBillsCSV,
  exportDailySummaryCSV,
  exportItemSalesCSV,
  downloadJSONFile
} from '../utils/exportUtils';
import { analyzeItemSales } from '../utils/itemSalesAnalyzer';
import { CATEGORIES } from '../data/seedData';
import { findMatchingProduct, getDynamicCategories } from '../utils/stockMath';
import { verifyPin } from '../utils/pinCrypto';
import { toSaleDate, formatBillTimestamp } from '../utils/dateUtils';
import {
  addProduct,
  deleteProductsByIds,
  clearAllProducts,
  zeroStockForProducts,
  resetAllStocksToZero,
  overrideProductStock,
  saveAdminBatchProducts
} from '../db/productsRepo';
import {
  buildFullBackupPayload,
  restoreFullBackup,
  resetDatabaseToDefaults
} from '../db/backupRepo';
import { isCloudConfigured } from '../db/supabaseClient';
import { pushLocalSnapshotToCloud } from '../db/sync';
import CsvImportModal from './CsvImportModal';

const AUTO_LOCK_MS = 10 * 60 * 1000;
const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 30 * 1000;

export default function AdminScreen({
  products = [],
  bills = [],
  adminPinHash,
  onUpdateAdminPin,
  stallInfo,
  onUpdateStallInfo,
  lastBackupAt,
  billsAtLastBackup = 0,
  lastCloudSyncAt = null,
  syncStatus = 'local',
  syncError = '',
  pendingOutboxCount = 0,
  onPullFromCloud,
  onFlushCloud,
  counterPrefix = 'A',
  onChangeCounterPrefix
}) {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [pinInput, setPinInput] = useState('');
  const [pinError, setPinError] = useState('');
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState(0);

  // Admin Sub-tabs: 'previous', 'inventory', 'backup', 'settings'
  const [activeTab, setActiveTab] = useState('previous');
  const [searchFilter, setSearchFilter] = useState('');
  const [adjustmentDate, setAdjustmentDate] = useState(() => toSaleDate(new Date()));

  // Draft overrides keyed by product ID (avoids setState in useEffect)
  const [draftOverrides, setDraftOverrides] = useState({});
  const [saveSuccessMsg, setSaveSuccessMsg] = useState('');

  // Modals: Delete, Bulk Delete, Stock Override (replaces window.prompt)
  const [deleteItemConfirm, setDeleteItemConfirm] = useState(null);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState(false);
  const [overrideModal, setOverrideModal] = useState(null); // { product, newStock, reason }
  const [csvImportType, setCsvImportType] = useState(null); // null | 'auto' | 'products' | 'bills'

  // Tab 2 Inventory management states
  const [inventorySearch, setInventorySearch] = useState('');
  const [inventoryBrandFilter, setInventoryBrandFilter] = useState('All');
  const [inventoryStockFilter, setInventoryStockFilter] = useState('all');
  const [selectedStockIds, setSelectedStockIds] = useState([]);

  // New product modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [newProd, setNewProd] = useState({
    name: '',
    brand: 'Ponkathir',
    customBrand: '',
    weight: '500GM',
    mrp: '100',
    openingQty: '50'
  });

  // Stall Settings & Change PIN state
  const [stallForm, setStallForm] = useState(() => ({
    stallName: stallInfo?.stallName || '',
    eventTitle: stallInfo?.eventTitle || '',
    location: stallInfo?.location || '',
    headerNote: stallInfo?.headerNote || '',
    footerNote: stallInfo?.footerNote || ''
  }));
  const [stallSaveMsg, setStallSaveMsg] = useState('');
  const [stallBillScope, setStallBillScope] = useState('matching');
  const [newPin, setNewPin] = useState('');
  const [pinChangeMsg, setPinChangeMsg] = useState('');

  const lastActivityRef = useRef(0);

  // Auto-lock after 10 minutes of inactivity while authenticated
  useEffect(() => {
    if (!isAuthenticated) return undefined;
    lastActivityRef.current = Date.now();
    const bump = () => {
      lastActivityRef.current = Date.now();
    };
    window.addEventListener('pointerdown', bump);
    window.addEventListener('keydown', bump);
    const interval = setInterval(() => {
      if (Date.now() - lastActivityRef.current > AUTO_LOCK_MS) {
        setIsAuthenticated(false);
      }
    }, 15000);
    return () => {
      window.removeEventListener('pointerdown', bump);
      window.removeEventListener('keydown', bump);
      clearInterval(interval);
    };
  }, [isAuthenticated]);

  const dynamicCategories = useMemo(
    () => getDynamicCategories(products, CATEGORIES),
    [products]
  );

  // Merge live products with any pending batch edits
  const editedProducts = useMemo(
    () =>
      products.map((p) =>
        draftOverrides[p.id] ? { ...p, ...draftOverrides[p.id] } : p
      ),
    [products, draftOverrides]
  );

  // Units sold per product before vs on/after adjustmentDate
  const billSalesByProduct = useMemo(() => {
    const map = new Map();
    for (const p of products) {
      let priorBillsQty = 0;
      let totalActiveBillsQty = 0;
      for (const b of bills) {
        if (b.status === 'void' || !Array.isArray(b.items)) continue;
        const saleDate = b.saleDate || toSaleDate(b.createdAt || b.dateTime);
        const qty = b.items
          .filter((i) => Boolean(findMatchingProduct([p], i)))
          .reduce((s, i) => s + (parseInt(i.qty, 10) || 0), 0);
        if (qty > 0) {
          totalActiveBillsQty += qty;
          if (saleDate < adjustmentDate) {
            priorBillsQty += qty;
          }
        }
      }
      map.set(p.id, { priorBillsQty, totalActiveBillsQty });
    }
    return map;
  }, [products, bills, adjustmentDate]);

  const filteredEdited = useMemo(() => {
    const q = searchFilter.toLowerCase().trim();
    return editedProducts.filter(
      (p) =>
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        String(p.srNo) === q
    );
  }, [editedProducts, searchFilter]);

  const filteredInventory = useMemo(() => {
    return editedProducts.filter((p) => {
      const q = inventorySearch.toLowerCase().trim();
      const matchesSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.brand.toLowerCase().includes(q) ||
        p.weight.toLowerCase().includes(q) ||
        String(p.srNo) === q;

      const matchesBrand = inventoryBrandFilter === 'All' || p.brand === inventoryBrandFilter;

      const matchesStock =
        inventoryStockFilter === 'all'
          ? true
          : inventoryStockFilter === 'in_stock'
          ? p.currentStock > 5
          : inventoryStockFilter === 'low_stock'
          ? p.currentStock > 0 && p.currentStock <= 5
          : p.currentStock <= 0;

      return matchesSearch && matchesBrand && matchesStock;
    });
  }, [editedProducts, inventorySearch, inventoryBrandFilter, inventoryStockFilter]);

  const inventoryStats = useMemo(() => {
    let inStock = 0;
    let lowStock = 0;
    let outOfStock = 0;
    editedProducts.forEach((p) => {
      if (p.currentStock <= 0) outOfStock += 1;
      else if (p.currentStock <= 5) lowStock += 1;
      else inStock += 1;
    });
    return { inStock, lowStock, outOfStock, total: editedProducts.length };
  }, [editedProducts]);

  const billsSinceBackup = Math.max(0, bills.length - (billsAtLastBackup || 0));

  const showToast = (msg) => {
    setSaveSuccessMsg(msg);
    setTimeout(() => setSaveSuccessMsg(''), 4000);
  };

  // PIN verification with throttling
  const handlePinSubmit = async (e) => {
    e.preventDefault();
    const now = Date.now();
    if (lockoutUntil > now) {
      const secs = Math.ceil((lockoutUntil - now) / 1000);
      setPinError(`Too many failed attempts. Try again in ${secs}s.`);
      return;
    }

    const ok = await verifyPin(pinInput, adminPinHash);
    if (ok) {
      setIsAuthenticated(true);
      setPinError('');
      setPinInput('');
      setFailedAttempts(0);
      setDraftOverrides({});
      setStallForm({
        stallName: stallInfo?.stallName || '',
        eventTitle: stallInfo?.eventTitle || '',
        location: stallInfo?.location || '',
        headerNote: stallInfo?.headerNote || '',
        footerNote: stallInfo?.footerNote || ''
      });
    } else {
      const nextFails = failedAttempts + 1;
      setFailedAttempts(nextFails);
      if (nextFails >= MAX_FAILED_ATTEMPTS) {
        setLockoutUntil(now + LOCKOUT_MS);
        setPinError('Too many failed attempts. Locked for 30 seconds.');
      } else {
        setPinError(`Incorrect PIN (${nextFails}/${MAX_FAILED_ATTEMPTS}).`);
      }
    }
  };

  const handleQtyChange = (id, field, value) => {
    const numVal = parseInt(value, 10);
    const safeVal = Number.isNaN(numVal) || numVal < 0 ? 0 : numVal;
    const baseProd = products.find((p) => p.id === id);
    if (!baseProd) return;

    const currentDraft = draftOverrides[id] || {};
    const merged = { ...baseProd, ...currentDraft, [field]: safeVal };

    const newOpening = field === 'openingQty' ? safeVal : merged.openingQty;
    const newPriorAdjust =
      field === 'alreadySoldYesterday' ? safeVal : merged.alreadySoldYesterday || 0;
    const soldInBills = billSalesByProduct.get(id)?.totalActiveBillsQty || 0;

    const updatedCurrentStock = Math.max(0, newOpening - newPriorAdjust - soldInBills);

    setDraftOverrides((prev) => ({
      ...prev,
      [id]: {
        ...currentDraft,
        [field]: safeVal,
        currentStock: updatedCurrentStock,
        needsQtySetup: field === 'openingQty' && safeVal > 0 ? false : merged.needsQtySetup
      }
    }));
  };

  const handlePriceChange = (id, value) => {
    const numVal = parseFloat(value);
    const safeVal = Number.isNaN(numVal) || numVal < 0 ? 0 : numVal;
    setDraftOverrides((prev) => ({
      ...prev,
      [id]: {
        ...(prev[id] || {}),
        mrp: safeVal,
        needsPriceSetup: false
      }
    }));
  };

  const handleSaveStockAdjustments = async () => {
    await saveAdminBatchProducts(editedProducts, bills);
    setDraftOverrides({});
    if (onFlushCloud) await onFlushCloud();
    showToast('All inventory & opening stock adjustments saved atomically!');
  };

  const handleAddProductSubmit = async (e) => {
    e.preventDefault();
    if (!newProd.name.trim()) return;

    const brandName =
      newProd.brand === 'CUSTOM' ? newProd.customBrand.trim() || 'Other' : newProd.brand;

    const created = await addProduct({
      name: newProd.name,
      brand: brandName,
      weight: newProd.weight,
      mrp: newProd.mrp,
      openingQty: newProd.openingQty
    });

    setShowAddModal(false);
    setNewProd({
      name: '',
      brand: 'Ponkathir',
      customBrand: '',
      weight: '500GM',
      mrp: '100',
      openingQty: '50'
    });
    if (onFlushCloud) await onFlushCloud();
    showToast(`New product "${created.name}" added to catalog successfully!`);
  };

  const handleDeleteProduct = async (productId) => {
    const target = products.find((p) => p.id === productId);
    await deleteProductsByIds([productId]);
    if (onFlushCloud) await onFlushCloud();
    setDeleteItemConfirm(null);
    setSelectedStockIds((prev) => prev.filter((id) => id !== productId));
    showToast(`Product "${target?.name || ''}" deleted from catalog.`);
  };

  const handleBulkDelete = async () => {
    if (selectedStockIds.length === 0) return;
    const count = selectedStockIds.length;
    await deleteProductsByIds(selectedStockIds);
    if (onFlushCloud) await onFlushCloud();
    setBulkDeleteConfirm(false);
    setSelectedStockIds([]);
    showToast(`${count} stock item${count > 1 ? 's' : ''} deleted from catalog.`);
  };

  const handleZeroStock = async (productId) => {
    const target = products.find((p) => p.id === productId);
    await zeroStockForProducts([productId], 'Manual zero stock from Admin');
    if (onFlushCloud) await onFlushCloud();
    showToast(`Stock for "${target?.name || ''}" set to 0.`);
  };

  const handleBulkZeroStock = async () => {
    if (selectedStockIds.length === 0) return;
    const count = selectedStockIds.length;
    await zeroStockForProducts(selectedStockIds, 'Bulk zero stock from Admin');
    if (onFlushCloud) await onFlushCloud();
    setSelectedStockIds([]);
    showToast(`Stock set to 0 for ${count} selected item${count > 1 ? 's' : ''}.`);
  };

  const handleConfirmOverrideStock = async (e) => {
    e.preventDefault();
    if (!overrideModal) return;
    await overrideProductStock(
      overrideModal.product.id,
      overrideModal.newStock,
      overrideModal.reason
    );
    if (onFlushCloud) await onFlushCloud();
    showToast(
      `Stock updated to ${overrideModal.newStock} for "${overrideModal.product.name}".`
    );
    setOverrideModal(null);
  };

  const handleToggleSelectAll = (filteredItems) => {
    const allFilteredIds = filteredItems.map((p) => p.id);
    const isAllSelected =
      allFilteredIds.length > 0 && allFilteredIds.every((id) => selectedStockIds.includes(id));
    if (isAllSelected) {
      setSelectedStockIds((prev) => prev.filter((id) => !allFilteredIds.includes(id)));
    } else {
      setSelectedStockIds((prev) => Array.from(new Set([...prev, ...allFilteredIds])));
    }
  };

  const handleToggleSelectRow = (id) => {
    setSelectedStockIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleResetAllStocksToZero = async () => {
    if (
      confirm(
        'Are you sure you want to reset all product stock quantities to 0? Product names and prices remain intact.'
      )
    ) {
      await resetAllStocksToZero();
      if (onFlushCloud) await onFlushCloud();
      setDraftOverrides({});
      setSelectedStockIds([]);
      showToast('All product stocks have been reset to 0.');
    }
  };

  const handleClearAllProducts = async () => {
    if (
      confirm(
        'WARNING: Are you sure you want to delete ALL stock items from the catalog? This will empty your entire inventory catalog.'
      )
    ) {
      await clearAllProducts();
      if (onFlushCloud) await onFlushCloud();
      setDraftOverrides({});
      setSelectedStockIds([]);
      showToast('All products have been deleted from catalog.');
    }
  };

  const handleExportFullBackup = async () => {
    const payload = await buildFullBackupPayload();
    downloadJSONFile(
      `KRLConsolidates_FullBackup_${toSaleDate(new Date())}.json`,
      payload
    );
    showToast('Full IndexedDB backup downloaded!');
  };

  const handlePushLocalToCloud = async () => {
    try {
      const res = await pushLocalSnapshotToCloud();
      showToast(`Uploaded ${res.productsCount} products & ${res.billsCount} bills to cloud!`);
    } catch (err) {
      alert(err?.message || 'Failed to upload local data to cloud.');
    }
  };

  const handlePullCloudNow = async () => {
    try {
      if (onPullFromCloud) {
        const res = await onPullFromCloud();
        if (res && res.ok === false) {
          throw new Error(res.error || 'Failed to pull from cloud.');
        }
      }
      showToast('Synced latest shared history & stock from cloud!');
    } catch (err) {
      alert(err?.message || 'Failed to pull from cloud.');
    }
  };

  const handleRestoreJSON = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const data = JSON.parse(event.target.result);
        const result = await restoreFullBackup(data);
        setDraftOverrides({});
        if (onFlushCloud) await onFlushCloud();
        showToast(
          `Restored ${result.productsCount} products and ${result.billsCount} bills (next bill #BILL-${result.billCounter}).`
        );
      } catch (err) {
        alert(err?.message || 'Failed to parse or restore JSON backup file.');
      }
    };
    reader.readAsText(file);
  };

  const handleSaveStallInfo = async (e) => {
    e.preventDefault();
    if (!onUpdateStallInfo) return;
    await onUpdateStallInfo(
      {
        stallName: stallForm.stallName.trim() || 'KRL Consolidates',
        eventTitle: stallForm.eventTitle.trim(),
        location: stallForm.location.trim(),
        headerNote: stallForm.headerNote.trim(),
        footerNote: stallForm.footerNote.trim() || 'Thank you! Visit again.'
      },
      stallBillScope
    );
    setStallSaveMsg('Stall settings & bills updated!');
    setTimeout(() => setStallSaveMsg(''), 3000);
  };

  const handleChangePin = async (e) => {
    e.preventDefault();
    if (newPin.length < 4) {
      setPinChangeMsg('PIN must be at least 4 digits.');
      return;
    }
    await onUpdateAdminPin(newPin);
    setPinChangeMsg('Admin PIN hashed and updated successfully!');
    setNewPin('');
    setTimeout(() => setPinChangeMsg(''), 3000);
  };

  if (!isAuthenticated) {
    return (
      <div className="max-w-md mx-auto my-12 glass-panel p-8 shadow-2xl border-white/10 text-center animate-fadeIn relative overflow-hidden">
        <div className="pointer-events-none absolute -top-16 -left-16 w-36 h-36 bg-teal-500/20 rounded-full blur-2xl" />
        <div className="pointer-events-none absolute -bottom-16 -right-16 w-36 h-36 bg-emerald-500/20 rounded-full blur-2xl" />

        <div className="relative w-18 h-18 bg-gradient-to-br from-teal-500/20 to-emerald-500/20 text-teal-300 rounded-3xl flex items-center justify-center mx-auto mb-4 border border-teal-500/40 shadow-inner">
          <Lock className="w-8 h-8 drop-shadow" />
        </div>
        <h2 className="text-2xl font-black text-white mb-1 font-heading">Admin Security Gate</h2>
        <p className="text-xs text-slate-400 mb-6 max-w-xs mx-auto">
          Enter PIN to manage inventory stock, adjust prior-date sales, and manage backups.
        </p>

        <form onSubmit={handlePinSubmit} className="space-y-4">
          <div className="relative">
            <input
              type="password"
              placeholder="Enter PIN (Default: 1234)"
              value={pinInput}
              onChange={(e) => setPinInput(e.target.value)}
              className="w-full text-center tracking-[0.35em] text-2xl py-3.5 bg-slate-950/80 border border-slate-700/80 rounded-2xl text-white placeholder-slate-600 focus:outline-none focus:border-teal-400 focus:ring-2 focus:ring-teal-500/20 font-mono transition shadow-inner"
              maxLength={8}
              autoFocus
            />
          </div>

          {pinError && (
            <div className="text-xs text-rose-400 font-bold bg-rose-950/40 border border-rose-800/60 py-2 rounded-xl">
              {pinError}
            </div>
          )}

          <button
            type="submit"
            className="w-full py-3.5 bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 text-white font-extrabold text-sm rounded-xl transition-all shadow-lg shadow-teal-500/25 active:scale-95 border border-teal-300/30"
          >
            Unlock Admin Panel
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Top Admin Header */}
      <div className="glass-panel p-5 flex flex-wrap items-center justify-between gap-4 border-teal-500/30">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <KeyRound className="w-6 h-6 text-teal-400" />
            Admin &amp; Inventory Management
          </h2>
          <p className="text-xs text-slate-400">
            Set opening stock, reconcile previous-day sales, edit MRPs, configure stall info, and export backups.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setShowAddModal(true)}
            className="px-3.5 py-1.5 bg-teal-600 hover:bg-teal-500 text-white rounded-lg text-xs font-bold transition flex items-center gap-1.5 shadow"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add New Product</span>
          </button>

          <button
            onClick={() => setIsAuthenticated(false)}
            className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold border border-slate-700 transition"
          >
            Lock Session
          </button>
        </div>
      </div>

      {/* Backup reminder banner if many bills created since last backup */}
      {billsSinceBackup >= 10 && (
        <div className="bg-amber-950/70 border border-amber-500/50 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2 text-amber-200">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <span>
              <strong>{billsSinceBackup}</strong> bills recorded since the last JSON backup.
            </span>
          </div>
          <button
            onClick={handleExportFullBackup}
            className="px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-lg transition"
          >
            Download Backup Now
          </button>
        </div>
      )}

      {/* Admin Tabs Navigation */}
      <div className="flex border-b border-slate-700 gap-4 overflow-x-auto">
        {[
          { id: 'previous', label: "Previous Days' Sales Adjustment", icon: Edit3 },
          { id: 'inventory', label: 'Inventory & MRP Edit', icon: FileSpreadsheet },
          { id: 'backup', label: 'Export & Backup', icon: HardDrive },
          { id: 'settings', label: 'Stall Settings & PIN', icon: Store }
        ].map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`pb-3 px-4 text-sm font-bold flex items-center gap-2 border-b-2 transition whitespace-nowrap ${
                isActive
                  ? 'border-teal-400 text-teal-400'
                  : 'border-transparent text-slate-400 hover:text-slate-200'
              }`}
            >
              <Icon className="w-4 h-4" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {saveSuccessMsg && (
        <div className="bg-emerald-950/80 border border-emerald-500/50 rounded-xl p-4 text-emerald-300 text-sm flex items-center gap-2 shadow-lg animate-fadeIn">
          <CheckCircle className="w-5 h-5 text-emerald-400" />
          <span>{saveSuccessMsg}</span>
        </div>
      )}

      {/* TAB 1: PREVIOUS DAYS' SALES ADJUSTMENT */}
      {activeTab === 'previous' && (
        <div className="space-y-4">
          <div className="bg-slate-800/90 border border-teal-500/30 rounded-xl p-4 flex flex-wrap items-center justify-between gap-4">
            <div className="max-w-2xl space-y-1">
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <AlertTriangle className="w-5 h-5 text-amber-400" />
                Previous Days' Sales &amp; Opening Stock Adjustment
              </h3>
              <p className="text-xs text-slate-300">
                Compare opening stock against derived bills sold before your selected cutoff date (
                <strong className="text-teal-300">{adjustmentDate}</strong>) and any manual prior-sheet adjustment.
              </p>
            </div>

            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex items-center gap-1.5 bg-slate-900 border border-slate-700 rounded-xl px-3 py-1.5 text-xs">
                <span className="text-slate-400 font-semibold">Cutoff Date:</span>
                <input
                  type="date"
                  value={adjustmentDate}
                  onChange={(e) => e.target.value && setAdjustmentDate(e.target.value)}
                  className="bg-transparent text-white font-bold focus:outline-none"
                />
              </div>

              <button
                onClick={handleSaveStockAdjustments}
                className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm rounded-xl shadow-lg shadow-emerald-950 flex items-center gap-2 transition"
              >
                <Save className="w-4 h-4" />
                Save All Adjustments
              </button>
            </div>
          </div>

          <div className="relative max-w-md">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
            <input
              type="text"
              placeholder="Filter table by product or brand..."
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              className="w-full pl-9 pr-4 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:border-teal-500"
            />
          </div>

          <div className="glass-panel overflow-hidden">
            <div className="overflow-x-auto max-h-[550px]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-900 text-slate-300 font-bold uppercase sticky top-0 border-b border-slate-700">
                  <tr>
                    <th className="py-3 px-3">#</th>
                    <th className="py-3 px-3">Product Name &amp; Weight</th>
                    <th className="py-3 px-3">Brand</th>
                    <th className="py-3 px-3 text-center">MRP (₹)</th>
                    <th className="py-3 px-3 text-center">Opening Qty</th>
                    <th className="py-3 px-3 text-center">Bills &lt; {adjustmentDate}</th>
                    <th className="py-3 px-3 text-center bg-amber-950/40 text-amber-300 border-x border-amber-800/40">
                      Manual Prior Sheet Qty
                    </th>
                    <th className="py-3 px-3 text-center">Current Stock</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-center">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredEdited.map((p) => {
                    const needsSetup = p.needsQtySetup || p.needsPriceSetup;
                    const derivedPrior = billSalesByProduct.get(p.id)?.priorBillsQty || 0;
                    return (
                      <tr
                        key={p.id}
                        className={`hover:bg-slate-800/50 ${needsSetup ? 'bg-amber-950/20' : ''}`}
                      >
                        <td className="py-2.5 px-3 font-mono text-slate-400">{p.srNo}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-bold text-white">{p.name}</div>
                          <div className="text-[11px] text-slate-400">{p.weight}</div>
                        </td>
                        <td className="py-2.5 px-3">
                          <span className="bg-slate-800 text-teal-300 px-2 py-0.5 rounded text-[10px] font-semibold border border-slate-700">
                            {p.brand}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="number"
                            value={p.mrp}
                            onChange={(e) => handlePriceChange(p.id, e.target.value)}
                            className={`w-16 text-center py-1 bg-slate-900 border rounded font-bold text-emerald-400 focus:outline-none ${
                              p.needsPriceSetup ? 'border-amber-500 bg-amber-950/40' : 'border-slate-700'
                            }`}
                          />
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <input
                            type="number"
                            value={p.openingQty}
                            onChange={(e) => handleQtyChange(p.id, 'openingQty', e.target.value)}
                            className={`w-16 text-center py-1 bg-slate-900 border rounded font-bold text-white focus:outline-none ${
                              p.needsQtySetup ? 'border-amber-500 bg-amber-950/40' : 'border-slate-700'
                            }`}
                          />
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono text-teal-300 font-bold">
                          {derivedPrior}
                        </td>
                        <td className="py-2.5 px-3 text-center bg-amber-950/20 border-x border-amber-900/30">
                          <input
                            type="number"
                            value={p.alreadySoldYesterday || 0}
                            onChange={(e) =>
                              handleQtyChange(p.id, 'alreadySoldYesterday', e.target.value)
                            }
                            className="w-20 text-center py-1 bg-slate-900 border border-amber-500/60 rounded font-extrabold text-amber-300 focus:outline-none focus:border-amber-400"
                          />
                        </td>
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
                        <td className="py-2.5 px-3 text-center">
                          {p.needsQtySetup || p.needsPriceSetup ? (
                            <span className="badge-amber">Needs Setup</span>
                          ) : p.currentStock <= 0 ? (
                            <span className="badge-red">Out of Stock</span>
                          ) : (
                            <span className="badge-green">OK</span>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-center">
                          <button
                            type="button"
                            onClick={() => setDeleteItemConfirm(p)}
                            title={`Delete "${p.name}" from catalog`}
                            className="p-1.5 bg-slate-800 hover:bg-rose-950/80 text-slate-400 hover:text-rose-400 rounded-lg border border-slate-700 hover:border-rose-700/60 transition inline-flex items-center gap-1"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span className="text-[10px] hidden xl:inline">Delete</span>
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: INVENTORY & PRODUCT MANAGEMENT */}
      {activeTab === 'inventory' && (
        <div className="space-y-4">
          <div className="flex flex-wrap justify-between items-center gap-3">
            <div>
              <h3 className="text-base font-bold text-white flex items-center gap-2">
                <FileSpreadsheet className="w-5 h-5 text-teal-400" />
                <span>Full Product Catalog &amp; Stock Management</span>
                <span className="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded-full font-normal border border-slate-700">
                  {filteredInventory.length} of {products.length} Items
                </span>
              </h3>
              <p className="text-xs text-slate-400 mt-0.5">
                Manage live counter inventory, override stock with movement audit reasons, zero out depleted items, or delete items.
              </p>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                onClick={() => setCsvImportType('products')}
                className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 border border-teal-500/40 text-teal-300 font-bold text-xs rounded-xl flex items-center gap-1.5 shadow transition"
              >
                <Upload className="w-3.5 h-3.5 text-teal-400" />
                <span>Import CSV</span>
              </button>

              <button
                onClick={handleResetAllStocksToZero}
                className="px-3.5 py-2 bg-amber-950/80 hover:bg-amber-900 border border-amber-600/60 text-amber-300 font-bold text-xs rounded-xl flex items-center gap-1.5 shadow transition"
              >
                <Ban className="w-3.5 h-3.5 text-amber-400" />
                <span>Reset All Stocks to 0</span>
              </button>

              <button
                onClick={() => setShowAddModal(true)}
                className="px-4 py-2 bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs rounded-xl flex items-center gap-1.5 shadow-lg shadow-teal-950 transition"
              >
                <Plus className="w-4 h-4" />
                <span>Add Custom Product</span>
              </button>
            </div>
          </div>

          <div className="glass-panel p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="relative flex-1 min-w-[240px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-400 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Search by product name, brand, weight, or #..."
                  value={inventorySearch}
                  onChange={(e) => setInventorySearch(e.target.value)}
                  className="w-full pl-9 pr-9 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-none focus:border-teal-500"
                />
                {inventorySearch && (
                  <button
                    onClick={() => setInventorySearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400 font-semibold hidden sm:inline">Brand:</span>
                <select
                  value={inventoryBrandFilter}
                  onChange={(e) => setInventoryBrandFilter(e.target.value)}
                  className="px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-xs text-white focus:outline-none focus:border-teal-500 cursor-pointer"
                >
                  {dynamicCategories.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat === 'All' ? 'All Brands' : cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800/80 flex-wrap">
              <div className="flex items-center gap-1.5 overflow-x-auto">
                <span className="text-[11px] text-slate-400 font-semibold mr-1">
                  Stock Status:
                </span>
                {[
                  { id: 'all', label: 'All', count: inventoryStats.total },
                  { id: 'in_stock', label: 'In Stock (>5)', count: inventoryStats.inStock },
                  { id: 'low_stock', label: 'Low Stock (1-5)', count: inventoryStats.lowStock },
                  { id: 'out_of_stock', label: 'Out of Stock (0)', count: inventoryStats.outOfStock }
                ].map((f) => {
                  const isActive = inventoryStockFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      onClick={() => setInventoryStockFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition flex items-center gap-1.5 ${
                        isActive
                          ? 'bg-teal-600 text-white shadow'
                          : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                      }`}
                    >
                      <span>{f.label}</span>
                      <span
                        className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                          isActive ? 'bg-teal-800 text-white' : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {f.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              {(inventorySearch || inventoryBrandFilter !== 'All' || inventoryStockFilter !== 'all') && (
                <button
                  onClick={() => {
                    setInventorySearch('');
                    setInventoryBrandFilter('All');
                    setInventoryStockFilter('all');
                  }}
                  className="text-[11px] text-teal-400 hover:underline font-semibold"
                >
                  Reset Filters
                </button>
              )}
            </div>
          </div>

          {selectedStockIds.length > 0 && (
            <div className="bg-teal-950/90 border border-teal-500/50 rounded-xl p-3.5 flex flex-wrap items-center justify-between gap-3 shadow-lg animate-fadeIn">
              <div className="flex items-center gap-2">
                <CheckSquare className="w-5 h-5 text-teal-400" />
                <span className="text-xs font-bold text-white">
                  {selectedStockIds.length} of {filteredInventory.length} stocks selected
                </span>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={handleBulkZeroStock}
                  className="px-3 py-1.5 bg-amber-950/80 hover:bg-amber-900 border border-amber-600/60 text-amber-300 rounded-lg text-xs font-bold flex items-center gap-1.5 transition"
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>Zero Stock ({selectedStockIds.length})</span>
                </button>

                <button
                  onClick={() => setBulkDeleteConfirm(true)}
                  className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-bold flex items-center gap-1.5 shadow-lg shadow-rose-950 transition"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Selected ({selectedStockIds.length})</span>
                </button>

                <button
                  onClick={() => setSelectedStockIds([])}
                  className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs font-semibold transition"
                >
                  Deselect All
                </button>
              </div>
            </div>
          )}

          <div className="glass-panel overflow-hidden">
            <div className="overflow-x-auto max-h-[600px]">
              <table className="w-full text-left text-xs border-collapse">
                <thead className="bg-slate-900 text-slate-300 font-bold uppercase border-b border-slate-700 sticky top-0 z-10">
                  <tr>
                    <th className="py-3 px-3 text-center w-10">
                      <input
                        type="checkbox"
                        checked={
                          filteredInventory.length > 0 &&
                          filteredInventory.every((p) => selectedStockIds.includes(p.id))
                        }
                        onChange={() => handleToggleSelectAll(filteredInventory)}
                        className="rounded border-slate-700 text-teal-600 focus:ring-0 cursor-pointer w-4 h-4 bg-slate-950"
                      />
                    </th>
                    <th className="py-3 px-2">#</th>
                    <th className="py-3 px-3">Product Name</th>
                    <th className="py-3 px-3">Brand</th>
                    <th className="py-3 px-3">Weight</th>
                    <th className="py-3 px-3 text-center">MRP (₹)</th>
                    <th className="py-3 px-3 text-center">Current Stock</th>
                    <th className="py-3 px-3 text-center">Status</th>
                    <th className="py-3 px-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800">
                  {filteredInventory.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-slate-400">
                        <Search className="w-8 h-8 mx-auto opacity-40 mb-2" />
                        <div className="font-bold text-sm text-slate-300">
                          No stock items match your search criteria.
                        </div>
                      </td>
                    </tr>
                  ) : (
                    filteredInventory.map((p) => {
                      const isSelected = selectedStockIds.includes(p.id);
                      const isOutOfStock = p.currentStock <= 0;
                      const isLowStock = p.currentStock > 0 && p.currentStock <= 5;

                      return (
                        <tr
                          key={p.id}
                          className={`hover:bg-slate-800/50 transition ${
                            isSelected ? 'bg-teal-950/20' : ''
                          }`}
                        >
                          <td className="py-2.5 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() => handleToggleSelectRow(p.id)}
                              className="rounded border-slate-700 text-teal-600 focus:ring-0 cursor-pointer w-4 h-4 bg-slate-950"
                            />
                          </td>
                          <td className="py-2.5 px-2 font-mono text-slate-400">{p.srNo}</td>
                          <td className="py-2.5 px-3 font-bold text-white">{p.name}</td>
                          <td className="py-2.5 px-3">
                            <span className="bg-slate-900 text-teal-300 px-2 py-0.5 rounded text-[10px] font-semibold border border-slate-800">
                              {p.brand}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-slate-300 font-mono">{p.weight}</td>
                          <td className="py-2.5 px-3 text-center font-bold text-emerald-400">
                            ₹{p.mrp}
                          </td>
                          <td className="py-2.5 px-3 text-center font-extrabold text-sm font-mono">
                            <span
                              className={
                                isOutOfStock
                                  ? 'text-rose-400'
                                  : isLowStock
                                  ? 'text-amber-400'
                                  : 'text-emerald-400'
                              }
                            >
                              {p.currentStock}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            {isOutOfStock ? (
                              <span className="badge-red">Out of Stock</span>
                            ) : isLowStock ? (
                              <span className="badge-amber">Low Stock</span>
                            ) : (
                              <span className="badge-green">In Stock</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-center">
                            <div className="flex items-center justify-center gap-1.5">
                              <button
                                onClick={() =>
                                  setOverrideModal({
                                    product: p,
                                    newStock: String(p.currentStock),
                                    reason: 'Physical stock count adjustment'
                                  })
                                }
                                className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[11px] font-semibold border border-slate-700 transition"
                              >
                                Override
                              </button>

                              <button
                                onClick={() => handleZeroStock(p.id)}
                                disabled={isOutOfStock}
                                className={`px-2 py-1 rounded text-[11px] font-semibold border transition ${
                                  isOutOfStock
                                    ? 'bg-slate-900 text-slate-600 border-slate-800 cursor-not-allowed'
                                    : 'bg-amber-950/40 hover:bg-amber-900/60 text-amber-300 border-amber-700/50'
                                }`}
                              >
                                Zero
                              </button>

                              <button
                                onClick={() => setDeleteItemConfirm(p)}
                                className="p-1.5 bg-slate-800 hover:bg-rose-950/80 text-slate-400 hover:text-rose-400 rounded-lg border border-slate-700 hover:border-rose-700/60 transition"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: EXPORT & BACKUP */}
      {activeTab === 'backup' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="glass-panel p-6 space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <Download className="w-5 h-5 text-teal-400" />
              Export Reports (CSV / Excel)
            </h3>
            <p className="text-xs text-slate-400">
              Download clean CSV spreadsheets with ISO date and weekday columns for accounting reconciliation.
            </p>

            <div className="space-y-3 pt-2">
              <button
                onClick={() => exportDailySummaryCSV(bills, stallInfo)}
                className="w-full py-3 px-4 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-teal-500/40 flex items-center justify-between transition shadow"
              >
                <div className="flex items-center gap-2 text-left">
                  <FileSpreadsheet className="w-4 h-4 text-teal-400 shrink-0" />
                  <div>
                    <div>Daily Summary — Bills, Items &amp; Revenue (.CSV)</div>
                    <div className="text-[10px] font-normal text-slate-400">
                      One row per day with bill count, total items sold, revenue &amp; payment split
                    </div>
                  </div>
                </div>
                <Download className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <button
                onClick={() => {
                  const { items } = analyzeItemSales(bills, products, { sortBy: 'qty_desc' });
                  exportItemSalesCSV(items, 'All_Dates', stallInfo);
                }}
                className="w-full py-3 px-4 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-amber-500/40 flex items-center justify-between transition shadow"
              >
                <div className="flex items-center gap-2 text-left">
                  <FileSpreadsheet className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <div>Product Quantity Sold Summary (.CSV)</div>
                    <div className="text-[10px] font-normal text-slate-400">
                      Each product&apos;s sold quantity, bill count, revenue &amp; remaining stock
                    </div>
                  </div>
                </div>
                <Download className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <button
                onClick={() => exportBillsCSV(bills, null, stallInfo)}
                className="w-full py-3 px-4 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-700 flex items-center justify-between transition shadow"
              >
                <div className="flex items-center gap-2 text-left">
                  <FileSpreadsheet className="w-4 h-4 text-sky-400 shrink-0" />
                  <div>
                    <div>Detailed Bills Log — Bill by Bill (.CSV)</div>
                    <div className="text-[10px] font-normal text-slate-400">
                      Full 15-column per-bill export (re-importable via CSV Import)
                    </div>
                  </div>
                </div>
                <Download className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <button
                onClick={() => exportProductsCSV(products, stallInfo)}
                className="w-full py-3 px-4 bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs rounded-xl border border-slate-700 flex items-center justify-between transition shadow"
              >
                <div className="flex items-center gap-2 text-left">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
                  <div>
                    <div>Inventory &amp; Stock List (.CSV)</div>
                    <div className="text-[10px] font-normal text-slate-400">
                      Full 9-column product &amp; stock sheet (re-importable via CSV Import)
                    </div>
                  </div>
                </div>
                <Download className="w-4 h-4 text-slate-400 shrink-0" />
              </button>

              <div className="pt-3 border-t border-slate-800 space-y-2">
                <div className="text-xs font-bold text-teal-300">
                  Import CSV Data into Database
                </div>
                <p className="text-[11px] text-slate-400">
                  Import Products / Inventory CSV or Sales Log CSV directly into IndexedDB and sync to cloud.
                </p>
                <button
                  type="button"
                  onClick={() => setCsvImportType('auto')}
                  className="w-full py-3 px-4 bg-gradient-to-r from-teal-600 to-emerald-600 hover:from-teal-500 hover:to-emerald-500 text-white font-extrabold text-xs rounded-xl shadow flex items-center justify-center gap-2 transition"
                >
                  <Upload className="w-4 h-4" />
                  <span>Import CSV to Database (Products or Bills)</span>
                </button>
              </div>
            </div>
          </div>

          <div className="glass-panel p-6 space-y-4">
            <h3 className="text-base font-bold text-white flex items-center gap-2">
              <HardDrive className="w-5 h-5 text-teal-400" />
              Full Database Backup &amp; Restore
            </h3>
            <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3 text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-slate-400">Last Backup:</span>
                <span className="font-semibold text-teal-300">
                  {lastBackupAt ? formatBillTimestamp(lastBackupAt) : 'Never backed up'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Bills since last backup:</span>
                <span
                  className={`font-bold ${
                    billsSinceBackup >= 10 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {billsSinceBackup}
                </span>
              </div>
            </div>

            <div className="space-y-3 pt-1">
              <button
                onClick={handleExportFullBackup}
                className="w-full py-3 px-4 bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs rounded-xl shadow flex items-center justify-center gap-2 transition"
              >
                <Download className="w-4 h-4" />
                Download Full JSON Backup (All Tables + Counter)
              </button>

              {isCloudConfigured ? (
                <div className="bg-slate-950/80 border border-teal-500/30 rounded-xl p-3.5 space-y-2.5 text-xs">
                  <div className="font-bold text-teal-300 flex items-center justify-between">
                    <span>Cloud Sync (Supabase)</span>
                    <span className="text-[10px] text-slate-400 font-normal">
                      {pendingOutboxCount} pending
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Last synced:{' '}
                    <strong className="text-slate-200">
                      {lastCloudSyncAt ? formatBillTimestamp(lastCloudSyncAt) : 'Not synced yet'}
                    </strong>
                  </div>
                  {syncStatus === 'error' && syncError && (
                    <div className="bg-rose-950/70 border border-rose-500/40 rounded-lg p-2 text-[11px] text-rose-200">
                      <strong>Sync Error:</strong> {syncError}
                    </div>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={handlePullCloudNow}
                      className="py-2 px-2.5 bg-slate-800 hover:bg-slate-700 text-teal-300 font-bold rounded-lg border border-slate-700 transition"
                    >
                      Pull Latest from Cloud
                    </button>
                    <button
                      type="button"
                      onClick={handlePushLocalToCloud}
                      className="py-2 px-2.5 bg-emerald-950/70 hover:bg-emerald-900 text-emerald-300 font-bold rounded-lg border border-emerald-700/60 transition"
                    >
                      Upload Local to Cloud
                    </button>
                  </div>
                  {onFlushCloud && pendingOutboxCount > 0 && (
                    <button
                      type="button"
                      onClick={onFlushCloud}
                      className="w-full py-1.5 bg-amber-950/60 hover:bg-amber-900 text-amber-300 font-bold rounded-lg border border-amber-700/50 transition"
                    >
                      Flush {pendingOutboxCount} Queued Changes Now
                    </button>
                  )}
                </div>
              ) : (
                <div className="bg-amber-950/40 border border-amber-500/40 rounded-xl p-3.5 space-y-1.5 text-[11px] text-amber-200">
                  <div className="font-bold text-amber-300">
                    Cloud Sync Inactive (Local Offline Mode)
                  </div>
                  <p className="text-amber-200/90 leading-relaxed">
                    Data saved or imported here stays only in this browser and will not sync to other devices when you share the link. To enable multi-device sync:
                  </p>
                  <ol className="list-decimal pl-4 space-y-0.5 text-amber-100/90">
                    <li>
                      Add <code>VITE_SUPABASE_URL</code> &amp; <code>VITE_SUPABASE_ANON_KEY</code> in Vercel Environment Variables.
                    </li>
                    <li>
                      <strong>Redeploy</strong> the Vercel app (Vite reads env vars during build).
                    </li>
                    <li>
                      Run <code>supabase/schema.sql</code> once in Supabase SQL Editor.
                    </li>
                  </ol>
                </div>
              )}

              <label className="w-full py-3 px-4 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl border border-slate-700 flex items-center justify-center gap-2 cursor-pointer transition">
                <Upload className="w-4 h-4 text-amber-400" />
                <span>Restore Full Backup from JSON File</span>
                <input type="file" accept=".json" onChange={handleRestoreJSON} className="hidden" />
              </label>

              <div className="pt-4 border-t border-slate-800 space-y-2.5">
                <button
                  onClick={handleResetAllStocksToZero}
                  className="w-full py-2.5 px-3 bg-amber-950/60 hover:bg-amber-900/80 text-amber-300 border border-amber-700/60 font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition"
                >
                  <Ban className="w-4 h-4 text-amber-400" />
                  Reset All Stocks to 0
                </button>

                <button
                  onClick={handleClearAllProducts}
                  className="w-full py-2.5 px-3 bg-rose-950/60 hover:bg-rose-900/80 text-rose-300 border border-rose-800/60 font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition"
                >
                  <Trash2 className="w-4 h-4 text-rose-400" />
                  Clear All Products (Empty Entire Catalog)
                </button>

                <button
                  onClick={async () => {
                    if (
                      confirm(
                        'WARNING: Reset all products, bills, movements, and counter back to original seed defaults?'
                      )
                    ) {
                      await resetDatabaseToDefaults();
                      if (onFlushCloud) await onFlushCloud();
                      showToast('Database reset to seed defaults.');
                    }
                  }}
                  className="w-full py-2.5 px-3 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition"
                >
                  <RefreshCw className="w-4 h-4" />
                  Reset Stall Data to Seed Defaults
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: STALL SETTINGS & PIN */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="glass-panel p-6 space-y-5">
            <div>
              <h3 className="text-base font-bold text-white mb-1 flex items-center gap-2">
                <Store className="w-4 h-4 text-teal-400" />
                Stall &amp; Receipt Branding
              </h3>
              <p className="text-xs text-slate-400">
                Used dynamically in the app header, PDF receipts, thermal prints, and WhatsApp bills.
              </p>
            </div>

            <form onSubmit={handleSaveStallInfo} className="space-y-3 text-xs">
              <div>
                <label className="font-semibold text-slate-300 block mb-1">Stall Name</label>
                <input
                  type="text"
                  value={stallForm.stallName}
                  onChange={(e) => setStallForm({ ...stallForm, stallName: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-300 block mb-1">Event Title</label>
                <input
                  type="text"
                  value={stallForm.eventTitle}
                  onChange={(e) => setStallForm({ ...stallForm, eventTitle: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-300 block mb-1">Location / Venue</label>
                <input
                  type="text"
                  value={stallForm.location}
                  onChange={(e) => setStallForm({ ...stallForm, location: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-300 block mb-1">Header Subtitle</label>
                <input
                  type="text"
                  value={stallForm.headerNote}
                  onChange={(e) => setStallForm({ ...stallForm, headerNote: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="font-semibold text-slate-300 block mb-1">
                  Receipt Footer Note
                </label>
                <input
                  type="text"
                  value={stallForm.footerNote}
                  onChange={(e) => setStallForm({ ...stallForm, footerNote: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-500"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-300 block mb-1">
                  Reflect in Existing Bills
                </label>
                <select
                  value={stallBillScope}
                  onChange={(e) => setStallBillScope(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-500"
                >
                  <option value="matching">
                    Rename matching bills from &quot;{stallInfo?.stallName || 'current stall'}&quot;
                  </option>
                  <option value="all">Apply to ALL existing bills ({bills.length})</option>
                  <option value="none">New bills only (keep past bills unchanged)</option>
                </select>
              </div>

              {stallSaveMsg && (
                <div className="text-xs font-semibold text-emerald-400">{stallSaveMsg}</div>
              )}

              <button
                type="submit"
                className="w-full py-2.5 bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs rounded-xl transition shadow"
              >
                Save Stall Settings
              </button>
            </form>
          </div>

          <div className="glass-panel p-6 space-y-5 h-fit">
            <div>
              <h3 className="text-base font-bold text-white mb-1">Change Admin PIN</h3>
              <p className="text-xs text-slate-400">
                Stored using salted PBKDF2-SHA256 hashing. Auto-locks after 10 minutes of inactivity.
              </p>
            </div>

            <form onSubmit={handleChangePin} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-300 block mb-1">
                  New Security PIN
                </label>
                <input
                  type="password"
                  placeholder="Enter 4 to 8 digit PIN"
                  value={newPin}
                  onChange={(e) => setNewPin(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-500 font-mono"
                />
              </div>

              {pinChangeMsg && (
                <div className="text-xs font-semibold text-emerald-400">{pinChangeMsg}</div>
              )}

              <button
                type="submit"
                className="w-full py-2.5 bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs rounded-xl transition shadow"
              >
                Update PIN
              </button>
            </form>

            {/* Multi-Counter Links */}
            <div className="pt-4 border-t border-slate-800 space-y-2.5">
              <div className="text-xs font-bold text-white">
                Multi-Counter Links (Current: Counter {counterPrefix})
              </div>
              <p className="text-[11px] text-slate-400">
                Share a counter-specific link with each staff member so bill numbers stay unique (e.g. A-1001, B-1001).
              </p>
              <div className="grid grid-cols-2 gap-2 text-xs">
                {['A', 'B', 'C', 'D'].map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={async () => {
                      if (onChangeCounterPrefix && c === counterPrefix) {
                        onChangeCounterPrefix(c);
                      }
                      const url = `${window.location.origin}${window.location.pathname}?counter=${c}`;
                      try {
                        await navigator.clipboard.writeText(url);
                        showToast(`Copied Counter ${c} link: ${url}`);
                      } catch {
                        showToast(`Counter ${c} URL: ${url}`);
                      }
                    }}
                    className={`py-2 px-3 rounded-xl font-bold border transition ${
                      counterPrefix === c
                        ? 'bg-teal-950/80 border-teal-500 text-teal-300'
                        : 'bg-slate-900 border-slate-700 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    Copy Counter {c} Link
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Stock Override Modal (replaces window.prompt) */}
      {overrideModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-teal-500/40 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-700 pb-3">
              <h3 className="text-base font-bold text-white">Override Available Stock</h3>
              <button
                onClick={() => setOverrideModal(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <form onSubmit={handleConfirmOverrideStock} className="space-y-3 text-xs">
              <div className="bg-slate-950/70 border border-slate-800 rounded-xl p-3">
                <div className="font-bold text-white">{overrideModal.product.name}</div>
                <div className="text-slate-400">
                  Current Stock: <strong>{overrideModal.product.currentStock}</strong>
                </div>
              </div>
              <div>
                <label className="text-slate-300 font-bold block mb-1">
                  New Available Stock *
                </label>
                <input
                  type="number"
                  min="0"
                  required
                  autoFocus
                  value={overrideModal.newStock}
                  onChange={(e) =>
                    setOverrideModal({ ...overrideModal, newStock: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white font-bold focus:outline-none focus:border-teal-500"
                />
              </div>
              <div>
                <label className="text-slate-300 font-bold block mb-1">
                  Reason (Logged in Stock Movements) *
                </label>
                <input
                  type="text"
                  required
                  value={overrideModal.reason}
                  onChange={(e) =>
                    setOverrideModal({ ...overrideModal, reason: e.target.value })
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-500"
                />
              </div>
              <div className="flex gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setOverrideModal(null)}
                  className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-teal-600 hover:bg-teal-500 text-white font-bold rounded-xl"
                >
                  Save Override
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add New Product Modal */}
      {showAddModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-center justify-between border-b border-slate-700 pb-3">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-teal-500/20 text-teal-400 rounded-xl border border-teal-500/30">
                  <PackagePlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-white">Add Custom Product to Catalog</h3>
                  <p className="text-xs text-slate-400">
                    Save a new item with price and opening inventory.
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAddModal(false)}
                className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleAddProductSubmit} className="space-y-4">
              <div>
                <label className="text-xs text-slate-300 font-bold block mb-1">
                  Product Description / Name *
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  placeholder="e.g. SPECIAL JACKFRUIT HALWA"
                  value={newProd.name}
                  onChange={(e) => setNewProd({ ...newProd, name: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm text-white focus:outline-none focus:border-teal-500 font-semibold"
                />
              </div>

              <div className="space-y-2">
                <label className="text-xs text-slate-300 font-bold block">Brand / Category *</label>
                <select
                  value={newProd.brand}
                  onChange={(e) => setNewProd({ ...newProd, brand: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs sm:text-sm text-white focus:outline-none focus:border-teal-500 font-semibold cursor-pointer"
                >
                  {dynamicCategories
                    .filter((c) => c !== 'All')
                    .map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  <option value="CUSTOM">+ Custom Brand Name...</option>
                </select>

                {newProd.brand === 'CUSTOM' && (
                  <input
                    type="text"
                    required
                    placeholder="Type custom brand name..."
                    value={newProd.customBrand}
                    onChange={(e) => setNewProd({ ...newProd, customBrand: e.target.value })}
                    className="w-full px-3.5 py-2 bg-slate-950 border border-teal-500 rounded-xl text-xs text-teal-300 focus:outline-none placeholder-slate-500"
                  />
                )}
              </div>

              <div>
                <label className="text-xs text-slate-300 font-bold block mb-1">
                  Weight / Unit Pack *
                </label>
                <input
                  type="text"
                  required
                  value={newProd.weight}
                  onChange={(e) => setNewProd({ ...newProd, weight: e.target.value })}
                  className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-xs sm:text-sm text-white focus:outline-none focus:border-teal-500 font-mono font-semibold"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1">
                    Selling MRP Price (₹) *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    step="any"
                    value={newProd.mrp}
                    onChange={(e) => setNewProd({ ...newProd, mrp: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm font-extrabold text-emerald-400 focus:outline-none focus:border-emerald-500 font-heading"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-300 font-bold block mb-1">
                    Opening Stock Qty *
                  </label>
                  <input
                    type="number"
                    required
                    min="0"
                    value={newProd.openingQty}
                    onChange={(e) => setNewProd({ ...newProd, openingQty: e.target.value })}
                    className="w-full px-3.5 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-sm font-bold text-white focus:outline-none focus:border-teal-500 font-mono"
                  />
                </div>
              </div>

              <div className="pt-2 flex gap-3">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="flex-1 py-2.5 bg-teal-600 hover:bg-teal-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-teal-950 transition flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-4 h-4" />
                  <span>Add Product to Catalog</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Single Product Confirmation Modal */}
      {deleteItemConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-2xl w-full max-w-md p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-rose-500/20 text-rose-400 rounded-xl border border-rose-500/30 shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">Delete Stock Item from Catalog?</h3>
                <p className="text-xs text-slate-400 mt-1">
                  Are you sure you want to permanently remove {deleteItemConfirm.name}?
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setDeleteItemConfirm(null)}
                className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleDeleteProduct(deleteItemConfirm.id)}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-rose-950 transition flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete Stock Item</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Delete Confirmation Modal */}
      {bulkDeleteConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
          <div className="bg-slate-900 border border-rose-500/40 rounded-2xl w-full max-w-lg p-6 shadow-2xl space-y-4">
            <div className="flex items-start gap-3.5">
              <div className="p-3 bg-rose-500/20 text-rose-400 rounded-xl border border-rose-500/30 shrink-0">
                <AlertOctagon className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  Delete {selectedStockIds.length} Stock Items?
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  This permanently removes {selectedStockIds.length} items from the catalog.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-3 pt-2">
              <button
                type="button"
                onClick={() => setBulkDeleteConfirm(false)}
                className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold text-xs rounded-xl transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleBulkDelete}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-xl shadow-lg shadow-rose-950 transition flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete {selectedStockIds.length} Items</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {csvImportType && (
        <CsvImportModal
          defaultType={csvImportType}
          onFlushCloud={onFlushCloud}
          onImportComplete={(msg) => {
            setDraftOverrides({});
            showToast(msg);
          }}
          onClose={() => setCsvImportType(null)}
        />
      )}
    </div>
  );
}
