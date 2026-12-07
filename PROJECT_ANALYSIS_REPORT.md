# Project Analysis Report: KRL Consolidates POS (`sales-web`)

**Workspace:** `/home/ramsunder/Documents/sales/sales`  
**Analysis Date:** 2026-12-07  
**Application Domain:** Event / Stall Point-of-Sale (POS), Live Inventory, Receipting & Sales Analytics Web App (`KRL Consolidates • Nanma Onanilavu - 2026`)

---

## 1. Executive Summary

`sales-web` is a single-page React 19 + Vite 8 + Tailwind CSS v4 application designed as an offline-capable, browser-persisted Point-of-Sale and inventory counter system. It supports fast product search and cart checkout, live stock deduction, thermal/PDF receipt generation, WhatsApp bill sharing, bill editing/voiding with inventory reconciliation, day-by-day and item-level analytics, CSV/JSON export, and a PIN-gated admin console.

Overall, the UI and feature coverage are rich and cohesive for single-device stall operations, and the production build succeeds cleanly (`0` lint errors, `vite build` passes). However, static analysis revealed **one critical runtime bug** (`handleRemoveItem` missing in `BillingScreen.jsx`), **several data-integrity gaps** (incomplete JSON backup restore, stock recalculation filter mismatch, and `stallInfo` override behavior), and **28 `oxlint` warnings** alongside unused Vite template leftovers and zero automated tests.

---

## 2. Technology Stack & Tooling

| Layer | Technology / Package | Version (`package.json`) | Notes |
| --- | --- | --- | --- |
| UI Framework | `react`, `react-dom` | `^19.2.8` | Uses `StrictMode`, functional components, hooks |
| Build Tool | `vite`, `@vitejs/plugin-react` | `^8.2.0`, `^6.0.4` | Fast bundling; single large main chunk |
| Styling | `tailwindcss`, `@tailwindcss/vite` | `^4.3.5` | Custom dark glassmorphism theme in `src/index.css` |
| Icons & UX | `lucide-react`, `canvas-confetti` | `^1.33.0`, `^1.9.4` | Confetti celebration on completed checkout |
| PDF Generation | `jspdf`, `jspdf-autotable` | `^4.2.1`, `^5.0.8` | Generates 80mm roll-format PDF receipts |
| Linting | `oxlint` | `^1.75.0` | Configured in `.oxlintrc.json` (`react`, `oxc` plugins) |
| Persistence | Browser `localStorage` | — | No backend server or database |
| Testing | *None configured* | — | No test runner or spec files in repo |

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
│   ├── whatsapp.js                # Phone normalization (+91) & WhatsApp Web/App text receipt launcher
│   └── exportUtils.js             # CSV exports (inventory, bills, item sales) & full JSON backup export
└── components/
    ├── BillingScreen.jsx          # Counter catalog, cart, custom total/discount, cash change calc, checkout, add/delete item
    ├── DashboardScreen.jsx        # KPIs, "Sales of Each Day" cards/table, payment split, top 5, live inventory table
    ├── ItemSalesScreen.jsx        # Item-level sales table/cards/live-stream views & CSV report export
    ├── ItemSalesDetailModal.jsx   # Per-item breakdown modal (payment split & bill line-item history)
    ├── BillHistoryScreen.jsx      # Bill search (by item, bill #, customer), expandable line items, edit/void/print/share
    ├── EditBillModal.jsx          # Edit mistyped bills with real-time stock headroom & delta preview
    ├── PrintReceiptModal.jsx      # 80mm thermal receipt preview & print/PDF/WhatsApp actions
    └── AdminScreen.jsx            # PIN gate, yesterday's adjustment, inventory batch actions, backup/reset, PIN settings
