-- TyFi transparency page: stored vault events (Stellar Testnet, public chain data).
-- Paste into the Supabase SQL Editor and run once. Safe to run again.

create table if not exists public.chain_events (
  id          text collate "C" primary key,  -- RPC event id: removes duplicates, and sorts by ledger
  contract_id text        not null,
  type        text        not null,
  ledger      bigint      not null,
  occurred_at timestamptz not null,          -- ledger close time
  tx_hash     text        not null check (tx_hash ~ '^[0-9a-f]{64}$'),
  region      text,
  typhoon_id  text,
  data        jsonb       not null default '{}'::jsonb,
  source      text        not null check (source in ('rpc', 'saved_snapshot', 'stellar_expert', 'transaction')),
  stored_at   timestamptz not null default now()
);
create index if not exists chain_events_contract_id_idx on public.chain_events (contract_id, id desc);
