// Az EGYETLEN fájl, amit a Supabase-projekt elkészítése után ki kell tölteni.
// Lásd a README.md "Beüzemelés" fejezetét.

// A Supabase projekt URL-je, pl. "https://abcdefghijkl.supabase.co"
// Ha üresen hagyod, az app DEMO módban indul: minden adat a böngészőben marad.
export const SUPABASE_URL = '';

// A projekt nyilvános API-kulcsa: Project Settings -> API Keys alatt a
// "Publishable key" (sb_publishable_... kezdetű). Régebbi projektnél ugyanez
// a Project Settings -> API alatti "anon public" kulcs. Mindkettő nyilvános,
// szabad a repóban tartani.
export const SUPABASE_ANON_KEY = '';

// Szervezői kód. Ez nem biztonsági védelem, csak azért van,
// hogy a versenyzők véletlenül se írjanak bele az adatokba.
export const SZERVEZO_PIN = '1234';

// A nyilvános oldal ennyi másodpercenként frissül magától.
export const AUTO_REFRESH_SEC = 20;
