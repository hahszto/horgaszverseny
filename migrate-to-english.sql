-- Egyszeri migráció: a magyar nevű táblák átnevezése angolra.
-- Csak akkor kell lefuttatni, ha a korábbi (magyar nevű) supabase.sql már lefutott.
-- Az adatok megmaradnak. Újrafuttatva nem csinál semmit.
-- Ha még nem futott le semmi, ezt hagyd ki, és csak a supabase.sql-t futtasd.

do $$
begin
  if to_regclass('public.horgasz') is not null then
    alter table horgasz rename to angler;
    alter table angler rename column nev to name;
    alter table angler rename column letrehozva to created_at;
    alter index if exists horgasz_nev_uniq rename to angler_name_uniq;
  end if;

  if to_regclass('public.verseny') is not null then
    alter table verseny rename to competition;
    alter table competition rename column nev to name;
    alter table competition rename column datum to held_on;
    alter table competition rename column helyek_szama to peg_count;
    alter table competition rename column sorsolas_kesz to draw_done;
    alter table competition rename column lezarva to closed;
    alter table competition rename column aktiv to active;
    alter table competition rename column letrehozva to created_at;
    alter index if exists verseny_egy_aktiv rename to competition_single_active;
  end if;

  if to_regclass('public.nevezo') is not null then
    alter table nevezo rename to entrant;
    alter table entrant rename column verseny_id to competition_id;
    alter table entrant rename column horgasz_id to angler_id;
    alter table entrant rename column nev to name;
    alter table entrant rename column hely to peg;
    alter table entrant rename column letrehozva to created_at;
    alter index if exists nevezo_verseny_idx rename to entrant_competition_idx;
  end if;

  if to_regclass('public.fogas') is not null then
    alter table fogas rename to catch;
    alter table catch rename column verseny_id to competition_id;
    alter table catch rename column nevezo_id to entrant_id;
    alter table catch rename column suly_kg to weight_kg;
    alter table catch rename column faj to species;
    alter table catch rename column rogzitve to recorded_at;
    alter index if exists fogas_verseny_idx rename to catch_competition_idx;
  end if;
end $$;

-- A szabályzatok a régi nevükön maradnak; a supabase.sql újrafuttatása
-- rendet rak köztük, és megadja a jogosultságokat az új neveken.
