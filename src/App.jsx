import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import {
  ShoppingCart,
  LayoutDashboard,
  History,
  Settings,
  AlertTriangle,
  Clock,
  Flame,
  Database,
  Cloud,
  CloudOff,
  RefreshCw,
  Share2,
  Check,
  Store,
  Edit3
} from 'lucide-react';
import {
  db,
  DEFAULT_STALL_INFO,
  enqueueSyncOutbox,
  getCounterPrefix,
  setCounterPrefix as persistCounterPrefix
} from './db/db';
import { migrateFromLocalStorage } from './db/migrateFromLocal';
import {
  getAllBillsWithItems,
  createBillAtomic,
  voidBillAtomic,
  updateBillAtomic,
  updateBillsStallMetadata
} from './db/billsRepo';
import { addProduct, deleteProductsByIds } from './db/productsRepo';
import { isCloudConfigured } from './db/supabaseClient';
import {
  pullCloudStateToLocal,
  flushSyncOutbox,
  subscribeCloudRealtime
} from './db/sync';
import { formatDateOnly, formatTimeOnly, getShortWeekday } from './utils/dateUtils';
import { hashPin } from './utils/pinCrypto';

import BillingScreen from './components/BillingScreen';
import DashboardScreen from './components/DashboardScreen';
import ItemSalesScreen from './components/ItemSalesScreen';
import BillHistoryScreen from './components/BillHistoryScreen';
import AdminScreen from './components/AdminScreen';
import StallSwitcherModal from './components/StallSwitcherModal';

