-- Horgászverseny – database schema for Supabase (PostgreSQL 15).
--
-- Paste this into the Supabase SQL Editor and press Run. Safe to re-run.
--
-- SECURITY, DELIBERATELY: the app has no login. Its publishable key sits in a
-- public repo and the policies below let anyone read and write. The organizer
-- PIN in js/config.js is a convenience lock for club members, not security.
-- This was a conscious trade-off for a low-stakes club competition.

create table if not exists angler (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);
create unique index if not exists angler_name_uniq on angler (lower(btrim(name)));

create table if not exists competition (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  held_on date not null default current_date,
  peg_count int not null default 0,
  draw_done boolean not null default false,
  closed boolean not null default false,
  active boolean not null default false,
  created_at timestamptz not null default now()
);
-- Only one competition can be the active (publicly shown) one.
create unique index if not exists competition_single_active on competition (active) where active;

create table if not exists entrant (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references competition(id) on delete cascade,
  angler_id uuid not null references angler(id),
  name text not null,                      -- snapshot, so reads need no join
  peg int,                                 -- drawn peg, null before the draw
  created_at timestamptz not null default now(),
  unique (competition_id, angler_id)       -- nobody is entered twice
);

create table if not exists catch (
  id uuid primary key default gen_random_uuid(),
  competition_id uuid not null references competition(id) on delete cascade,
  entrant_id uuid not null references entrant(id) on delete cascade,
  weight_kg numeric(6,3) not null check (weight_kg > 0),
  -- egy mérés több halat is jelenthet; a súly az egész fogásé
  pieces int not null default 1 check (pieces > 0 and pieces < 1000),
  species text,
  recorded_at timestamptz not null default now()
);

-- Már létező adatbázishoz: a fenti create table nem módosít, ezért külön is.
alter table catch add column if not exists pieces int not null default 1;
do $$ begin
  alter table catch add constraint catch_pieces_chk check (pieces > 0 and pieces < 1000);
exception when duplicate_object then null; end $$;

create index if not exists entrant_competition_idx on entrant (competition_id);
create index if not exists catch_competition_idx on catch (competition_id);

-- Row level security: on, but open to the anonymous role on purpose (see above).
alter table angler enable row level security;
alter table competition enable row level security;
alter table entrant enable row level security;
alter table catch enable row level security;

drop policy if exists angler_anon_all on angler;
create policy angler_anon_all on angler for all to anon using (true) with check (true);

drop policy if exists competition_anon_all on competition;
create policy competition_anon_all on competition for all to anon using (true) with check (true);

drop policy if exists entrant_anon_all on entrant;
create policy entrant_anon_all on entrant for all to anon using (true) with check (true);

drop policy if exists catch_anon_all on catch;
create policy catch_anon_all on catch for all to anon using (true) with check (true);

-- Newer Supabase projects no longer grant API access to new public tables
-- automatically, so grant it explicitly.
grant usage on schema public to anon;
grant select, insert, update, delete on angler, competition, entrant, catch to anon;
