-- Pool Practice App — Synced Saved Layouts & Previous Traced Tables (Coordinates Only, Zero Images)
-- Migration 0003: Per-user saved_layouts table with strict owner-only Row Level Security.
-- Licence: GPL-3.0

create table if not exists public.saved_layouts (
  id uuid primary key default gen_random_uuid(),
  schema_version integer not null default 1,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  source text not null default 'manual' check (source in ('manual', 'photo-trace')),
  -- Stores ONLY ball IDs and (x, y) coordinates in metres (~300 bytes per table, never photo files)
  layout jsonb not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_saved_layouts_user_updated
  on public.saved_layouts(user_id, updated_at desc);

alter table public.saved_layouts enable row level security;

-- Strictly private to the user who created them (across all their signed-in devices)
create policy "saved_layouts_select_own_only" on public.saved_layouts
  for select using (public.is_active_club_member() and user_id = auth.uid());

create policy "saved_layouts_insert_own_only" on public.saved_layouts
  for insert with check (public.is_active_club_member() and user_id = auth.uid());

create policy "saved_layouts_update_own_only" on public.saved_layouts
  for update using (public.is_active_club_member() and user_id = auth.uid())
  with check (public.is_active_club_member() and user_id = auth.uid());

create policy "saved_layouts_delete_own_only" on public.saved_layouts
  for delete using (public.is_active_club_member() and user_id = auth.uid());
