-- Horgászverseny – adatbázis-séma (Supabase / PostgreSQL)
-- Futtatás: Supabase -> SQL Editor -> az egész fájl bemásolása -> Run.
-- A szkript többször is lefuttatható, a meglévő adatokat nem törli.
--
-- FIGYELEM: a jogosultságok SZÁNDÉKOSAN megengedőek. Az alkalmazásban nincs
-- bejelentkezés: a névtelen (anon) kulccsal bárki olvashatja, írhatja és
-- törölheti az adatokat. A szervezői PIN benne van az oldal forráskódjában,
-- csak kényelmi zár, nem biztonsági védelem. Részletek: README.md.

-- ---------- táblák ----------

create table if not exists horgasz (
  id uuid primary key default gen_random_uuid(),
  nev text not null,
  letrehozva timestamptz not null default now()
);
create unique index if not exists horgasz_nev_uniq on horgasz (lower(btrim(nev)));

create table if not exists verseny (
  id uuid primary key default gen_random_uuid(),
  nev text not null,
  datum date not null default current_date,
  helyek_szama int not null default 0,
  sorsolas_kesz boolean not null default false,
  lezarva boolean not null default false,
  aktiv boolean not null default false,
  letrehozva timestamptz not null default now()
);
create unique index if not exists verseny_egy_aktiv on verseny (aktiv) where aktiv;

create table if not exists nevezo (
  id uuid primary key default gen_random_uuid(),
  verseny_id uuid not null references verseny(id) on delete cascade,
  horgasz_id uuid not null references horgasz(id),
  nev text not null,
  hely int,
  letrehozva timestamptz not null default now(),
  unique (verseny_id, horgasz_id)
);

create table if not exists fogas (
  id uuid primary key default gen_random_uuid(),
  verseny_id uuid not null references verseny(id) on delete cascade,
  nevezo_id uuid not null references nevezo(id) on delete cascade,
  suly_kg numeric(6,3) not null check (suly_kg > 0),
  faj text,
  rogzitve timestamptz not null default now()
);

create index if not exists nevezo_verseny_idx on nevezo (verseny_id);
create index if not exists fogas_verseny_idx on fogas (verseny_id);

-- ---------- hozzáférés a Data API-n keresztül ----------
-- Az újabb Supabase-projektek nem adnak automatikusan jogot az új táblákra,
-- ezért itt kifejezetten megadjuk.

grant select, insert, update, delete on table horgasz, verseny, nevezo, fogas to anon;

-- ---------- sorszintű védelem (RLS): szándékosan mindent enged ----------

alter table horgasz enable row level security;
alter table verseny enable row level security;
alter table nevezo  enable row level security;
alter table fogas   enable row level security;

drop policy if exists horgasz_anon_mindent on horgasz;
create policy horgasz_anon_mindent on horgasz
  for all to anon using (true) with check (true);

drop policy if exists verseny_anon_mindent on verseny;
create policy verseny_anon_mindent on verseny
  for all to anon using (true) with check (true);

drop policy if exists nevezo_anon_mindent on nevezo;
create policy nevezo_anon_mindent on nevezo
  for all to anon using (true) with check (true);

drop policy if exists fogas_anon_mindent on fogas;
create policy fogas_anon_mindent on fogas
  for all to anon using (true) with check (true);
