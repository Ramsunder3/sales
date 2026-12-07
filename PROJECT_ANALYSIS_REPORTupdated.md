# Project Analysis Report: KRL Consolidates POS (`sales-web`)

**Workspace:** `/home/ramsunder/Documents/sales/sales`  
**Analysis Date:** 2026-12-07 (revised with new feature plan)  
**Application Domain:** Event / Stall Point-of-Sale (POS), Live Inventory, Receipting & Sales Analytics Web App (`KRL Consolidates • Nanma Onanilavu - 2026`)

> **Revision note:** Sections 1–7 are the original analysis (lightly updated). **Section 8 (New Features), Section 9 (Database Design), Section 10 (Additional Refinements) and Section 11 (Roadmap)** are new. The new sections are a design plan derived from this report; code line references should be re-checked against the repo when implementing.

---

## 1. Executive Summary

`sales-web` is a single-page React 19 + Vite 8 + Tailwind CSS v4 application designed as an offline-capable, browser-persisted Point-of-Sale and inventory counter system. It supports fast product search and cart checkout, live stock deduction, thermal/PDF receipt generation, WhatsApp bill sharing, bill editing/voiding with inventory reconciliation, day-by-day and item-level analytics, CSV/JSON export, and a PIN-gated admin console.

The UI and feature coverage are rich for single-device stall operations, and the production build succeeds (`0` lint errors, `vite build` passes). Static analysis found **one critical runtime bug** (`handleRemoveItem` missing in `BillingScreen.jsx`), **several data-integrity gaps** (incomplete JSON restore, stock recalculation filter mismatch, `stallInfo` override), **28 `oxlint` warnings**, unused Vite template leftovers and zero automated tests.

**Planned direction:** (a) replace relative "Today / Yesterday" labels with real **date + weekday** labels everywhere, (b) add a complete, searchable **Sales History** of every sale to date, and (c) move persistence from `localStorage` to a real **database** (IndexedDB on-device first, with optional server sync) so history is durable, queryable and safe to grow.

---

## 2. Technology Stack & Tooling

| Layer | Technology / Package | Version (`package.json`) | Notes |
| --- | --- | --- | --- |
| UI Framework | `react`, `react-dom` | `^19.2.8` | Uses `StrictMode`, functional components, hooks |
| Build Tool | `vite`, `@vitejs/plugin-react` | `^8.2.0`, `^6.0.4` | Fast bundling; single large main chunk |
| Styling | `tailwindcss`, `@tailwindcss/vite` | `^4.3.5` | Custom dark glassmorphism theme in `src/index.css` |
| Icons & UX | `lucide-react`, `canvas-confetti` | `^1.33.0`, `^1.9.4` | Confetti on completed checkout |
| PDF Generation | `jspdf`, `jspdf-autotable` | `^4.2.1`, `^5.0.8` | 80mm roll-format PDF receipts |
| Linting | `oxlint` | `^1.75.0` | `.oxlintrc.json` (`react`, `oxc` plugins) |
| Persistence (current) | Browser `localStorage` | — | No backend, no database |
| Persistence (planned) | IndexedDB via `dexie` (+ optional `better-sqlite3`/Postgres server) | see §9 | Durable, indexed, queryable |
| Testing | *None configured* | — | Recommend `vitest` (see §10) |

---

## 3. Architecture & File Inventory

The codebase comprises **17 active source files** (~8,144 lines across `src/`) under a lifted-state architecture centered in `src/App.jsx`:

