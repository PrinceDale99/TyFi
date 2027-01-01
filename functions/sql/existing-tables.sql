-- DO NOT RUN. This would recreate user_preferences, which was renamed to
-- user_preferences_off to keep the automatic payout path in oracle.ts off.
-- FOR REVIEW. Only needed for a NEW Supabase project: a restored one still has these.
-- Columns worked out from the code; the original definitions are not in the repo.

-- functions/server.ts GET/POST /api/preferences, functions/oracle.ts auto-collect.
-- Holds personal data (payment account numbers and names).
create table if not exists public.user_preferences (
  wallet_address          text primary key,
  is_auto_collect_enabled boolean not null default false,
  payment_method          text,
  fiat_provider           text,
  account_number          text,
  account_name            text,
  -- Read by oracle.ts, but nothing in the repo writes them. oracle.ts uses
  -- made-up defaults (e.g. 15,000 PHP) when they are empty.
  insured_value           numeric,
  phone_number            text,
  updated_at              timestamptz not null default now()
);

-- functions/server.ts GET /api/dao/metrics. Nothing in the repo writes it, and
-- the route answers 404 "No DAO metrics indexed yet" while it is empty.
create table if not exists public.dao_metrics (
  id               bigint generated always as identity primary key,
  total_members    integer not null default 0,
  weekly_growth    numeric not null default 0,
  active_proposals integer not null default 0
);

-- Only the backend's secret key may read or write.
alter table public.user_preferences enable row level security;
alter table public.dao_metrics      enable row level security;
revoke all on public.user_preferences, public.dao_metrics from anon, authenticated;
grant select, insert, update, delete on public.user_preferences, public.dao_metrics to service_role;

-- "certificates" is a Storage bucket, not a table (functions/certificateService.ts).
-- It is public because the app opens each PDF by its public link, and those PDFs
-- name the farmer's wallet and farm. Keep it public only if you accept that.
insert into storage.buckets (id, name, public) values ('certificates', 'certificates', true)
on conflict (id) do nothing;
