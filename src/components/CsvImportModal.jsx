import React, { useState, useMemo } from 'react';
import {
  X,
  Upload,
  FileSpreadsheet,
  AlertCircle,
  CheckCircle2,
  Package,
  Receipt,
  Cloud,
  CloudOff
} from 'lucide-react';
import {
  parseProductsCSV,
  parseBillsCSV,
  parseExportedCSV
} from '../utils/csvImporter';
import { importProductsToDatabase, importBillsToDatabase } from '../db/importRepo';
import { isCloudConfigured } from '../db/supabaseClient';

export default function CsvImportModal({
  defaultType = 'auto',
  onImportComplete,
  onFlushCloud,
  onClose
}) {
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [productMode, setProductMode] = useState('merge'); // 'merge' | 'replace'
  const [billDupStrategy, setBillDupStrategy] = useState('skip'); // 'skip' | 'rename'
  const [deductStockOnBills, setDeductStockOnBills] = useState(false);
  const [isImporting, setIsImporting] = useState(false);
  const [importError, setImportError] = useState('');

  const handleFileSelected = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileName(file.name);
    setImportError('');

    const reader = new FileReader();
    reader.onload = (ev) => {
      setRawText(String(ev.target?.result || ''));
    };
    reader.readAsText(file);
  };

  const parsed = useMemo(() => {
    if (!rawText.trim()) return { type: null, records: [], errors: [] };
    if (defaultType === 'products') return parseProductsCSV(rawText);
    if (defaultType === 'bills') return parseBillsCSV(rawText);
    return parseExportedCSV(rawText);
  }, [rawText, defaultType]);

  const activeType = parsed.type || (defaultType !== 'auto' ? defaultType : null);
  const isRejected = Boolean(rawText.trim()) && parsed.records.length === 0 && parsed.errors.length > 0;

  const handleImportSubmit = async () => {
    if (!parsed.type || parsed.records.length === 0 || isImporting) return;
    setIsImporting(true);
    setImportError('');

    try {
      let summaryMsg = '';
      if (parsed.type === 'products') {
        const res = await importProductsToDatabase(parsed.records, { mode: productMode });
        summaryMsg = `CSV imported into database: ${res.addedCount} added, ${res.updatedCount} updated (${res.totalCount} total products processed).`;
      } else {
        const res = await importBillsToDatabase(parsed.records, {
          duplicateStrategy: billDupStrategy,
          deductStock: deductStockOnBills
        });
        summaryMsg = `Sales CSV imported into database: ${res.importedCount} bills added${
          res.skippedCount > 0 ? `, ${res.skippedCount} duplicate bills skipped` : ''
        }.`;
      }

      if (isCloudConfigured && onFlushCloud) {
        const flushRes = await onFlushCloud();
        if (flushRes && flushRes.ok === false) {
          setRawText('');
          setFileName('');
          setImportError(
            `${summaryMsg} However, cloud push failed (${
              flushRes.error || 'Supabase sync error'
            }). Check Supabase setup/network and click "Flush Queued Changes Now" under Admin → Export & Backup.`
          );
          if (onImportComplete) {
            onImportComplete(`${summaryMsg} (Saved locally; cloud sync pending)`);
          }
          return;
        }
        summaryMsg += ' Synced to cloud for all devices!';
      } else if (!isCloudConfigured) {
        summaryMsg +=
          ' Saved to this browser only (Local Offline Mode — other devices will not see this until Supabase is connected & redeployed).';
      }

      if (onImportComplete) {
        onImportComplete(summaryMsg);
      }
      onClose();
    } catch (err) {
      setImportError(err?.message || 'Failed to import CSV into database.');
    } finally {
      setIsImporting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
      <div className="bg-slate-900 border border-teal-500/40 rounded-2xl w-full max-w-3xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-800/90 border-b border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-teal-500/20 text-teal-300 rounded-xl border border-teal-500/30">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white font-heading">
                Import Exported CSV into Database
              </h3>
              <p className="text-xs text-slate-400">
                Upload a website-exported Inventory CSV (9 columns) or Sales Log CSV (15 columns).
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-slate-400 hover:text-white rounded-lg hover:bg-slate-700 transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-4 flex-1 text-xs">
          {/* File Upload */}
          <div>
            <label className="w-full py-3.5 px-4 bg-slate-950/80 hover:bg-slate-950 border-2 border-dashed border-teal-500/40 hover:border-teal-400 rounded-xl flex items-center justify-center gap-2 cursor-pointer transition">
              <Upload className="w-4 h-4 text-teal-400" />
              <span className="font-bold text-slate-200">
                {fileName
                  ? `Selected: ${fileName}`
                  : 'Choose a website-exported .CSV file from your device...'}
              </span>
              <input type="file" accept=".csv,text/csv" onChange={handleFileSelected} className="hidden" />
            </label>
          </div>

          {/* Cloud Sync Connectivity Banner */}
          {isCloudConfigured ? (
            <div className="bg-emerald-950/40 border border-emerald-500/30 rounded-xl px-3.5 py-2.5 text-emerald-200 flex items-center gap-2 text-[11px]">
              <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                <strong>Cloud Live Enabled:</strong> Imported records will automatically sync to Supabase so anyone opening your shared link sees them.
              </span>
            </div>
          ) : (
            <div className="bg-amber-950/50 border border-amber-500/40 rounded-xl px-3.5 py-2.5 text-amber-200 flex items-start gap-2 text-[11px]">
              <CloudOff className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div>
                <strong>Local Offline Mode Active:</strong> Data imported right now is stored only in{' '}
                <em>this browser</em> and will <strong>not</strong> appear on other devices when you share the link. To enable cross-device sync, add{' '}
                <code className="text-amber-300">VITE_SUPABASE_URL</code> &amp;{' '}
                <code className="text-amber-300">VITE_SUPABASE_ANON_KEY</code> in Vercel, trigger a{' '}
                <strong>Redeploy</strong>, and run <code className="text-amber-300">supabase/schema.sql</code> in Supabase.
              </div>
            </div>
          )}

          {/* Read-only Detected Format Indicator */}
          <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/60 border border-slate-800 rounded-xl p-3">
            <span className="font-bold text-slate-300">CSV Format Check:</span>
            {parsed.type === 'products' ? (
              <span className="px-3 py-1 rounded-lg font-bold bg-teal-600/20 text-teal-300 border border-teal-500/40 flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5" />
                <span>Website Inventory CSV (9 columns)</span>
              </span>
            ) : parsed.type === 'bills' ? (
              <span className="px-3 py-1 rounded-lg font-bold bg-teal-600/20 text-teal-300 border border-teal-500/40 flex items-center gap-1.5">
                <Receipt className="w-3.5 h-3.5" />
                <span>Website Sales Log CSV (15 columns)</span>
              </span>
            ) : isRejected ? (
              <span className="px-3 py-1 rounded-lg font-bold bg-rose-950/70 text-rose-300 border border-rose-500/50">
                Unsupported CSV Format
              </span>
            ) : (
              <span className="text-slate-400">
                {defaultType === 'products'
                  ? 'Requires 9-column website Inventory CSV export'
                  : defaultType === 'bills'
                  ? 'Requires 15-column website Sales Log CSV export'
                  : 'Auto-detects 9-column Inventory or 15-column Sales Log CSV'}
              </span>
            )}
          </div>

          {/* Import Options (shown when type is known and not rejected) */}
          {!isRejected && activeType === 'products' && (
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2">
              <div className="font-bold text-slate-300">Product Import Mode</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label
                  className={`p-2.5 rounded-xl border cursor-pointer flex items-start gap-2 ${
                    productMode === 'merge'
                      ? 'bg-teal-950/50 border-teal-500/60 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="productMode"
                    checked={productMode === 'merge'}
                    onChange={() => setProductMode('merge')}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold">Add &amp; Update Matching (Safe)</div>
                    <div className="text-[11px] text-slate-400">
                      Updates existing items (matching ID or Name+Weight) and adds new rows.
                    </div>
                  </div>
                </label>

                <label
                  className={`p-2.5 rounded-xl border cursor-pointer flex items-start gap-2 ${
                    productMode === 'replace'
                      ? 'bg-rose-950/40 border-rose-500/60 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300'
                  }`}
                >
                  <input
                    type="radio"
                    name="productMode"
                    checked={productMode === 'replace'}
                    onChange={() => setProductMode('replace')}
                    className="mt-0.5"
                  />
                  <div>
                    <div className="font-bold text-rose-300">Replace Entire Catalog</div>
                    <div className="text-[11px] text-slate-400">
                      Clears existing catalog products first, then inserts all CSV rows.
                    </div>
                  </div>
                </label>
              </div>
            </div>
          )}

          {!isRejected && activeType === 'bills' && (
            <div className="bg-slate-950/60 border border-slate-800 rounded-xl p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-bold text-slate-300">Duplicate Bill Numbers:</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setBillDupStrategy('skip')}
                    className={`px-2.5 py-1 rounded-lg font-bold border ${
                      billDupStrategy === 'skip'
                        ? 'bg-teal-600 text-white border-teal-400'
                        : 'bg-slate-900 text-slate-400 border-slate-700'
                    }`}
                  >
                    Skip Existing Bill #
                  </button>
                  <button
                    type="button"
                    onClick={() => setBillDupStrategy('rename')}
                    className={`px-2.5 py-1 rounded-lg font-bold border ${
                      billDupStrategy === 'rename'
                        ? 'bg-teal-600 text-white border-teal-400'
                        : 'bg-slate-900 text-slate-400 border-slate-700'
                    }`}
                  >
                    Rename &amp; Import All
                  </button>
                </div>
              </div>

              <label className="flex items-center gap-2 text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={deductStockOnBills}
                  onChange={(e) => setDeductStockOnBills(e.target.checked)}
                  className="rounded border-slate-700 bg-slate-900 text-teal-500"
                />
                <span>
                  Also deduct sold items from current product stock (leave unchecked when importing historical backups)
                </span>
              </label>
            </div>
          )}

          {/* Errors / Warnings */}
          {importError && (
            <div className="bg-rose-950/80 border border-rose-500/60 rounded-xl p-3 text-rose-200 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{importError}</span>
            </div>
          )}

          {rawText && parsed.errors.length > 0 && (
            <div
              className={`rounded-xl p-3 space-y-1 border ${
                isRejected
                  ? 'bg-rose-950/70 border-rose-500/60 text-rose-200'
                  : 'bg-amber-950/60 border-amber-500/50 text-amber-200'
              }`}
            >
              <div className="font-bold flex items-center gap-1.5">
                <AlertCircle
                  className={`w-4 h-4 ${isRejected ? 'text-rose-400' : 'text-amber-400'}`}
                />
                <span>
                  {isRejected
                    ? 'CSV Rejected'
                    : `CSV Warnings (${parsed.errors.length})`}
                </span>
              </div>
              <ul className="list-disc pl-5 text-[11px] space-y-0.5 max-h-24 overflow-y-auto">
                {parsed.errors.map((err, i) => (
                  <li key={i}>{err}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Live Preview */}
          {parsed.records.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-bold text-emerald-400 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" />
                  Ready to import {parsed.records.length}{' '}
                  {parsed.type === 'products' ? 'products' : 'bills'} (showing first{' '}
                  {Math.min(8, parsed.records.length)})
                </span>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-x-auto">
                {parsed.type === 'products' ? (
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-900 text-slate-300 uppercase border-b border-slate-800">
                      <tr>
                        <th className="py-2 px-3">Product Name</th>
                        <th className="py-2 px-3">Brand</th>
                        <th className="py-2 px-3">Weight</th>
                        <th className="py-2 px-3 text-right">MRP</th>
                        <th className="py-2 px-3 text-right">Opening</th>
                        <th className="py-2 px-3 text-right">Stock</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {parsed.records.slice(0, 8).map((p, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 px-3 font-bold text-white">{p.name}</td>
                          <td className="py-1.5 px-3 text-teal-300">{p.brand}</td>
                          <td className="py-1.5 px-3 font-mono text-slate-300">{p.weight}</td>
                          <td className="py-1.5 px-3 text-right text-emerald-400 font-bold">
                            ₹{p.mrp}
                          </td>
                          <td className="py-1.5 px-3 text-right text-slate-300">{p.openingQty}</td>
                          <td className="py-1.5 px-3 text-right font-bold text-white">
                            {p.currentStock}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-left border-collapse">
                    <thead className="bg-slate-900 text-slate-300 uppercase border-b border-slate-800">
                      <tr>
                        <th className="py-2 px-3">Bill No</th>
                        <th className="py-2 px-3">Date &amp; Day</th>
                        <th className="py-2 px-3">Stall</th>
                        <th className="py-2 px-3">Mode</th>
                        <th className="py-2 px-3 text-center">Items</th>
                        <th className="py-2 px-3 text-right">Total</th>
                        <th className="py-2 px-3 text-center">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/60">
                      {parsed.records.slice(0, 8).map((b, idx) => (
                        <tr key={idx}>
                          <td className="py-1.5 px-3 font-mono font-bold text-teal-300">
                            {b.billNo}
                          </td>
                          <td className="py-1.5 px-3 text-slate-300">
                            {b.saleDate} ({b.weekday})
                          </td>
                          <td className="py-1.5 px-3 text-slate-300">{b.stallName || '-'}</td>
                          <td className="py-1.5 px-3 text-slate-300">{b.paymentMode}</td>
                          <td className="py-1.5 px-3 text-center text-white">
                            {b.items.reduce((s, i) => s + i.qty, 0)}
                          </td>
                          <td className="py-1.5 px-3 text-right font-bold text-emerald-400">
                            ₹{b.grandTotal}
                          </td>
                          <td className="py-1.5 px-3 text-center uppercase">{b.status}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-6 py-4 bg-slate-800/90 border-t border-slate-700 flex items-center justify-end gap-3 text-xs">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl border border-slate-700 transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!parsed.type || parsed.records.length === 0 || isImporting}
            onClick={handleImportSubmit}
            className="px-5 py-2.5 bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 text-white font-extrabold rounded-xl shadow-lg flex items-center gap-1.5 transition disabled:opacity-50"
          >
            <Upload className="w-4 h-4" />
            <span>
              {isImporting
                ? 'Importing...'
                : parsed.records.length > 0
                ? `Import ${parsed.records.length} ${
                    parsed.type === 'products' ? 'Products' : 'Bills'
                  } to Database`
                : 'Select a Valid Exported CSV'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