```text
src/
├── main.jsx                       # React 19 root mount
├── App.jsx                        # Top-level state (products, bills, currentBillNo, adminPin, stallInfo), tab routing & stock handlers
├── index.css                      # Tailwind v4 import, glassmorphism utilities, thermal @media print styles
├── App.css                        # Unused Vite starter CSS (184 lines)
├── data/
│   └── seedData.js                # 56 pre-configured FMCG/food SKUs (PROD-01..PROD-56) & 13 brand categories
├── utils/
│   ├── storage.js                 # localStorage CRUD, bill counter (BILL-1001+), PIN & stall info defaults
│   ├── itemSalesAnalyzer.js       # Bill line-item matching, date filtering, velocity/depletion metrics, live feed
│   ├── pdfGenerator.js            # 80mm jsPDF receipt builder + Web Share API / desktop download flow
│   ├── whatsapp.js                # Phone normalization (+91) & WhatsApp text receipt launcher
│   └── exportUtils.js             # CSV exports (inventory, bills, item sales) & full JSON backup export
└── components/
    ├── BillingScreen.jsx          # Counter catalog, cart, custom total/discount, cash change calc, checkout, add/delete item
    ├── DashboardScreen.jsx        # KPIs, "Sales of Each Day" cards/table, payment split, top 5, live inventory table
    ├── ItemSalesScreen.jsx        # Item-level sales table/cards/live-stream views & CSV report export
    ├── ItemSalesDetailModal.jsx   # Per-item breakdown modal
    ├── BillHistoryScreen.jsx      # Bill search, expandable line items, edit/void/print/share
    ├── EditBillModal.jsx          # Edit mistyped bills with real-time stock headroom & delta preview
    ├── PrintReceiptModal.jsx      # 80mm thermal receipt preview & print/PDF/WhatsApp actions
    └── AdminScreen.jsx            # PIN gate, yesterday's adjustment, inventory batch actions, backup/reset, PIN settings
```

### State & Data Flow (current)
1. **Source of Truth:** `src/App.jsx` (lines 18–22) initializes `products`, `bills`, `currentBillNo`, `adminPin`, `stallInfo` synchronously from `localStorage` via `src/utils/storage.js`.
2. **Checkout (`handleCompleteSale`):** Deducts quantities from `products`, prepends the bill to `bills`, persists both, increments `malayalee_club_bill_counter_v1` (`App.jsx`, 62–82).
3. **Voiding (`handleVoidBill`):** Matches line items to catalog products (by `id`, `srNo`, or normalized `name + weight`), restores stock, sets `bill.status = 'void'` (`App.jsx`, 85–114).
4. **Editing (`handleUpdateBill`):** Computes `stockDelta = origQty - newQty`, updates `currentStock` (clamped `>= 0`), saves with `isEdited: true`, `editedAt`, `editReason` (`App.jsx`, 117–157).

---

## 4. Feature & Module Breakdown

### 4.1 Billing Counter (`BillingScreen.jsx`)
- Search by name, brand, weight, `srNo` plus category pills (`CATEGORIES`).
- Per-product MRP, stock badges (`OUT OF STOCK`, `<= 5` low, `In Stock`), live units sold from non-void bills + `alreadySoldYesterday`.
- Inline rate override, quantity controls, extra discount, **Custom Total (₹)**, payment modes (`Cash`, `UPI`, `Card`), cash received / change calculator.
- Inline **Add New Item** modal and catalog delete confirmation.
- Checkout: Share PDF Receipt (Web Share API / desktop download + WhatsApp Web), WhatsApp Text, Download PDF, Print Thermal Receipt.

### 4.2 Analytics & Reporting (`DashboardScreen.jsx`, `ItemSalesScreen.jsx`, `itemSalesAnalyzer.js`)
- **Live Dashboard:** date filter (`All Days`, `Today`, `Yesterday`, or click a day card/row), KPIs, **Sales of Each Day** (cards & table, peak-day bar, average ticket, payment split, top seller), Payment Breakdown, Top 5, Live Stock table.
- **Item Sales Analyzer:** aggregates catalog and non-catalog (`EXTRA-...`) items, velocity classes (`fast_selling`, `active`, `low_stock`, `out_of_stock`, `no_sales`), hourly distribution, payment split per SKU, Table / Card / Live Stream views, CSV export.
- **Item Inspector (`ItemSalesDetailModal.jsx`):** SKU metrics, payment splits, every bill containing the item.

### 4.3 Bill History & Editing (`BillHistoryScreen.jsx`, `EditBillModal.jsx`)
- Scoped search (`All Fields`, `Items in Bills`, `Bill No`), product picker, date/status filters (`Active`, `Edited`, `Voided`), sorting, expandable line-item drawers.
- Item Search Intelligence banner (matched bills, units, revenue).
- Bill editor computes `maxStock = currentStock + origQty`, previews stock deltas before saving.