```

### State & Data Flow
1. **Source of Truth:** `src/App.jsx` (lines 18–22) initializes `products`, `bills`, `currentBillNo`, `adminPin`, and `stallInfo` synchronously from `localStorage` via `src/utils/storage.js`.
2. **Checkout (`handleCompleteSale`):** Deducts sold quantities from `products`, prepends the new bill to `bills`, persists both to `localStorage`, and increments `malayalee_club_bill_counter_v1` (`src/App.jsx`, lines 62–82).
3. **Voiding (`handleVoidBill`):** Matches sold line items back to catalog products (by `id`, `srNo`, or normalized `name + weight`), restores stock, and sets `bill.status = 'void'` (`src/App.jsx`, lines 85–114).
4. **Editing (`handleUpdateBill`):** Computes `stockDelta = origQty - newQty` per catalog product, updates `currentStock` (clamped at `>= 0`), and saves the modified bill with `isEdited: true`, `editedAt`, and optional `editReason` (`src/App.jsx`, lines 117–157).

---

## 4. Feature & Module Breakdown

### 4.1 Billing Counter (`src/components/BillingScreen.jsx`)
- Fast search by name, brand, weight, or `srNo` plus horizontal category pills (`CATEGORIES`).
- Displays per-product MRP, live stock status badges (`OUT OF STOCK`, `<= 5` low stock, `In Stock`), and live cumulative units sold computed from non-void bills + `alreadySoldYesterday`.
- Supports inline cart rate override, quantity controls, extra discount, **Custom Total (₹)** override, payment modes (`Cash`, `UPI`, `Card`), and a Cash Received / Change to Return calculator with quick denominations.
- Inline **Add New Item** modal and catalog delete confirmation modal.
- Checkout options: **Share PDF Receipt** (Web Share API on mobile with file attachment; PDF download + WhatsApp Web fallback on desktop), **WhatsApp Text**, **Download PDF**, and **Print Thermal Receipt**.

### 4.2 Analytics & Reporting (`src/components/DashboardScreen.jsx`, `src/components/ItemSalesScreen.jsx`, `src/utils/itemSalesAnalyzer.js`)
- **Live Dashboard:** Date filtering (`All Days`, `Today`, `Yesterday`, or click any day card/row), KPIs, **Sales of Each Day** breakdown (Cards & Table views with peak-day relative bar, average ticket, payment split, and top seller), Payment Collection Breakdown, Top 5 Sellers, and Live Stock table.
- **Item Sales Analyzer:** Aggregates catalog and non-catalog (`EXTRA-...`) bill line items, classifies velocity (`fast_selling`, `active`, `low_stock`, `out_of_stock`, `no_sales`), tracks hourly distribution and payment split per SKU, renders Table / Card Grid / Live Stream views, and exports detailed CSVs.
- **Item Inspector (`src/components/ItemSalesDetailModal.jsx`):** Shows SKU metrics, Cash/UPI/Card splits, and every bill containing the item with receipt preview and deep-link to Bill History.

### 4.3 Bill History & Editing (`src/components/BillHistoryScreen.jsx`, `src/components/EditBillModal.jsx`)
- Scoped search (`All Fields`, `Items in Bills`, `Bill No`), product dropdown picker, date/status filters (`Active`, `Edited`, `Voided`), sorting, and expandable inline line-item drawers.
- Item Search Intelligence banner summarizing matched bills, units, and revenue for a searched/selected product.
- Mistyped bill editor computes `maxStock = currentStock + origQty`, allows adding/removing/modifying items and rates, and previews exact stock deltas before saving.

### 4.4 Admin & Data Management (`src/components/AdminScreen.jsx`)
- PIN-protected gate (default `1234`) with PIN change in Settings.
- **Yesterday's Stock Adjustment:** Batch-edits `mrp`, `openingQty`, and `alreadySoldYesterday` and recalculates `currentStock = max(0, opening - soldYesterday - soldToday)`.
- **Inventory & MRP Edit:** Filterable table with single/bulk Zero Stock, Override Stock (`window.prompt`), and permanent Delete actions.
- **Export & Backup:** Exports Inventory CSV, Sales Log CSV, and Full JSON Backup; includes JSON restore and destructive reset actions.

---

## 5. Key Issues, Bugs & Risks Identified

### High Priority (Functional Bugs)
1. **`ReferenceError` on Cart Item Removal in `src/components/BillingScreen.jsx` (lines 253, 698):**
   - `handleSetExactQty` (line 253) and the cart item delete button (line 698) call `handleRemoveItem(productId)`, **which is never defined in `BillingScreen.jsx`**. Clicking the trash icon on a cart item or clearing its quantity input crashes the UI.
2. **Incomplete JSON Backup Restore in `src/components/AdminScreen.jsx` (lines 329–349):**
   - `exportFullBackupJSON` exports `{ products, bills, stallInfo }`, but `handleRestoreJSON` only restores `data.products` and silently ignores `data.bills` and `data.stallInfo` (and does not restore `BILL_COUNTER`).
3. **Stock Recalculation Status Mismatch in `src/components/AdminScreen.jsx` (line 129):**
   - `handleQtyChange` only counts bills with `b.status === 'active'` when computing `soldToday` (and actually sums across *all* active bills regardless of date), whereas `DashboardScreen.jsx` (line 35) and `itemSalesAnalyzer.js` (line 79) treat `b.status !== 'void'` as active. Any imported/legacy bill missing `status` would be excluded in Admin stock math.

### Medium Priority (Data Integrity & UX Gaps)
4. **Custom Brand Filter Gap:**
   - Users can create products with a `CUSTOM` brand in `BillingScreen.jsx` (lines 81–83) and `AdminScreen.jsx` (lines 181–183), but brand/category filter UIs read the static `CATEGORIES` list in `src/data/seedData.js` (lines 70–84), so custom brands cannot be filtered.
5. **Hardcoded Branding & Unused `stallInfo`:**
   - `buildBillPDFDoc` (`src/utils/pdfGenerator.js`, lines 5–29) and `PrintReceiptModal.jsx` (lines 50–58) hardcode `KRL CONSOLIDATES / Nanma Onanilavu - 2026 / Vyapari Bhavan, Muvarasanpet • 15-11-2026` instead of using `stallInfo`.
   - `src/utils/pdfGenerator.js` (line 133) has a filename typo: `KRLConsloidates_Receipt.pdf` (vs `KRLConsolidates` on line 139).
   - `AdminScreen.jsx` accepts `onUpdateStallInfo` (line 18) without rendering any UI to edit stall settings, and `getStallInfo` (`src/utils/storage.js`, lines 114–123) forcibly resets `stallName`/`eventTitle`/`location` if `'Nanma Onanilavu'` is absent.
6. **Product ID Collision Risk:**
   - New products get `` `PROD-${Date.now().toString().slice(-4)}` `` (`BillingScreen.jsx` line 85, `AdminScreen.jsx` line 185), using only the last 4 digits of `Date.now()` (10,000-ms wrap-around).
7. **Discount Attribution vs. Item Revenue:**
   - When a bill has an extra discount or custom grand total, `bill.grandTotal` decreases, but line-item `amount` remains `qty * rate`. Consequently, total revenue in `ItemSalesScreen.jsx` (sum of line items) can differ from net revenue in `DashboardScreen.jsx` (sum of `bill.grandTotal`).
8. **Startup Stock Zeroing Behavior:**
   - `getProducts` (`src/utils/storage.js`, lines 22–38) performs a one-time reset (`malayalee_club_stocks_reset_to_zero_v1`) zeroing all product stock quantities on first load, and `resetToDefaults()` does not clear that flag.
9. **Missing CSS Class:**
   - `DashboardScreen.jsx` (line 706) applies `badge-blue` in the Daily Table View, which is undefined in `src/index.css`.
10. **Client-Side Security & Durability:**
    - All data and the plaintext Admin PIN (`1234` default) live in `localStorage`. Clearing browser storage or switching browsers/devices loses all bills and inventory unless manually backed up via JSON/CSV.

### Low Priority (Code Hygiene & Unused Assets)
- **Dead Template Files:** `src/App.css`, `README.md` (default Vite template text), `src/assets/hero.png`, `src/assets/react.svg`, `src/assets/vite.svg`, and `public/icons.svg` are unused leftovers.
- **Code Duplication:** Product matching logic (`id`, `srNo`, normalized `name + weight`) is duplicated across `src/App.jsx`, `src/components/EditBillModal.jsx`, `src/components/AdminScreen.jsx`, and `src/utils/itemSalesAnalyzer.js` (which already exports `findMatchingProduct`).

---

## 6. Verification Results (Lint & Build)

| Check | Command | Result | Details |
| --- | --- | --- | --- |
| Linter | `npm run lint` (`oxlint`) | **Passed (0 errors, 28 warnings)** | Finished in 71ms on 17 files. Warnings include unused `lucide-react` imports in `DashboardScreen.jsx` and `BillHistoryScreen.jsx`, unused parameters (`stallInfo`, `onNavigateToHistoryWithItem`, `onUpdateStallInfo`), unused `catch` bindings, `Date.now()` purity warnings in `useMemo`, `setState` in `useEffect` (`BillHistoryScreen.jsx`, `AdminScreen.jsx`), and `exhaustive-deps` in `BillHistoryScreen.jsx`. |
| Production Build | `npm run build` (`vite build`) | **Passed (exit 0)** | Built 2,020 modules in 587ms. Main bundle `dist/assets/index-YxfsnRiZ.js` is `873.02 kB` (`252.09 kB` gzipped), triggering Vite's >500 kB chunk-size warning (due to bundled `jspdf`, `html2canvas` `199.49 kB`, `index.es` `151.40 kB`, `purify.es` `26.81 kB`). |
| Automated Tests | — | **Not present** | No test scripts or test files exist in the repository. |

---

## 7. Prioritized Recommendations

1. **Fix `handleRemoveItem` immediately** in `src/components/BillingScreen.jsx` (`setCart(prev => prev.filter(item => item.id !== productId))`).
2. **Fix full JSON restore** in `src/components/AdminScreen.jsx` so `bills`, `stallInfo`, and `BILL_COUNTER` are restored alongside `products`, with schema validation.
3. **Centralize product matching** by reusing `findMatchingProduct` from `src/utils/itemSalesAnalyzer.js` in `App.jsx`, `EditBillModal.jsx`, and `AdminScreen.jsx`, and standardize active-bill checks on `b.status !== 'void'`.
4. **Derive brand filters dynamically** from `CATEGORIES` + `products` so custom-added brands appear in filter bars, and switch new product IDs to `crypto.randomUUID()` or full `Date.now()`.
5. **Wire `stallInfo` consistently** into `src/utils/pdfGenerator.js` and `src/components/PrintReceiptModal.jsx`, fix the `KRLConsloidates` filename typo, and add the missing `.badge-blue` style or use an existing badge class.
6. **Code-split PDF dependencies** (`import('jspdf')` dynamically on export/print) to cut initial bundle size significantly, clean up the 28 `oxlint` warnings and unused Vite template files, and add unit tests for stock math (`handleCompleteSale`, `handleVoidBill`, `handleUpdateBill`, `analyzeItemSales`).
