import React, { useState } from 'react';
import { X, Store, Plus, Check, Sparkles, Trash2 } from 'lucide-react';

export default function StallSwitcherModal({
  stallInfo,
  savedStalls = [],
  billsCount = 0,
  onSaveStall,
  onDeleteSavedStall,
  onClose
}) {
  const [form, setForm] = useState(() => ({
    stallName: stallInfo?.stallName || '',
    eventTitle: stallInfo?.eventTitle || '',
    location: stallInfo?.location || '',
    headerNote: stallInfo?.headerNote || '',
    footerNote: stallInfo?.footerNote || 'Thank you! Visit again.'
  }));

  // 'none' | 'matching' | 'all'
  const [billUpdateScope, setBillUpdateScope] = useState('matching');
  const [isSaving, setIsSaving] = useState(false);

  const handlePickPreset = (preset) => {
    setForm({
      stallName: preset.stallName || '',
      eventTitle: preset.eventTitle || '',
      location: preset.location || '',
      headerNote: preset.headerNote || '',
      footerNote: preset.footerNote || 'Thank you! Visit again.'
    });
    const isSameAsCurrent =
      (preset.stallName || '').trim().toLowerCase() ===
      (stallInfo?.stallName || '').trim().toLowerCase();
    setBillUpdateScope(isSameAsCurrent ? 'matching' : 'none');
  };

  const handleCreateBlankStall = () => {
    setForm({
      stallName: '',
      eventTitle: '',
      location: '',
      headerNote: 'Food & Gourmet Products Counter',
      footerNote: 'Thank you! Visit again.'
    });
    setBillUpdateScope('none');
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!form.stallName.trim() || isSaving) return;

    setIsSaving(true);
    try {
      const nextInfo = {
        stallName: form.stallName.trim(),
        eventTitle: form.eventTitle.trim(),
        location: form.location.trim(),
        headerNote: form.headerNote.trim(),
        footerNote: form.footerNote.trim() || 'Thank you! Visit again.'
      };
      await onSaveStall(nextInfo, billUpdateScope);
      onClose();
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fadeIn">
      <div className="bg-slate-900 border border-teal-500/40 rounded-2xl w-full max-w-xl overflow-hidden shadow-2xl flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-6 py-4 bg-slate-800/90 border-b border-slate-700 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-teal-500/20 text-teal-300 rounded-xl border border-teal-500/30">
              <Store className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white font-heading">
                Switch or Rename Stall
              </h3>
              <p className="text-xs text-slate-400">
                Change stall branding anytime for new bills and optionally update existing bills.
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
        <form onSubmit={handleSubmit} className="p-6 overflow-y-auto space-y-5 flex-1 text-xs">
          {/* Saved Stalls Switcher */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-bold text-slate-300 uppercase tracking-wider text-[11px]">
                Saved Stalls ({savedStalls.length})
              </span>
              <button
                type="button"
                onClick={handleCreateBlankStall}
                className="px-2.5 py-1 bg-teal-950/80 hover:bg-teal-900 text-teal-300 border border-teal-500/40 rounded-lg font-bold flex items-center gap-1 transition"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>New Stall</span>
              </button>
            </div>

            {savedStalls.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {savedStalls.map((preset, idx) => {
                  const isActive =
                    (preset.stallName || '').trim().toLowerCase() ===
                    (form.stallName || '').trim().toLowerCase();
                  return (
                    <div
                      key={`${preset.stallName}-${idx}`}
                      className={`inline-flex items-center rounded-xl border transition ${
                        isActive
                          ? 'bg-teal-600/30 border-teal-400 text-white'
                          : 'bg-slate-950/80 border-slate-700 text-slate-300 hover:border-teal-500/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handlePickPreset(preset)}
                        className="px-3 py-1.5 font-bold flex items-center gap-1.5 text-left"
                      >
                        {isActive && <Check className="w-3.5 h-3.5 text-teal-300" />}
                        <span>{preset.stallName}</span>
                      </button>
                      {savedStalls.length > 1 && onDeleteSavedStall && (
                        <button
                          type="button"
                          onClick={() => onDeleteSavedStall(preset.stallName)}
                          className="pr-2 pl-1 py-1.5 text-slate-500 hover:text-rose-400 transition"
                          title={`Remove "${preset.stallName}" preset`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Stall Form Fields */}
          <div className="space-y-3 bg-slate-950/60 border border-slate-800 rounded-xl p-4">
            <div>
              <label className="font-bold text-slate-200 block mb-1">
                Stall Name * <span className="text-slate-500 font-normal">(Shown on header &amp; all bills)</span>
              </label>
              <input
                type="text"
                required
                autoFocus
                placeholder="e.g. Malabar Snacks Stall"
                value={form.stallName}
                onChange={(e) => setForm({ ...form, stallName: e.target.value })}
                className="w-full px-3.5 py-2.5 bg-slate-900 border border-slate-700 rounded-xl text-sm font-bold text-white focus:outline-none focus:border-teal-400"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-slate-300 block mb-1">
                  Event / Fair Name <span className="text-slate-500">(Optional)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Onam Fair 2026"
                  value={form.eventTitle}
                  onChange={(e) => setForm({ ...form, eventTitle: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-400"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-300 block mb-1">
                  Location / Venue <span className="text-slate-500">(Optional)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Town Hall Ground"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-400"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="font-semibold text-slate-300 block mb-1">
                  Header Subtitle <span className="text-slate-500">(Optional)</span>
                </label>
                <input
                  type="text"
                  placeholder="e.g. Fast Billing Counter"
                  value={form.headerNote}
                  onChange={(e) => setForm({ ...form, headerNote: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-400"
                />
              </div>

              <div>
                <label className="font-semibold text-slate-300 block mb-1">
                  Receipt Footer Note
                </label>
                <input
                  type="text"
                  placeholder="Thank you! Visit again."
                  value={form.footerNote}
                  onChange={(e) => setForm({ ...form, footerNote: e.target.value })}
                  className="w-full px-3 py-2 bg-slate-900 border border-slate-700 rounded-xl text-white focus:outline-none focus:border-teal-400"
                />
              </div>
            </div>
          </div>

          {/* Reflect changes in bills */}
          {billsCount > 0 && (
            <div className="bg-teal-950/30 border border-teal-500/30 rounded-xl p-4 space-y-2.5">
              <div className="font-bold text-teal-300 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                <span>Reflect Stall Name in Existing Bills ({billsCount} total bills)</span>
              </div>
              <div className="space-y-1.5">
                {[
                  {
                    id: 'matching',
                    title: `Rename existing bills from "${stallInfo?.stallName || 'current stall'}"`,
                    desc: 'Updates bills from the current stall (recommended when correcting/renaming this stall).'
                  },
                  {
                    id: 'all',
                    title: 'Apply this stall name to ALL existing bills',
                    desc: 'Updates every bill in Sales History, PDFs, and thermal prints to this stall name.'
                  },
                  {
                    id: 'none',
                    title: 'New bills only (keep past bills with their original stall name)',
                    desc: 'Recommended when starting a separate stall while keeping old stalls labeled in history.'
                  }
                ].map((opt) => (
                  <label
                    key={opt.id}
                    className={`flex items-start gap-2.5 p-2.5 rounded-xl border cursor-pointer transition ${
                      billUpdateScope === opt.id
                        ? 'bg-teal-950/60 border-teal-400/60 text-white'
                        : 'bg-slate-950/50 border-slate-800 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <input
                      type="radio"
                      name="billUpdateScope"
                      checked={billUpdateScope === opt.id}
                      onChange={() => setBillUpdateScope(opt.id)}
                      className="mt-0.5 text-teal-500 focus:ring-0"
                    />
                    <div>
                      <div className="font-bold">{opt.title}</div>
                      <div className="text-[11px] text-slate-400">{opt.desc}</div>
                    </div>
                  </label>
                ))}
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold rounded-xl transition"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={isSaving}
              className="flex-1 py-2.5 bg-gradient-to-r from-teal-500 to-emerald-600 hover:from-teal-400 hover:to-emerald-500 text-white font-extrabold rounded-xl shadow-lg transition disabled:opacity-60"
            >
              {isSaving ? 'Saving...' : 'Save & Apply Stall Name'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