### 4.4 Admin & Data Management (`AdminScreen.jsx`)
- PIN gate (default `1234`), PIN change.
- **Yesterday's Stock Adjustment:** batch-edits `mrp`, `openingQty`, `alreadySoldYesterday`; recalculates `currentStock = max(0, opening - soldYesterday - soldToday)`.
- **Inventory & MRP Edit:** filterable table, Zero Stock, Override Stock (`window.prompt`), Delete.
- **Export & Backup:** Inventory CSV, Sales Log CSV, Full JSON Backup; JSON restore and destructive reset.

---

## 5. Key Issues, Bugs & Risks Identified

### High Priority (Functional Bugs)
1. **`ReferenceError` on cart item removal** (`BillingScreen.jsx` lines 253, 698): `handleRemoveItem(productId)` is called but never defined. Trash icon / clearing quantity crashes the UI.
2. **Incomplete JSON restore** (`AdminScreen.jsx` 329–349): export writes `{ products, bills, stallInfo }`, but `handleRestoreJSON` only restores `products`; `bills`, `stallInfo` and `BILL_COUNTER` are ignored.
3. **Stock recalculation status mismatch** (`AdminScreen.jsx` line 129): counts only `b.status === 'active'` and sums across *all* dates, while `DashboardScreen.jsx` (35) and `itemSalesAnalyzer.js` (79) use `b.status !== 'void'`. Bills without `status` are excluded in Admin math.

### Medium Priority (Data Integrity & UX Gaps)
4. **Custom brand filter gap:** `CUSTOM` brand products (`BillingScreen.jsx` 81–83, `AdminScreen.jsx` 181–183) can't be filtered because filters read static `CATEGORIES` (`seedData.js` 70–84).
5. **Hardcoded branding & unused `stallInfo`:** `pdfGenerator.js` (5–29) and `PrintReceiptModal.jsx` (50–58) hardcode name/event/address/date `15-11-2026`; filename typo `KRLConsloidates_Receipt.pdf` (line 133 vs `KRLConsolidates` line 139); `AdminScreen` accepts `onUpdateStallInfo` without any UI; `getStallInfo` (`storage.js` 114–123) force-resets fields if `'Nanma Onanilavu'` is absent.
6. **Product ID collision risk:** `PROD-${Date.now().toString().slice(-4)}` wraps every 10 s (`BillingScreen.jsx` 85, `AdminScreen.jsx` 185).
7. **Discount attribution vs item revenue:** line-item `amount` stays `qty * rate` while `bill.grandTotal` includes discount/custom total, so Item Sales revenue can differ from Dashboard revenue.
8. **Startup stock zeroing:** `getProducts` (`storage.js` 22–38) zeros all stock once (`malayalee_club_stocks_reset_to_zero_v1`); `resetToDefaults()` doesn't clear the flag.
9. **Missing CSS class:** `badge-blue` used at `DashboardScreen.jsx` 706 but undefined in `index.css`.
10. **Client-side durability/security:** all data and the plaintext PIN live in `localStorage`; clearing storage or switching device loses everything unless manually backed up.
11. **(New) Relative date labels hide real dates:** "Today/Yesterday" shift meaning every midnight, so a screenshot, export or report from one day is ambiguous later. Also `alreadySoldYesterday` bakes "yesterday" into the data model.
12. **(New) `localStorage` size ceiling:** ~5 MB per origin and a synchronous API; the whole `bills` array is re-serialized on every sale. Long events with many bills will slow checkout and eventually fail silently on quota errors.

### Low Priority (Code Hygiene & Unused Assets)
- **Dead template files:** `src/App.css`, `README.md` (Vite default), `src/assets/hero.png`, `react.svg`, `vite.svg`, `public/icons.svg`.
- **Duplication:** product matching (`id`, `srNo`, normalized `name + weight`) repeated in `App.jsx`, `EditBillModal.jsx`, `AdminScreen.jsx`, and `itemSalesAnalyzer.js` (which already exports `findMatchingProduct`).

---

## 6. Verification Results (Lint & Build)

