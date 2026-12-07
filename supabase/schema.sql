-- =============================================================================
-- KRL Consolidates POS - Supabase Postgres Schema, Realtime & Atomic RPCs
-- Run this entire script once in your Supabase Dashboard -> SQL Editor.
-- =============================================================================

-- 1. Core Tables
create table if not exists public.products (
  id text primary key,
  sr_no integer not null default 0,
  name text not null,
  brand text not null default 'Other',
  weight text not null default '-',
  mrp numeric not null default 0,
  opening_qty integer not null default 0,
  already_sold_yesterday integer not null default 0,
  current_stock integer not null default 0,
  needs_qty_setup boolean not null default false,
  needs_price_setup boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.bills (
  id text primary key,
  bill_no text unique not null,
  created_at timestamptz not null default now(),
  sale_date text not null,
  weekday text not null,
  stall_name text,
  stall_info jsonb,
  customer_name text,
  customer_phone text,
  payment_mode text not null default 'Cash',
  subtotal numeric not null default 0,
  extra_discount numeric not null default 0,
  custom_total numeric,
  grand_total numeric not null default 0,
  cash_received numeric,
  change_returned numeric,
  status text not null default 'active',
  is_edited boolean not null default false,
  edited_at timestamptz,
  edit_reason text,
  voided_at timestamptz,
  void_reason text,
  device_id text,
  synced_at timestamptz not null default now()
);

alter table public.bills add column if not exists stall_name text;
alter table public.bills add column if not exists stall_info jsonb;

create table if not exists public.bill_items (
  id text primary key,
  bill_id text not null references public.bills(id) on delete cascade,
  sale_date text not null,
  product_id text,
  name text not null,
  brand text not null default 'Other',
  weight text not null default '-',
  qty integer not null default 0,
  rate numeric not null default 0,
  amount numeric not null default 0,
  line_discount_share numeric not null default 0,
  net_amount numeric not null default 0
);

create table if not exists public.stock_movements (
  id text primary key,
  product_id text not null,
  type text not null,
  qty_delta integer not null default 0,
  bill_id text,
  sale_date text not null,
  reason text,
  created_at timestamptz not null default now()
);

create table if not exists public.bill_events (
  id text primary key,
  bill_id text not null references public.bills(id) on delete cascade,
  type text not null,
  before_snapshot jsonb,
  after_snapshot jsonb,
  at timestamptz not null default now()
);

create table if not exists public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

-- 2. Indexes for fast date & bill queries
create index if not exists idx_bills_sale_date on public.bills (sale_date);
create index if not exists idx_bills_created_at on public.bills (created_at desc);
create index if not exists idx_bill_items_bill_id on public.bill_items (bill_id);
create index if not exists idx_bill_items_sale_date on public.bill_items (sale_date);
create index if not exists idx_stock_movements_product_id on public.stock_movements (product_id);
create index if not exists idx_bill_events_bill_id on public.bill_events (bill_id);

-- 3. Row-Level Security (Shared Stall Access via Link)
alter table public.products enable row level security;
alter table public.bills enable row level security;
alter table public.bill_items enable row level security;
alter table public.stock_movements enable row level security;
alter table public.bill_events enable row level security;
alter table public.settings enable row level security;

drop policy if exists "shared_products_all" on public.products;
create policy "shared_products_all" on public.products for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared_bills_all" on public.bills;
create policy "shared_bills_all" on public.bills for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared_bill_items_all" on public.bill_items;
create policy "shared_bill_items_all" on public.bill_items for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared_stock_movements_all" on public.stock_movements;
create policy "shared_stock_movements_all" on public.stock_movements for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared_bill_events_all" on public.bill_events;
create policy "shared_bill_events_all" on public.bill_events for all to anon, authenticated using (true) with check (true);

drop policy if exists "shared_settings_all" on public.settings;
create policy "shared_settings_all" on public.settings for all to anon, authenticated using (true) with check (true);

-- Explicit Postgres role privileges (required alongside RLS for anon / publishable keys)
grant usage on schema public to anon, authenticated, service_role;
grant select, insert, update, delete on table
  public.products,
  public.bills,
  public.bill_items,
  public.stock_movements,
  public.bill_events,
  public.settings
to anon, authenticated, service_role;

-- 4. Enable Supabase Realtime on core tables
do $$
begin
  alter publication supabase_realtime add table public.products;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.bills;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.bill_items;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.settings;
exception when duplicate_object then null;
end $$;

-- 5. Atomic & Idempotent RPC Functions

-- 5a. Atomic Bill Creation + Stock Deduction
create or replace function public.rpc_create_bill(
  p_bill jsonb,
  p_items jsonb,
  p_movements jsonb,
  p_event jsonb
)
returns void
language plpgsql
security definer
as $$
declare
  v_item jsonb;
  v_mov jsonb;
begin
  insert into public.bills (
    id, bill_no, created_at, sale_date, weekday, stall_name, stall_info, customer_name, customer_phone,
    payment_mode, subtotal, extra_discount, custom_total, grand_total,
    cash_received, change_returned, status, is_edited, edited_at, edit_reason,
    voided_at, void_reason, device_id, synced_at
  )
  values (
    p_bill->>'id',
    p_bill->>'bill_no',
    (p_bill->>'created_at')::timestamptz,
    p_bill->>'sale_date',
    p_bill->>'weekday',
    p_bill->>'stall_name',
    p_bill->'stall_info',
    p_bill->>'customer_name',
    p_bill->>'customer_phone',
    coalesce(p_bill->>'payment_mode', 'Cash'),
    coalesce((p_bill->>'subtotal')::numeric, 0),
    coalesce((p_bill->>'extra_discount')::numeric, 0),
    (p_bill->>'custom_total')::numeric,
    coalesce((p_bill->>'grand_total')::numeric, 0),
    (p_bill->>'cash_received')::numeric,
    (p_bill->>'change_returned')::numeric,
    coalesce(p_bill->>'status', 'active'),
    coalesce((p_bill->>'is_edited')::boolean, false),
    (p_bill->>'edited_at')::timestamptz,
    p_bill->>'edit_reason',
    (p_bill->>'voided_at')::timestamptz,
    p_bill->>'void_reason',
    p_bill->>'device_id',
    now()
  )
  on conflict do nothing;

  -- Only deduct stock & insert children on initial insert (retry idempotency)
  if found then
    for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
    loop
      insert into public.bill_items (
        id, bill_id, sale_date, product_id, name, brand, weight,
        qty, rate, amount, line_discount_share, net_amount
      )
      values (
        v_item->>'id',
        v_item->>'bill_id',
        v_item->>'sale_date',
        v_item->>'product_id',
        v_item->>'name',
        coalesce(v_item->>'brand', 'Other'),
        coalesce(v_item->>'weight', '-'),
        coalesce((v_item->>'qty')::integer, 0),
        coalesce((v_item->>'rate')::numeric, 0),
        coalesce((v_item->>'amount')::numeric, 0),
        coalesce((v_item->>'line_discount_share')::numeric, 0),
        coalesce((v_item->>'net_amount')::numeric, 0)
      )
      on conflict (id) do nothing;
    end loop;

    for v_mov in select * from jsonb_array_elements(coalesce(p_movements, '[]'::jsonb))
    loop
      insert into public.stock_movements (
        id, product_id, type, qty_delta, bill_id, sale_date, reason, created_at
      )
      values (
        v_mov->>'id',
        v_mov->>'product_id',
        v_mov->>'type',
        coalesce((v_mov->>'qty_delta')::integer, 0),
        v_mov->>'bill_id',
        v_mov->>'sale_date',
        v_mov->>'reason',
        coalesce((v_mov->>'created_at')::timestamptz, now())
      )
      on conflict (id) do nothing;

      update public.products
      set current_stock = greatest(0, current_stock + coalesce((v_mov->>'qty_delta')::integer, 0)),
          updated_at = now()
      where id = v_mov->>'product_id';
    end loop;

    if p_event is not null then
      insert into public.bill_events (id, bill_id, type, before_snapshot, after_snapshot, at)
      values (
        p_event->>'id',
        p_event->>'bill_id',
        p_event->>'type',
        p_event->'before_snapshot',
        p_event->'after_snapshot',
        coalesce((p_event->>'at')::timestamptz, now())
      )
      on conflict (id) do nothing;
    end if;
  end if;
end;
$$;

-- 5b. Idempotent Atomic Void + Stock Restoration
create or replace function public.rpc_void_bill(
  p_bill_id text,
  p_voided_at timestamptz,
  p_void_reason text,
  p_movements jsonb,
  p_event jsonb
)
returns void
language plpgsql
security definer
as $$
declare
  v_mov jsonb;
begin
  update public.bills
  set status = 'void',
      voided_at = coalesce(p_voided_at, now()),
      void_reason = p_void_reason,
      synced_at = now()
  where id = p_bill_id and status <> 'void';

  if found then
    for v_mov in select * from jsonb_array_elements(coalesce(p_movements, '[]'::jsonb))
    loop
      insert into public.stock_movements (
        id, product_id, type, qty_delta, bill_id, sale_date, reason, created_at
      )
      values (
        v_mov->>'id',
        v_mov->>'product_id',
        v_mov->>'type',
        coalesce((v_mov->>'qty_delta')::integer, 0),
        v_mov->>'bill_id',
        v_mov->>'sale_date',
        v_mov->>'reason',
        coalesce((v_mov->>'created_at')::timestamptz, now())
      )
      on conflict (id) do nothing;

      update public.products
      set current_stock = greatest(0, current_stock + coalesce((v_mov->>'qty_delta')::integer, 0)),
          updated_at = now()
      where id = v_mov->>'product_id';
    end loop;

    if p_event is not null then
      insert into public.bill_events (id, bill_id, type, before_snapshot, after_snapshot, at)
      values (
        p_event->>'id',
        p_event->>'bill_id',
        p_event->>'type',
        p_event->'before_snapshot',
        p_event->'after_snapshot',
        coalesce((p_event->>'at')::timestamptz, now())
      )
      on conflict (id) do nothing;
    end if;
  end if;
end;
$$;

-- 5c. Atomic Bill Edit + Delta Reconciliation
create or replace function public.rpc_update_bill(
  p_bill jsonb,
  p_items jsonb,
  p_movements jsonb,
  p_event jsonb
)
returns void
language plpgsql
security definer
as $$
declare
  v_item jsonb;
  v_mov jsonb;
  v_event_exists boolean;
begin
  select exists(select 1 from public.bill_events where id = p_event->>'id') into v_event_exists;
  if v_event_exists then
    return;
  end if;

  update public.bills
  set stall_name = coalesce(p_bill->>'stall_name', stall_name),
      stall_info = coalesce(p_bill->'stall_info', stall_info),
      customer_name = p_bill->>'customer_name',
      customer_phone = p_bill->>'customer_phone',
      payment_mode = coalesce(p_bill->>'payment_mode', payment_mode),
      subtotal = coalesce((p_bill->>'subtotal')::numeric, subtotal),
      extra_discount = coalesce((p_bill->>'extra_discount')::numeric, extra_discount),
      custom_total = (p_bill->>'custom_total')::numeric,
      grand_total = coalesce((p_bill->>'grand_total')::numeric, grand_total),
      cash_received = (p_bill->>'cash_received')::numeric,
      change_returned = (p_bill->>'change_returned')::numeric,
      is_edited = true,
      edited_at = coalesce((p_bill->>'edited_at')::timestamptz, now()),
      edit_reason = p_bill->>'edit_reason',
      synced_at = now()
  where id = p_bill->>'id' and status <> 'void';

  if not found then
    return;
  end if;

  delete from public.bill_items where bill_id = p_bill->>'id';

  for v_item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb))
  loop
    insert into public.bill_items (
      id, bill_id, sale_date, product_id, name, brand, weight,
      qty, rate, amount, line_discount_share, net_amount
    )
    values (
      v_item->>'id',
      v_item->>'bill_id',
      v_item->>'sale_date',
      v_item->>'product_id',
      v_item->>'name',
      coalesce(v_item->>'brand', 'Other'),
      coalesce(v_item->>'weight', '-'),
      coalesce((v_item->>'qty')::integer, 0),
      coalesce((v_item->>'rate')::numeric, 0),
      coalesce((v_item->>'amount')::numeric, 0),
      coalesce((v_item->>'line_discount_share')::numeric, 0),
      coalesce((v_item->>'net_amount')::numeric, 0)
    );
  end loop;

  for v_mov in select * from jsonb_array_elements(coalesce(p_movements, '[]'::jsonb))
  loop
    insert into public.stock_movements (
      id, product_id, type, qty_delta, bill_id, sale_date, reason, created_at
    )
    values (
      v_mov->>'id',
      v_mov->>'product_id',
      v_mov->>'type',
      coalesce((v_mov->>'qty_delta')::integer, 0),
      v_mov->>'bill_id',
      v_mov->>'sale_date',
      v_mov->>'reason',
      coalesce((v_mov->>'created_at')::timestamptz, now())
    )
    on conflict (id) do nothing;

    update public.products
    set current_stock = greatest(0, current_stock + coalesce((v_mov->>'qty_delta')::integer, 0)),
        updated_at = now()
    where id = v_mov->>'product_id';
  end loop;

  if p_event is not null then
    insert into public.bill_events (id, bill_id, type, before_snapshot, after_snapshot, at)
    values (
      p_event->>'id',
      p_event->>'bill_id',
      p_event->>'type',
      p_event->'before_snapshot',
      p_event->'after_snapshot',
      coalesce((p_event->>'at')::timestamptz, now())
    )
    on conflict (id) do nothing;
  end if;
