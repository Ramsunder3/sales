# KRL Consolidates POS Counter (`sales-web`)

Offline-first, multi-counter Point-of-Sale (POS), live inventory tracking, receipting, and day-by-day sales analytics web application built with React 19, Vite, Tailwind CSS v4, IndexedDB (Dexie), and Supabase Realtime sync.

## Features

- **Multi-User & Shared Link History (Supabase + IndexedDB):** Anyone opening your Vercel URL automatically restores the shared inventory, stall settings, and complete sales history from Supabase Postgres and stays updated via Supabase Realtime. If Wi-Fi drops, sales queue safely in IndexedDB `sync_outbox` and flush automatically on reconnect.
- **Collision-Free Multi-Counter Billing:** Select Counter `A`–`F` in the header or share counter-specific URLs (`?counter=A`, `?counter=B`, etc.) so each counter issues unique bill numbers (`A-1001`, `B-1001`) while sharing one live stock pool.
- **Billing Counter:** Fast product search, dynamic brand filters, inline item rate/quantity overrides, extra discount or custom total override, Cash change calculator, oversell guard, undo cart removal toast, and mobile sticky summary bar.
- **Receipts & Sharing:** 80mm thermal print preview, lazy-loaded PDF generation (`jspdf` + `jspdf-autotable`), mobile Web Share API PDF attachment, and WhatsApp Web/App receipt text formatting.
- **Explicit Calendar Dates & Weekdays (`Asia/Kolkata`):** Every bill, ledger row, dashboard filter, CSV/PDF export, and receipt displays canonical calendar dates (`YYYY-MM-DD` / `DD Mon YYYY`) and weekdays.
- **Complete Sales History & Audit Trail:** Paged bill list (`50` per page), day-wise ledger view, multi-facet filtering, range exports (CSV/JSON/PDF), and immutable `bill_events` + `stock_movements` history.
- **Admin Console:** Salted PBKDF2-SHA256 PIN gate (default `1234`), attempt throttling, 10-minute inactivity auto-lock, audited stock overrides, stall branding settings, full JSON backup/restore, and one-click cloud push/pull controls.

---

## Hosting Guide (Supabase + Vercel)

### Step 1: Create the Shared Supabase Database
1. Create a free project at [supabase.com](https://supabase.com).
2. Open **SQL Editor → New Query**, paste the entire contents of [`supabase/schema.sql`](supabase/schema.sql), and click **Run**.
   - This creates the `products`, `bills`, `bill_items`, `stock_movements`, `bill_events`, and `settings` tables, enables Realtime, sets RLS policies, and creates atomic Postgres RPCs (`rpc_create_bill`, `rpc_void_bill`, `rpc_update_bill`, `rpc_replace_all_data`).
3. Go to **Project Settings → API** and copy:
   - **Project URL** (`VITE_SUPABASE_URL`)
   - **anon / public key** (`VITE_SUPABASE_ANON_KEY`)

### Step 2: Configure Environment Variables in Vercel
1. Open your project in **Vercel Dashboard → Settings → Environment Variables**.
2. Add:
   - `VITE_SUPABASE_URL` = your Supabase Project URL
   - `VITE_SUPABASE_ANON_KEY` = your Supabase anon key
3. Apply to **Production**, **Preview**, and **Development**.

### Step 3: Push to GitHub & Deploy
1. Commit and push your changes to GitHub (`origin/main`), or run `npx vercel --prod`.
2. Vercel builds with `npm run build` and serves `dist/` using [`vercel.json`](vercel.json).
3. Open the deployed link:
   - If you already had local bills on an older browser, open **Admin & Stock → Export & Backup → Upload Local to Cloud** once to push them to Supabase.
   - Send `https://your-app.vercel.app/?counter=A` to Counter 1, `https://your-app.vercel.app/?counter=B` to Counter 2, or share the plain URL for viewing Live Dashboard & Sales History.

---

## Development & Scripts

```bash
npm install        # Install dependencies
npm run dev        # Start Vite dev server (works offline even without .env.local)
npm run lint       # Run oxlint
npm test           # Run Vitest unit & integration tests (fake-indexeddb)
npm run build      # Build production bundle to dist/
```