| Check | Command | Result | Details |
| --- | --- | --- | --- |
| Linter | `npm run lint` (`oxlint`) | **Passed (0 errors, 28 warnings)** | 71ms on 17 files. Unused `lucide-react` imports (`DashboardScreen`, `BillHistoryScreen`), unused params (`stallInfo`, `onNavigateToHistoryWithItem`, `onUpdateStallInfo`), unused `catch` bindings, `Date.now()` purity in `useMemo`, `setState` in `useEffect`, `exhaustive-deps` |
| Production Build | `npm run build` | **Passed (exit 0)** | 2,020 modules in 587ms. Main bundle `873.02 kB` (`252.09 kB` gzip) triggers the >500 kB warning (`jspdf`, `html2canvas` 199.49 kB, `index.es` 151.40 kB, `purify.es` 26.81 kB) |
| Automated Tests | — | **Not present** | No test scripts or files |

---

## 7. Prioritized Recommendations (original)

1. Fix `handleRemoveItem` in `BillingScreen.jsx` (`setCart(prev => prev.filter(item => item.id !== productId))`).
2. Fix full JSON restore (`bills`, `stallInfo`, `BILL_COUNTER`) with schema validation.
3. Centralize product matching via `findMatchingProduct`; standardize on `b.status !== 'void'`.
4. Derive brand filters dynamically; use `crypto.randomUUID()` for new product IDs.
5. Wire `stallInfo` into `pdfGenerator.js` / `PrintReceiptModal.jsx`; fix filename typo; add `.badge-blue`.
6. Code-split `jspdf` via dynamic `import()`, clear lint warnings and template files, add unit tests for stock math.

---

## 8. New Features (Planned)

### 8.1 Date + Day labels instead of Today / Yesterday

**Goal:** every place that shows "Today", "Yesterday" or "All Days" for sales should show the real calendar date and weekday, e.g. **`07 Dec 2026 · Monday`**.

**Design**
- Store every bill with a full ISO timestamp (`createdAt`, e.g. `2026-12-07T14:32:10+05:30`) **and** a derived local `saleDate` key (`YYYY-MM-DD`). Group and filter on `saleDate`, never on the display string.
- Use a single formatter in `src/utils/dateUtils.js` with the stall's fixed timezone (`Asia/Kolkata`) so devices with a wrong timezone don't split a day's sales:

```js
const TZ = 'Asia/Kolkata';
export const toSaleDate = (d = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);          // 2026-12-07
export const formatSaleDate = (saleDate) =>
  new Intl.DateTimeFormat('en-IN', {
    timeZone: TZ, day: '2-digit', month: 'short', year: 'numeric', weekday: 'long'
  }).format(new Date(`${saleDate}T12:00:00+05:30`));                     // Monday, 07 Dec 2026
```

**UI changes**
| Location | Change |
| --- | --- |
| `DashboardScreen.jsx` filter bar | Replace `Today` / `Yesterday` buttons with a **date picker** plus chips for the dates that actually have sales (`07 Dec · Mon`). Keep `All Days`. A small "(today)" tag may remain as a hint, never as the label. |
| "Sales of Each Day" cards/table | Header becomes `07 Dec 2026` with the weekday as a subtitle/badge; sort newest-first. |
| `BillHistoryScreen.jsx`, `ItemSalesScreen.jsx`, exports | Show `Date` and `Day` as separate columns; CSVs get `date` (ISO) and `day` columns. |
| `AdminScreen.jsx` | Rename "Yesterday's Stock Adjustment" to **"Previous Days' Sales Adjustment"** and let the admin pick the date being adjusted. |
| Receipts (`pdfGenerator.js`, `PrintReceiptModal.jsx`) | Print the bill's own `saleDate`/time instead of the hardcoded `15-11-2026`. |

### 8.2 Complete Sales History ("every sale until now")

A new **Sales History** tab (or a mode of `BillHistoryScreen`) backed by the database:

- **Day-wise ledger:** one row per `saleDate` with weekday, bills count, units, gross, discount, net revenue, cash/UPI/card split, voided count. Expand a row to list that day's bills.
- **Full bill list:** every bill ever created, including voided and edited ones, with infinite scroll / paging (50 per page) so thousands of rows stay fast.
- **Filters:** date range, weekday, payment mode, status, customer/phone, item, bill number.
- **Cumulative totals:** running total across the selected range and a day-over-day trend line.
- **Immutable audit trail:** voids and edits never delete data; each keeps its original snapshot (see `bill_events` in §9).
- **Exports:** CSV/JSON/PDF of the filtered range, always including `date` and `day` columns.
- **Per-item history:** from the Item Inspector, show that item's sales by date and weekday.