export default function App() {
  const [dbReady, setDbReady] = useState(false);
  const [dbError, setDbError] = useState(null);
  const [activeView, setActiveView] = useState('billing');
  const [currentTime, setCurrentTime] = useState(() => new Date());
  const [counterPrefix, setCounterPrefixState] = useState(() => getCounterPrefix());
  const [copiedLink, setCopiedLink] = useState(false);
  const [showStallModal, setShowStallModal] = useState(false);

  const [syncStatus, setSyncStatus] = useState(() =>
    isCloudConfigured
      ? typeof navigator !== 'undefined' && navigator.onLine === false
        ? 'offline'
        : 'syncing'
      : 'local'
  );
  const [syncError, setSyncError] = useState('');
  const syncQueueRef = useRef(Promise.resolve());

  // Deep linking to Sales History search/filter
  const [historySearchQuery, setHistorySearchQuery] = useState('');
  const [historyItemFilter, setHistoryItemFilter] = useState('');
  const [historyDateFilter, setHistoryDateFilter] = useState('');

  useEffect(() => {
    let active = true;
    migrateFromLocalStorage()
      .then(() => {
        if (active) setDbReady(true);
      })
      .catch((err) => {
        console.error('Database initialization failed:', err);
        if (active) setDbError(err?.message || 'Failed to initialize local database');
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const timer = setInterval(() => setCurrentTime(new Date()), 30000);
    return () => clearInterval(timer);
  }, []);

  const runCloudPull = useCallback((skipStartState = false) => {
    const task = syncQueueRef.current.then(async () => {
      if (!isCloudConfigured) return { mode: 'local', ok: false };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setSyncStatus('offline');
        return { mode: 'offline', ok: false };
      }
      if (!skipStartState) {
        setSyncStatus('syncing');
      }
      try {
        const res = await pullCloudStateToLocal();
        setSyncStatus('synced');
        setSyncError('');
        return { ...res, ok: true };
      } catch (err) {
        console.error('Cloud sync failed:', err);
        const msg = err?.message || 'Cloud sync failed';
        setSyncStatus('error');
        setSyncError(msg);
        return { ok: false, error: msg };
      }
    });
    syncQueueRef.current = task.catch(() => {});
    return task;
  }, []);

  const runOutboxFlush = useCallback(() => {
    const task = syncQueueRef.current.then(async () => {
      if (!isCloudConfigured) return { ok: false, localOnly: true, flushed: 0, remaining: 0 };
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        setSyncStatus('offline');
        return { ok: false, offline: true, error: 'Device is offline.' };
      }
      setSyncStatus('syncing');
      try {
        const res = await flushSyncOutbox();
        setSyncStatus('synced');
        setSyncError('');
        return { ...res, ok: true };
      } catch (err) {
        console.error('Outbox flush failed:', err);
        const msg = err?.message || 'Outbox sync error';
        setSyncStatus('error');
        setSyncError(msg);
        return { ok: false, error: msg };
      }
    });
    syncQueueRef.current = task.catch(() => {});
    return task;
  }, []);

  // Initial cloud restore + Realtime subscription + online/offline reconnect sync
  useEffect(() => {
    if (!dbReady || !isCloudConfigured) return undefined;

    Promise.resolve().then(() => runCloudPull(true));
    const unsubscribeRealtime = subscribeCloudRealtime(() => {
      runCloudPull();
    });

    const handleOnline = () => runCloudPull();
    const handleOffline = () => setSyncStatus('offline');

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    const interval = setInterval(async () => {
      const pendingCount = await db.sync_outbox.count();
      if (pendingCount > 0) {
        runOutboxFlush();
      }
    }, 15000);

    return () => {
      unsubscribeRealtime();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      clearInterval(interval);
    };
  }, [dbReady, runCloudPull, runOutboxFlush]);

  // Reactive IndexedDB queries via dexie-react-hooks
  const productsData = useLiveQuery(
    async () => (dbReady ? db.products.orderBy('srNo').toArray() : []),
    [dbReady]
  );
  const billsData = useLiveQuery(
    async () => (dbReady ? getAllBillsWithItems() : []),
    [dbReady]
  );
  const settingsRows = useLiveQuery(
    async () => (dbReady ? db.settings.toArray() : []),
    [dbReady]
  );
  const pendingOutboxCount =
    useLiveQuery(async () => (dbReady ? db.sync_outbox.count() : 0), [dbReady]) ?? 0;

  const products = productsData || [];
  const bills = billsData || [];

  const settingsMap = {};
  (settingsRows || []).forEach((row) => {
    settingsMap[row.key] = row.value;
  });

  const counterKey = `billCounter_${counterPrefix}`;
  const billCounter = parseInt(settingsMap[counterKey] ?? 1001, 10) || 1001;
  const currentBillNo = `${counterPrefix}-${billCounter}`;
  const adminPinHash = settingsMap.adminPinHash || null;
  const stallInfo = settingsMap.stallInfo || DEFAULT_STALL_INFO;
  const savedStalls = Array.isArray(settingsMap.savedStalls) && settingsMap.savedStalls.length > 0
    ? settingsMap.savedStalls
    : [stallInfo];
  const lastBackupAt = settingsMap.lastBackupAt || null;
  const billsAtLastBackup = settingsMap.billsAtLastBackup ?? 0;
  const lastCloudSyncAt = settingsMap.lastCloudSyncAt || null;

  useEffect(() => {
    const titleBase = stallInfo.stallName || 'KRL Consolidates';
    const titleEvent = stallInfo.eventTitle ? ` • ${stallInfo.eventTitle}` : '';
    document.title = `${titleBase}${titleEvent} POS`;
  }, [stallInfo.stallName, stallInfo.eventTitle]);

  const handleChangeCounterPrefix = (nextPrefix) => {
    const clean = persistCounterPrefix(nextPrefix);
    setCounterPrefixState(clean);
  };

  const handleCopyShareLink = async () => {
    try {
      const url = `${window.location.origin}${window.location.pathname}`;
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    } catch {
      // Clipboard may be unavailable in non-HTTPS contexts
    }
  };

  const handleNavigateToHistoryWithItem = useCallback((itemName) => {
    setHistorySearchQuery(itemName);
    setHistoryItemFilter(itemName);
    setHistoryDateFilter('');
    setActiveView('history');
  }, []);

  const handleNavigateToHistoryWithDate = useCallback((saleDate) => {
    setHistorySearchQuery('');
    setHistoryItemFilter('');
    setHistoryDateFilter(saleDate);
    setActiveView('history');
  }, []);

  const handleClearHistorySearch = useCallback(() => {
    setHistorySearchQuery('');
    setHistoryItemFilter('');
    setHistoryDateFilter('');
  }, []);

  const handleCompleteSale = async (newBill) => {
    const saved = await createBillAtomic({
      ...newBill,
      counterPrefix,
      deviceId: `counter-${counterPrefix}`
    });
    runOutboxFlush();
    return saved;
  };

  const handleVoidBill = async (billNo, reason) => {
    const res = await voidBillAtomic(billNo, reason);
    runOutboxFlush();
    return res;
  };

  const handleUpdateBill = async (updatedBill) => {
    const saved = await updateBillAtomic(updatedBill);
    runOutboxFlush();
    return saved;
  };

  const handleAddProduct = async (prodInput) => {
    const created = await addProduct(prodInput);
    runOutboxFlush();
    return created;
  };

  const handleDeleteProduct = async (productId) => {
    await deleteProductsByIds([productId]);
    runOutboxFlush();
  };

  const handleUpdateAdminPin = async (newPin) => {
    const hashed = await hashPin(newPin);
    const updatedAt = new Date().toISOString();
    await db.transaction('rw', [db.settings, db.sync_outbox], async () => {
      await db.settings.put({ key: 'adminPinHash', value: hashed, updatedAt });
      await enqueueSyncOutbox(db, 'upsert_setting', {
        key: 'adminPinHash',
        value: hashed,
        updatedAt
      });
    });
    runOutboxFlush();
  };

  const handleUpdateStallInfo = async (newInfo, billUpdateScope = 'none') => {
    const updatedAt = new Date().toISOString();
    const prevName = stallInfo?.stallName || '';

    const normalizedNext = {
      ...DEFAULT_STALL_INFO,
      ...newInfo,
      stallName: newInfo.stallName?.trim() || 'KRL Consolidates'
    };

    const nextSaved = [
      normalizedNext,
      ...savedStalls.filter(
        (s) =>
          (s.stallName || '').trim().toLowerCase() !==
          normalizedNext.stallName.trim().toLowerCase()
      )
    ];

    await db.transaction('rw', [db.settings, db.sync_outbox], async () => {
      await db.settings.put({ key: 'stallInfo', value: normalizedNext, updatedAt });
      await db.settings.put({ key: 'savedStalls', value: nextSaved, updatedAt });
      await enqueueSyncOutbox(db, 'upsert_setting', {
        key: 'stallInfo',
        value: normalizedNext,
        updatedAt
      });
      await enqueueSyncOutbox(db, 'upsert_setting', {
        key: 'savedStalls',
        value: nextSaved,
        updatedAt
      });
    });

    if (billUpdateScope === 'matching' || billUpdateScope === 'all') {
      await updateBillsStallMetadata(normalizedNext, {
        scope: billUpdateScope,
        previousStallName: prevName
      });
    }

    runOutboxFlush();
  };

  const handleDeleteSavedStall = async (stallNameToDelete) => {
    const updatedAt = new Date().toISOString();
    const nextSaved = savedStalls.filter(
      (s) =>
        (s.stallName || '').trim().toLowerCase() !==
        String(stallNameToDelete || '').trim().toLowerCase()
    );
    await db.transaction('rw', [db.settings, db.sync_outbox], async () => {
      await db.settings.put({ key: 'savedStalls', value: nextSaved, updatedAt });
      await enqueueSyncOutbox(db, 'upsert_setting', {
        key: 'savedStalls',
        value: nextSaved,
        updatedAt
      });
    });
    runOutboxFlush();
  };

  const pendingSetupCount = products.filter((p) => p.needsQtySetup || p.needsPriceSetup).length;

  if (dbError) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="glass-panel max-w-md w-full p-6 border-rose-500/40 text-center space-y-3">
          <AlertTriangle className="w-10 h-10 text-rose-400 mx-auto" />
          <h1 className="text-lg font-bold text-white">Local Database Error</h1>
          <p className="text-xs text-slate-400">{dbError}</p>
        </div>
      </div>
    );
  }

  if (!dbReady) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6">
        <div className="glass-panel p-6 flex items-center gap-3 border-teal-500/30">
          <Database className="w-5 h-5 text-teal-400 animate-pulse" />
          <span className="text-sm font-semibold text-slate-200">
            Initializing POS database &amp; restoring shared sales history...
          </span>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col selection:bg-teal-500 selection:text-white relative overflow-hidden">
      {/* Decorative ambient background glows */}
      <div className="pointer-events-none absolute -top-40 -left-20 w-[500px] h-[500px] bg-teal-500/10 rounded-full blur-[120px]" />
      <div className="pointer-events-none absolute top-1/3 -right-20 w-[450px] h-[450px] bg-emerald-500/10 rounded-full blur-[120px]" />
      <div className="pointer-events-none absolute -bottom-20 left-1/3 w-[500px] h-[500px] bg-amber-500/5 rounded-full blur-[140px]" />

      {/* Top Main Navigation Header */}
      <header className="bg-slate-900/85 border-b border-white/10 sticky top-0 z-40 backdrop-blur-xl shadow-xl shadow-black/20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-3">
          {/* Logo & Title */}
          <div className="flex items-center gap-3">
            <div className="relative group">
              <div className="absolute -inset-0.5 bg-gradient-to-r from-teal-500 to-emerald-500 rounded-2xl blur opacity-50 group-hover:opacity-80 transition duration-300" />
              <div className="relative w-11 h-11 rounded-xl bg-gradient-to-br from-slate-900 to-slate-950 border border-teal-400/40 flex items-center justify-center text-teal-300 font-black text-sm shadow-inner font-heading">
                KRL
              </div>
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => setShowStallModal(true)}
                  className="text-left group flex items-center gap-1.5 hover:text-teal-300 transition"
                  title="Click to switch or rename stall"
                >
                  <h1 className="text-base sm:text-lg font-extrabold text-white group-hover:text-teal-200 tracking-tight font-heading flex items-center gap-1.5">
                    <span>{stallInfo.stallName || 'KRL Consolidates'}</span>
                    <span className="text-teal-400">•</span>
                    <span className="text-slate-300 font-medium text-xs sm:text-sm">
                      Counter {counterPrefix}
                    </span>
                  </h1>
                  <span className="px-2 py-0.5 rounded-lg bg-slate-800/90 group-hover:bg-teal-900/70 border border-slate-700 group-hover:border-teal-500/50 text-[10px] font-bold text-teal-300 flex items-center gap-1 transition">
                    <Edit3 className="w-3 h-3" />
                    <span className="hidden sm:inline">Change Stall</span>
                  </span>
                </button>
                {stallInfo.eventTitle && (
                  <span className="bg-gradient-to-r from-emerald-950/80 to-teal-950/80 text-emerald-300 border border-emerald-500/40 text-[10px] sm:text-[11px] font-semibold px-2.5 py-0.5 rounded-full shadow-sm flex items-center gap-1">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    {stallInfo.eventTitle}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-400 font-medium hidden sm:flex items-center gap-1.5 mt-0.5">
                {stallInfo.location && <span>{stallInfo.location}</span>}
                {stallInfo.location && stallInfo.headerNote && <span className="text-slate-600">•</span>}
                {stallInfo.headerNote && (
                  <span className="text-teal-400/90 font-semibold">{stallInfo.headerNote}</span>
                )}
              </p>
            </div>
          </div>

          {/* Pending Setup Alert Pill */}
          {pendingSetupCount > 0 && (
            <button
              onClick={() => setActiveView('admin')}
              className="bg-amber-950/80 hover:bg-amber-900/90 border border-amber-500/60 text-amber-300 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all shadow-md shadow-amber-950/40 hover:scale-105"
            >
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>{pendingSetupCount} Items Need Review</span>
            </button>
          )}

          {/* Counter Selector, Cloud Sync Status & Clock */}
          <div className="flex items-center gap-2 flex-wrap">
            {/* Counter Switcher */}
            <div
              className="flex items-center gap-1 bg-slate-950/80 border border-white/10 rounded-xl px-2 py-1 text-[11px]"
              title="Each counter gets its own bill number prefix (e.g. A-1001, B-1001) to prevent clashes"
            >
              <span className="text-slate-400 font-semibold">Counter:</span>
              <select
                value={counterPrefix}
                onChange={(e) => handleChangeCounterPrefix(e.target.value)}
                className="bg-transparent text-teal-300 font-extrabold focus:outline-none cursor-pointer"
              >
                {['A', 'B', 'C', 'D', 'E', 'F'].map((c) => (
                  <option key={c} value={c} className="bg-slate-900 text-white">
                    {c}
                  </option>
                ))}
              </select>
            </div>

            {/* Cloud Sync Status Pill */}
            {isCloudConfigured ? (
              <button
                type="button"
                onClick={runCloudPull}
                title={syncError || 'Click to sync with cloud now'}
                className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition ${
                  syncStatus === 'syncing'
                    ? 'bg-teal-950/80 border-teal-500/40 text-teal-300'
                    : syncStatus === 'offline' || syncStatus === 'error'
                    ? 'bg-amber-950/80 border-amber-500/40 text-amber-300'
                    : 'bg-emerald-950/70 border-emerald-500/40 text-emerald-300'
                }`}
              >
                {syncStatus === 'syncing' ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : syncStatus === 'offline' || syncStatus === 'error' ? (
                  <CloudOff className="w-3.5 h-3.5" />
                ) : (
                  <Cloud className="w-3.5 h-3.5" />
                )}
                <span>
                  {syncStatus === 'syncing'
                    ? 'Syncing...'
                    : syncStatus === 'offline'
                    ? `Offline (${pendingOutboxCount} queued)`
                    : syncStatus === 'error'
                    ? `Retry Sync (${pendingOutboxCount})`
                    : pendingOutboxCount > 0
                    ? `Syncing (${pendingOutboxCount})`
                    : 'Cloud Live'}
                </span>
              </button>
            ) : (
              <div
                className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold bg-slate-950/70 border border-slate-800 text-slate-400"
                title="Add VITE_SUPABASE_URL & VITE_SUPABASE_ANON_KEY to enable multi-device cloud sync"
              >
                <Database className="w-3.5 h-3.5 text-teal-400" />
                <span>Local Offline Mode</span>
              </div>
            )}

            {/* Share App Link Button */}
            <button
              type="button"
              onClick={handleCopyShareLink}
              className="hidden md:flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 transition"
              title="Copy link to share with another counter or viewer"
            >
              {copiedLink ? (
                <>
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="text-emerald-400">Link Copied</span>
                </>
              ) : (
                <>
                  <Share2 className="w-3.5 h-3.5 text-teal-400" />
                  <span>Share Link</span>
                </>
              )}
            </button>

            {/* Clock Pill */}
            <div className="hidden xl:flex items-center gap-2 text-xs bg-slate-950/60 border border-white/5 px-3 py-1.5 rounded-xl text-slate-400">
              <Clock className="w-3.5 h-3.5 text-teal-400" />
              <span className="font-medium">
                {getShortWeekday(currentTime)}, {formatDateOnly(currentTime)}
              </span>
              <span className="text-white font-mono font-bold">{formatTimeOnly(currentTime)}</span>
            </div>
          </div>

          {/* Main Navigation Tabs */}
          <nav className="flex items-center gap-1 bg-slate-950/80 p-1.5 rounded-2xl border border-white/10 shadow-inner">
            {[
              { id: 'billing', label: 'Billing Counter', icon: ShoppingCart },
              { id: 'dashboard', label: 'Live Dashboard', icon: LayoutDashboard },
              { id: 'item-sales', label: 'Item Sales Tracker', icon: Flame, isHot: true },
              { id: 'history', label: 'Sales History', icon: History },
              { id: 'admin', label: 'Admin & Stock', icon: Settings }
            ].map((tab) => {
              const Icon = tab.icon;
              const isActive = activeView === tab.id;

              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveView(tab.id)}
                  className={`px-3 py-1.5 sm:px-3.5 sm:py-2 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all duration-200 relative ${
                    isActive
                      ? 'bg-gradient-to-r from-teal-500 to-emerald-600 text-white shadow-lg shadow-teal-500/25 border border-teal-300/40 translate-y-[-1px]'
                      : 'text-slate-400 hover:text-white hover:bg-slate-900/90 hover:scale-[1.02]'
                  }`}
                >
                  <Icon className={`w-4 h-4 shrink-0 ${tab.isHot && !isActive ? 'text-amber-400' : ''}`} />
                  <span className="hidden sm:inline">{tab.label}</span>
                  {tab.isHot && !isActive && (
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400 animate-pulse hidden sm:inline-block" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Cloud Sync Error Banner */}
      {isCloudConfigured && syncStatus === 'error' && syncError && (
        <div className="bg-amber-950/90 border-b border-amber-500/40 px-4 py-2 text-xs text-amber-200">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span className="truncate">
                <strong>Cloud Sync Error:</strong> {syncError} — run{' '}
                <code>supabase/schema.sql</code> in Supabase SQL Editor and check your URL / key.
              </span>
            </div>
            <button
              type="button"
              onClick={() => runCloudPull()}
              className="px-2.5 py-1 rounded-lg bg-amber-600/30 hover:bg-amber-600/50 border border-amber-400/50 text-amber-100 font-bold shrink-0 transition"
            >
              Retry Now
            </button>
          </div>
        </div>
      )}

      {/* Main App Workspace Content */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 sm:p-6">
        {activeView === 'billing' && (
          <BillingScreen
            products={products}
            onAddProduct={handleAddProduct}
            onDeleteProduct={handleDeleteProduct}
            bills={bills}
            onCompleteSale={handleCompleteSale}
            currentBillNo={currentBillNo}
            stallInfo={stallInfo}
            onNavigateToAdmin={() => setActiveView('admin')}
            onNavigateToItemSales={() => setActiveView('item-sales')}
          />
        )}

        {activeView === 'dashboard' && (
          <DashboardScreen
            products={products}
            bills={bills}
            stallInfo={stallInfo}
            savedStalls={savedStalls}
            onNavigateToItemSales={() => setActiveView('item-sales')}
            onNavigateToHistoryWithDate={handleNavigateToHistoryWithDate}
          />
        )}

        {activeView === 'item-sales' && (
          <ItemSalesScreen
            products={products}
            bills={bills}
            stallInfo={stallInfo}
            savedStalls={savedStalls}
            onNavigateToHistoryWithItem={handleNavigateToHistoryWithItem}
          />
        )}

        {activeView === 'history' && (
          <BillHistoryScreen
            key={`${historySearchQuery}|${historyItemFilter}|${historyDateFilter}`}
            bills={bills}
            products={products}
            onVoidBill={handleVoidBill}
            onUpdateBill={handleUpdateBill}
            stallInfo={stallInfo}
            savedStalls={savedStalls}
            initialSearchQuery={historySearchQuery}
            initialItemFilter={historyItemFilter}
            initialDateFilter={historyDateFilter}
            onClearInitialSearch={handleClearHistorySearch}
          />
        )}

        {activeView === 'admin' && (
          <AdminScreen
            products={products}
            bills={bills}
            adminPinHash={adminPinHash}
            onUpdateAdminPin={handleUpdateAdminPin}
            stallInfo={stallInfo}
            onUpdateStallInfo={handleUpdateStallInfo}
            lastBackupAt={lastBackupAt}
            billsAtLastBackup={billsAtLastBackup}
            lastCloudSyncAt={lastCloudSyncAt}
            syncStatus={syncStatus}
            syncError={syncError}
            pendingOutboxCount={pendingOutboxCount}
            onPullFromCloud={runCloudPull}
            onFlushCloud={runOutboxFlush}
            counterPrefix={counterPrefix}
            onChangeCounterPrefix={handleChangeCounterPrefix}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="border-t border-white/5 bg-slate-950/80 backdrop-blur-md py-3.5 text-center text-slate-400 text-xs">
        <div className="max-w-7xl mx-auto px-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Store className="w-3.5 h-3.5 text-teal-400" />
            <span className="font-semibold text-slate-300">
              {stallInfo.stallName || 'KRL Consolidates'}
            </span>
            {(stallInfo.eventTitle || stallInfo.location) && (
              <>
                <span className="text-slate-600">•</span>
                <span className="text-slate-400">
                  {[stallInfo.eventTitle, stallInfo.location].filter(Boolean).join(' · ')}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-3">
            <span className="text-slate-500 hidden md:inline">
              {isCloudConfigured
                ? 'Multi-Counter Cloud Sync + Offline IndexedDB'
                : 'Offline-First IndexedDB POS & Live Inventory'}
            </span>
            <div className="flex items-center gap-2 px-2.5 py-1 rounded-full bg-emerald-950/50 border border-emerald-500/30 text-emerald-400 text-[11px] font-medium">
              <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              <span className="font-mono">{bills.length} Bills Stored</span>
            </div>
          </div>
        </div>
      </footer>

      {showStallModal && (
        <StallSwitcherModal
          stallInfo={stallInfo}
          savedStalls={savedStalls}
          billsCount={bills.length}
          onSaveStall={handleUpdateStallInfo}
          onDeleteSavedStall={handleDeleteSavedStall}
          onClose={() => setShowStallModal(false)}
        />
      )}
    </div>
  );
}