end;
$$;

-- 5d. Full Backup Restore / Initial Local Snapshot Upload
create or replace function public.rpc_replace_all_data(
  p_products jsonb,
  p_bills jsonb,
  p_items jsonb,
  p_movements jsonb,
  p_events jsonb,
  p_stall_info jsonb
)
returns void
language plpgsql
security definer
as $$
begin
  delete from public.bill_events;
  delete from public.bill_items;
  delete from public.stock_movements;
  delete from public.bills;
  delete from public.products;

  insert into public.products (
    id, sr_no, name, brand, weight, mrp, opening_qty, already_sold_yesterday,
    current_stock, needs_qty_setup, needs_price_setup, is_active, created_at, updated_at
  )
  select
    x->>'id',
    coalesce((x->>'sr_no')::integer, 0),
    x->>'name',
    coalesce(x->>'brand', 'Other'),
    coalesce(x->>'weight', '-'),
    coalesce((x->>'mrp')::numeric, 0),
    coalesce((x->>'opening_qty')::integer, 0),
    coalesce((x->>'already_sold_yesterday')::integer, 0),
    coalesce((x->>'current_stock')::integer, 0),
    coalesce((x->>'needs_qty_setup')::boolean, false),
    coalesce((x->>'needs_price_setup')::boolean, false),
    coalesce((x->>'is_active')::boolean, true),
    coalesce((x->>'created_at')::timestamptz, now()),
    coalesce((x->>'updated_at')::timestamptz, now())
  from jsonb_array_elements(coalesce(p_products, '[]'::jsonb)) as x;

  insert into public.bills (
    id, bill_no, created_at, sale_date, weekday, stall_name, stall_info, customer_name, customer_phone,
    payment_mode, subtotal, extra_discount, custom_total, grand_total,
    cash_received, change_returned, status, is_edited, edited_at, edit_reason,
    voided_at, void_reason, device_id, synced_at
  )
  select
    x->>'id',
    x->>'bill_no',
    coalesce((x->>'created_at')::timestamptz, now()),
    x->>'sale_date',
    x->>'weekday',
    x->>'stall_name',
    x->'stall_info',
    x->>'customer_name',
    x->>'customer_phone',
    coalesce(x->>'payment_mode', 'Cash'),
    coalesce((x->>'subtotal')::numeric, 0),
    coalesce((x->>'extra_discount')::numeric, 0),
    (x->>'custom_total')::numeric,
    coalesce((x->>'grand_total')::numeric, 0),
    (x->>'cash_received')::numeric,
    (x->>'change_returned')::numeric,
    coalesce(x->>'status', 'active'),
    coalesce((x->>'is_edited')::boolean, false),
    (x->>'edited_at')::timestamptz,
    x->>'edit_reason',
    (x->>'voided_at')::timestamptz,
    x->>'void_reason',
    x->>'device_id',
    now()
  from jsonb_array_elements(coalesce(p_bills, '[]'::jsonb)) as x;

  insert into public.bill_items (
    id, bill_id, sale_date, product_id, name, brand, weight,
    qty, rate, amount, line_discount_share, net_amount
  )
  select
    x->>'id',
    x->>'bill_id',
    x->>'sale_date',
    x->>'product_id',
    x->>'name',
    coalesce(x->>'brand', 'Other'),
    coalesce(x->>'weight', '-'),
    coalesce((x->>'qty')::integer, 0),
    coalesce((x->>'rate')::numeric, 0),
    coalesce((x->>'amount')::numeric, 0),
    coalesce((x->>'line_discount_share')::numeric, 0),
    coalesce((x->>'net_amount')::numeric, 0)
  from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) as x;

  insert into public.stock_movements (
    id, product_id, type, qty_delta, bill_id, sale_date, reason, created_at
  )
  select
    x->>'id',
    x->>'product_id',
    x->>'type',
    coalesce((x->>'qty_delta')::integer, 0),
    x->>'bill_id',
    x->>'sale_date',
    x->>'reason',
    coalesce((x->>'created_at')::timestamptz, now())
  from jsonb_array_elements(coalesce(p_movements, '[]'::jsonb)) as x;

  insert into public.bill_events (
    id, bill_id, type, before_snapshot, after_snapshot, at
  )
  select
    x->>'id',
    x->>'bill_id',
    x->>'type',
    x->'before_snapshot',
    x->'after_snapshot',
    coalesce((x->>'at')::timestamptz, now())
  from jsonb_array_elements(coalesce(p_events, '[]'::jsonb)) as x;

  if p_stall_info is not null then
    insert into public.settings (key, value, updated_at)
    values ('stallInfo', p_stall_info, now())
    on conflict (key) do update set value = excluded.value, updated_at = now();
  end if;
end;
$$;

grant execute on function public.rpc_create_bill(jsonb, jsonb, jsonb, jsonb) to anon, authenticated, service_role;
grant execute on function public.rpc_void_bill(text, timestamptz, text, jsonb, jsonb) to anon, authenticated, service_role;
grant execute on function public.rpc_update_bill(jsonb, jsonb, jsonb, jsonb) to anon, authenticated, service_role;
grant execute on function public.rpc_replace_all_data(jsonb, jsonb, jsonb, jsonb, jsonb, jsonb) to anon, authenticated, service_role;