### 8.3 Fix the underlying "yesterday" data model
Replace `alreadySoldYesterday` with a derived value: units sold on all dates before the selected date (`SUM` over `bill_items` with `saleDate < selected`). Opening stock stays an admin input; current stock becomes `opening + received − sold (non-void)` computed from a stock-movement ledger (§9), eliminating the manual adjustment drift.

---

## 9. Database Design

### 9.1 Options
| Option | Pros | Cons | Verdict |
| --- | --- | --- | --- |
| Keep `localStorage` | Zero change | 5 MB cap, sync API, no queries | Not suitable for full history |
| **IndexedDB via Dexie** | Offline-first, large capacity (hundreds of MB), indexed range queries by date, transactions, no server | Per-browser/device only | **Recommended Phase 1** |
| **Backend + SQLite/Postgres** (Node/Express or Supabase) | Shared across devices, real backups, multi-counter | Needs hosting, network at the stall | **Recommended Phase 2 (optional sync)** |

Because stalls often have poor connectivity, use an **offline-first** approach: IndexedDB is the working store; a sync queue pushes to the server when online.

### 9.2 Schema (works for both Dexie and SQL)

```text
products        id PK, srNo, name, brand, weight, mrp, openingQty, currentStock, isActive, createdAt, updatedAt
bills           id PK (uuid), billNo UNIQUE (BILL-1001+), createdAt (ISO), saleDate (YYYY-MM-DD, indexed),
                weekday, customerName, customerPhone, paymentMode, subtotal, extraDiscount,
                customTotal, grandTotal, cashReceived, changeReturned,
                status ('active'|'void'), isEdited, editedAt, editReason, voidedAt, voidReason, deviceId, syncedAt
bill_items      id PK, billId FK (indexed), productId (nullable for EXTRA- items), name, weight,
                qty, rate, amount, lineDiscountShare
stock_movements id PK, productId FK (indexed), type ('opening'|'sale'|'void'|'edit'|'adjust'|'restock'),
                qtyDelta, billId (nullable), saleDate, reason, createdAt
bill_events     id PK, billId FK, type ('create'|'edit'|'void'), before JSON, after JSON, at   -- audit trail
settings        key PK, value   -- stallInfo, adminPinHash, billCounter, schemaVersion
```

**Dexie indexes:** `bills: 'id, &billNo, saleDate, status, paymentMode, createdAt'`, `bill_items: 'id, billId, productId'`, `stock_movements: 'id, productId, saleDate'`.

