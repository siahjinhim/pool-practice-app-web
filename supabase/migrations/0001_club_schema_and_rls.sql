-- Pool Practice App — Club Accounts, Sharing, and Row Level Security
-- Migration 0001: Core tables, invite-only membership, and strict RLS policies.
-- Licence: GPL-3.0

create extension if not exists "pgcrypto";

-- 1. Invited emails (managed only by club admins)
create table if not exists public.club_invites (
  email text primary key check (email = lower(trim(email))),
  role text not null default 'member' check (role in ('member', 'admin')),
  invited_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

-- 2. Active club members (only users who matched an invite or were bootstrapped as first admin)
create table if not exists public.club_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text unique not null check (email = lower(trim(email))),
  display_name text not null default '',
  role text not null default 'member' check (role in ('member', 'admin')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- 3. Drills (new drills default to private; public means signed-in club members only)
create table if not exists public.drills (
  id uuid primary key default gen_random_uuid(),
  schema_version integer not null default 1,
  owner_id uuid not null references auth.users(id) on delete cascade,
  owner_name text not null default '',
  name text not null,
  instructions text not null default '',
  difficulty text not null default 'beginner' check (difficulty in ('beginner', 'intermediate', 'advanced')),
  tags text[] not null default '{}',
  visibility text not null default 'private' check (visibility in ('private', 'public')),
  layout jsonb not null,
  paths jsonb not null default '[]'::jsonb,
  target_zones jsonb not null default '[]'::jsonb,
  notes jsonb not null default '[]'::jsonb,
  strike jsonb,
  goal jsonb not null default '{"targetSuccesses": 7, "outOfTries": 10}'::jsonb,
  reference_images jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_drills_owner on public.drills(owner_id);
create index if not exists idx_drills_visibility on public.drills(visibility);

-- 4. Per-member favourites
create table if not exists public.drill_favourites (
  user_id uuid not null references auth.users(id) on delete cascade,
  drill_id uuid not null references public.drills(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, drill_id)
);

-- 5. Practice attempt logs (strictly private to the person who made them)
create table if not exists public.drill_attempts (
  id uuid primary key default gen_random_uuid(),
  schema_version integer not null default 1,
  user_id uuid not null references auth.users(id) on delete cascade,
  drill_id uuid not null references public.drills(id) on delete cascade,
  date text not null,
  successes integer not null check (successes >= 0),
  tries integer not null check (tries >= 1 and successes <= tries),
  note text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists idx_attempts_user_drill on public.drill_attempts(user_id, drill_id);

-- Helper functions for RLS (SECURITY DEFINER avoids recursive RLS reads on club_members)
create or replace function public.is_active_club_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.club_members
    where user_id = auth.uid()
      and active = true
  );
$$;

create or replace function public.is_club_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.club_members
    where user_id = auth.uid()
      and active = true
      and role = 'admin'
  );
$$;

-- Invite-only sign-in claim function:
-- Having a Google account alone does NOT grant access unless the user's email is in club_invites
-- or already an active row in club_members.
create or replace function public.claim_club_membership()
returns table (
  user_id uuid,
  email text,
  display_name text,
  role text,
  active boolean
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_email text := lower(trim(coalesce(auth.jwt() ->> 'email', '')));
  v_name text := coalesce(auth.jwt() -> 'user_metadata' ->> 'full_name', split_part(v_email, '@', 1));
  v_invite record;
  v_member record;
begin
  if v_uid is null or v_email = '' then
    return;
  end if;

  select * into v_member from public.club_members cm where cm.user_id = v_uid;
  if found then
    if v_member.active then
      return query select v_member.user_id, v_member.email, v_member.display_name, v_member.role, v_member.active;
    end if;
    return;
  end if;

  select * into v_invite from public.club_invites ci where ci.email = v_email;
  if not found then
    -- Not invited: deny membership
    return;
  end if;

  insert into public.club_members (user_id, email, display_name, role, active)
  values (v_uid, v_email, v_name, v_invite.role, true)
  returning * into v_member;

  return query select v_member.user_id, v_member.email, v_member.display_name, v_member.role, v_member.active;
end;
$$;

-- Enable Row Level Security on every table
alter table public.club_invites enable row level security;
alter table public.club_members enable row level security;
alter table public.drills enable row level security;
alter table public.drill_favourites enable row level security;
alter table public.drill_attempts enable row level security;

-- RLS: club_invites (admin only)
create policy "invites_admin_select" on public.club_invites
  for select using (public.is_club_admin());
create policy "invites_admin_insert" on public.club_invites
  for insert with check (public.is_club_admin());
create policy "invites_admin_delete" on public.club_invites
  for delete using (public.is_club_admin());

-- RLS: club_members (own row readable by member; full management by admin)
create policy "members_select_own_or_admin" on public.club_members
  for select using (user_id = auth.uid() or public.is_club_admin());
create policy "members_admin_update" on public.club_members
  for update using (public.is_club_admin()) with check (public.is_club_admin());
create policy "members_admin_delete" on public.club_members
  for delete using (public.is_club_admin());

-- RLS: drills
-- - Private drills: readable only by owner (and admin for full club backup/moderation)
-- - Public drills: readable only by signed-in active club members (never open internet)
-- - Edit: ONLY the creator (owner_id = auth.uid())
-- - Delete: creator OR admin
create policy "drills_select_club_rules" on public.drills
  for select using (
    public.is_active_club_member()
    and (
      owner_id = auth.uid()
      or visibility = 'public'
      or public.is_club_admin()
    )
  );

create policy "drills_insert_own" on public.drills
  for insert with check (
    public.is_active_club_member()
    and owner_id = auth.uid()
  );

create policy "drills_update_creator_only" on public.drills
  for update using (
    public.is_active_club_member()
    and owner_id = auth.uid()
  ) with check (
    public.is_active_club_member()
    and owner_id = auth.uid()
  );

create policy "drills_delete_creator_or_admin" on public.drills
  for delete using (
    public.is_active_club_member()
    and (owner_id = auth.uid() or public.is_club_admin())
  );

-- RLS: drill_favourites (member can favourite visible drills)
create policy "favourites_select_own" on public.drill_favourites
  for select using (public.is_active_club_member() and user_id = auth.uid());

create policy "favourites_insert_own_visible_drill" on public.drill_favourites
  for insert with check (
    public.is_active_club_member()
    and user_id = auth.uid()
    and exists (
      select 1 from public.drills d
      where d.id = drill_id
        and (d.owner_id = auth.uid() or d.visibility = 'public')
    )
  );

create policy "favourites_delete_own" on public.drill_favourites
  for delete using (public.is_active_club_member() and user_id = auth.uid());

-- RLS: drill_attempts (strictly private to the person who made them — not even admin!)
create policy "attempts_select_own_only" on public.drill_attempts
  for select using (public.is_active_club_member() and user_id = auth.uid());

create policy "attempts_insert_own_only" on public.drill_attempts
  for insert with check (public.is_active_club_member() and user_id = auth.uid());

create policy "attempts_update_own_only" on public.drill_attempts
  for update using (public.is_active_club_member() and user_id = auth.uid())
  with check (public.is_active_club_member() and user_id = auth.uid());

create policy "attempts_delete_own_only" on public.drill_attempts
  for delete using (public.is_active_club_member() and user_id = auth.uid());