### 9.3 Behavior rules
- **Atomic checkout:** one transaction inserts the bill + items, writes `stock_movements`, updates `products.currentStock` and increments the bill counter. A crash can no longer leave stock and bills out of sync.
- **Apportion discounts:** store `lineDiscountShare` so item revenue sums to `grandTotal` (fixes issue 7).
- **Bill counter** lives in `settings` and is incremented inside the same transaction (no duplicate bill numbers).
- **PIN:** store a salted hash (Web Crypto `PBKDF2`) instead of plaintext.
- **Migration:** on first launch after upgrade, read the old `localStorage` keys, backfill `createdAt`/`saleDate`/`weekday` for old bills (fall back to the bill's stored date string), write to IndexedDB, then keep the old keys untouched until the admin confirms (one-click rollback). Store `schemaVersion` for future migrations.
- **Backups:** full JSON export/import covers *all* tables and the counter (resolves issue 2); add an automatic daily download reminder.

### 9.4 Suggested code layout
```text
src/db/
├── db.js              # Dexie instance + schema versions
├── migrateFromLocal.js
├── billsRepo.js       # createBill, voidBill, updateBill (transactional), queryBills({from,to,status,...})
├── productsRepo.js
├── reportsRepo.js     # salesByDay(), salesByItem(), paymentSplit() using indexed saleDate
└── sync.js            # (Phase 2) outbox queue -> POST /api/sync
src/utils/dateUtils.js # toSaleDate, formatSaleDate (§8.1)
server/ (Phase 2)      # Express + SQLite/Postgres, /api/bills, /api/sync, token auth
```
Use `dexie-react-hooks` (`useLiveQuery`) so screens update reactively and `App.jsx` no longer holds the whole `bills` array in state.

---

## 10. Additional Refinements (Beyond the Original Issues)

**Correctness**
1. Add a `status` default (`'active'`) during migration so every bill matches `b.status !== 'void'` logic.
2. Make void/edit idempotent: block voiding an already-void bill; block edits to voided bills.
3. Validate checkout: reject negative qty/rate, `customTotal > subtotal` warnings, cash received < total for cash payments.
4. Prevent selling above stock unless the admin explicitly allows overselling (log it as a movement).
5. Replace `window.prompt` stock override with an in-app modal that requires a reason (recorded in `stock_movements`).

**UX**
6. Day picker with prev/next arrows and "jump to date with sales" for the dashboard.
7. Show weekday on bill cards and receipts (`Mon 07 Dec 2026, 02:32 PM`).
8. Low-stock and out-of-stock quick filters on the counter; sticky cart total on mobile.
9. Undo toast for cart-item removal and for voiding (short grace window).
10. Install as a **PWA** (manifest + service worker) so the app opens fully offline at the stall.
11. Settings UI for `stallInfo` (name, event, location, event date, GST/footer text) and remove the forced reset in `getStallInfo`.

**Security & operations**
12. Hash the admin PIN, add attempt throttling, and auto-lock after inactivity.
13. Request persistent storage (`navigator.storage.persist()`) so the browser doesn't evict IndexedDB data.
14. Show a "last backup" indicator in Admin; warn if more than N bills exist since the last export.
15. If a server is added: authenticated API, HTTPS, per-device `deviceId`, last-write-wins plus bill-number prefixing per device (e.g. `A-1001`) to avoid counter clashes between counters.

**Performance & code quality**
16. Dynamic `import('jspdf')` / `jspdf-autotable` on first export/print; `manualChunks` for vendor splitting.
17. Virtualize long lists (history, live stream) with `@tanstack/react-virtual`.
18. Single `findMatchingProduct` utility; extract stock math into pure functions in `src/utils/stockMath.js`.
19. Add `vitest` tests for: checkout stock deduction, void restoration, edit delta, date grouping across midnight and timezone edge cases, migration from `localStorage`.
20. Remove dead template files, resolve the 28 lint warnings, add `.badge-blue`, fix the `KRLConsloidates` typo, rewrite `README.md` with setup, backup and event-day instructions.

---

## 11. Suggested Implementation Roadmap

| Phase | Scope | Outcome |
| --- | --- | --- |
| **0 – Hotfixes (≈1 hr)** | `handleRemoveItem`, full JSON restore, `status` filter, `badge-blue`, filename typo | Stable current build |
| **1 – Dates (≈½ day)** | `dateUtils.js`, `createdAt/saleDate/weekday` on new bills, date picker + weekday labels in Dashboard/History/Exports/Receipts | "Today/Yesterday" removed from UI |
| **2 – Database (≈1–2 days)** | Dexie schema, repos, atomic checkout/void/edit, `localStorage` migration, full backup/restore | Durable, queryable data |
| **3 – Sales History (≈1 day)** | Day-wise ledger, paged full bill list, filters, range exports, per-item date history | Complete history of all sales |
| **4 – Hardening** | Tests, PIN hashing, PWA, code-splitting, lint cleanup, stallInfo settings UI | Production-ready stall app |
| **5 – Optional sync** | Express + SQLite/Postgres (or Supabase), outbox sync, multi-device bill prefixes | Shared data across counters |

---

## 12. Acceptance Checklist for the New Features

- [ ] No screen shows the words "Today"/"Yesterday" as the primary label; all show `DD Mon YYYY` + weekday.
- [ ] A bill created at 11:58 PM and one at 12:02 AM land on different `saleDate`s in the stall's timezone.
- [ ] Sales History lists every bill since the first sale, including voided/edited, with working filters and range totals.
- [ ] Closing and reopening the browser (or clearing `localStorage`) does not lose bills.
- [ ] Sum of day-wise net revenue equals the sum of `grandTotal` for non-void bills, and equals the Item Sales total.
- [ ] Full JSON backup → reset → restore reproduces products, bills, items, movements, settings and the bill counter exactly.
- [ ] Old `localStorage` data migrates with correct dates and weekdays.
