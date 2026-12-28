# Horgászverseny

## Mi ez

Egyesületi horgászverseny lebonyolítása telefonról: nevezők felvitele, helysorsolás, fogások rögzítése, végeredmény és összfogás. Egyetlen szervező használja a telefonján, mindenki más egy csak olvasható, élő eredményoldalt lát. Statikus GitHub Pages oldal (HTML, CSS, JavaScript, build nélkül), az adatok egy ingyenes Supabase adatbázisban vannak.

Cím: <https://hahszto.github.io/horgaszverseny/>

## Hogyan használd

### Szervező

Nyisd meg az oldalt a `#/szervezo` végződéssel (<https://hahszto.github.io/horgaszverseny/#/szervezo>), és írd be a `js/config.js`-ben megadott szervezői kódot. A kódot egy telefonon elég egyszer megadni. Hozz létre egy versenyt, és legyen bekapcsolva az „Ez az aktív verseny” kapcsoló. Utána négy lépés:

1. **Nevezők** – írd be a neveket. A korábbi versenyzőket gépelés közben felajánlja: azokat, akik már voltak egy **lezárt** versenyen. (Ugyanígy a halfajok sorrendje is csak a lezárt versenyek fogásaiból jön, így egy félbehagyott próbálkozás nem rondít bele a listákba.)
2. **Sorsolás** – állítsd be a helyek számát, indítsd el a sorsolást, és a „Következő” gombbal fedd fel egyenként a helyeket.
3. **Fogások** – koppints a horgászra: megnyílik a lapja az eddigi fogásaival, a legnagyobbal a tetején. „Új fogás”, súly grammban (pl. `1250`), halak száma (ha egyszerre többet mértek), halfaj, „Mentés”. A lap nyitva marad, így egymás után több fogás is rögzíthető.
   Egy fogás több halat is jelenthet: a súly az egész mérésé, a darabszám pedig azt mondja meg, hány hal volt benne. A halfajt nem kötelező megadni.
   Az „Összfogás” melletti **Halak** a darabszámok összege, a **Legnagyobb** pedig a legnehezebb olyan fogás, amelyben **egy hal** volt. A több halas mérések kimaradnak belőle, mert azokból nem derül ki, egy hal mennyit nyomott – a nagy halakat úgyis külön szokás mérni.
4. **Eredmény** – dobogó, teljes sorrend és összfogás. A végén „Verseny lezárása”.
   Ha mégis maradt egy fogás, a lezárt versenyen a „Lezárás visszavonása” gombbal újra kinyitható, és utána ugyanúgy lehet rögzíteni.

**Javítás.** Mindenhol van ceruza gomb: a verseny neve mellett, minden nevezőnél és minden fogásnál. Ugyanaz az űrlap nyílik meg, mint amibe az adat eredetileg bekerült, csak előre kitöltve; a mentés felülírja a régit. A törlés is ott van, az űrlap alján: így egy elgépelt súly, rossz halfaj, elírt név vagy hely utólag is rendbe tehető.

**Adatok mentése.** Az Eredmény lap alján a „Minden adat mentése” gomb letölt egy fájlt **az összes versennyel**: minden versenynél a nevezők a kisorsolt helyükkel, és minden fogás a horgász nevével, súlyával (grammban), fajával és időpontjával. A fájl neve a mai dátum, pl. `horgaszverseny-2026-12-28.json`.

**Verseny törlése.** A verseny neve melletti ceruza gombra kattintva, az űrlap alján a piros dobozban. A gomb csak akkor élesedik, ha begépeled a verseny nevét, utána még egy megerősítő kérdés jön. A törlés a nevezőket és az összes fogást is elviszi, és **nem vonható vissza** – előtte érdemes menteni.

### Nyilvános oldal

Az oldal címe `#` nélkül. Az aktív verseny eredményeit és a helyeket mutatja, csak olvasható, és magától frissül (alapból 20 másodpercenként).

### Telefonon

Az oldal felvehető a kezdőképernyőre („Hozzáadás a kezdőképernyőhöz”, iPhone-on a Safari Megosztás menüjében, Androidon a Chrome menüjében), és onnan úgy nyílik meg, mint egy alkalmazás. Internetkapcsolat ehhez is kell.

## Beüzemelés (egyszer kell)

1. Regisztrálj a <https://supabase.com> oldalon, és kattints a **New project** gombra. Adj nevet, jegyezd fel a **Database Password** jelszót, régiónak válassz európait, a csomag legyen **Free**. Várd meg, amíg a projekt elkészül.
2. A bal oldali menüben nyisd meg az **SQL Editor** pontot, és kezdj egy új lekérdezést (**New query**).
3. Másold be a `supabase.sql` fájl teljes tartalmát, és kattints a **Run** gombra. Ha a Supabase rákérdez, hogy biztosan futtatod-e (a szkriptben van `drop policy`), erősítsd meg. A jó eredmény: **Success. No rows returned**.
4. Írd ki a két adatot:
   - **Project URL**: a projekt tetején lévő **Connect** gombbal. Ilyen alakú: `https://abcdefghijkl.supabase.co`.
   - **Kulcs**: **Project Settings** → **API Keys**. A **Publishable key** (`sb_publishable_...`) kell. A régi **anon public** kulcs a **Legacy anon, service_role API keys** fülön van; ez is használható, de a Supabase 2027 elején kivezeti.
   - A **secret** és a **service_role** kulcsot soha ne másold a kódba.
5. Töltsd ki a `js/config.js` fájlt. Figyelem: a `SUPABASE_URL` az **API URL** legyen (`https://<project-ref>.supabase.co`, **Project Settings** → **API** / **Data API**), **ne** a vezérlőpult címe (`https://supabase.com/dashboard/project/...`), mert azzal az alkalmazás nem működik.

   ```js
   export const SUPABASE_URL = 'https://abcdefghijkl.supabase.co';
   export const SUPABASE_ANON_KEY = 'sb_publishable_...';
   ```

   **A szervezői kód** nem magában a fájlban van, hanem csak egy sózott hash-e, így az oldal forráskódjából nem olvasható ki. Új kódhoz futtasd:

   ```sh
   node tools/pin-hash.mjs 12345
   ```

   és a kiírt három sort másold be a `js/config.js`-be a meglévő három helyére.

6. Commitold és pushold a `main` ágra (`https://github.com/hahszto/horgaszverseny`).
7. Csak az első alkalommal: a GitHub repóban **Settings** → **Pages** → **Source: Deploy from a branch** → **main**, **/ (root)** → **Save**. Egy-két perc múlva az oldal elérhető.

**Frissítés meglévő adatbázison.** Ha az adatbázis már megvan, és új verzió jött ki, futtasd le újra a `supabase.sql`-t ugyanitt. A szkript nem bántja a meglévő adatokat: a táblákat csak akkor hozza létre, ha még nincsenek, az új oszlopokat pedig hozzáteszi. A 2026. decemberi verzió a `catch` táblába tesz egy `pieces` oszlopot (egy mérésben hány hal volt, alapértelmezés 1) – e nélkül az új fogás mentése hibára fut.

**Régi séma átállítása:** a `migrate-to-english.sql` egyszeri migráció, csak annak kell, aki a korábbi, magyar táblaneveket használó sémát már lefuttatta (`horgasz`, `verseny`, `nevezo`, `fogas` → `angler`, `competition`, `entrant`, `catch`). Új projekthez elég a `supabase.sql`.

**Ingyenes csomag:** a Supabase az egy hétig nem használt ingyenes projektet szünetelteti. Verseny előtt pár nappal nyisd meg az oldalt; ha nem tölt be, a Supabase felületén indítsd újra a projektet (**Restore project**).

## Demó mód

Ha a `SUPABASE_URL` üres, az alkalmazás teljes egészében a böngészőben fut (localStorage), így Supabase-fiók nélkül is kipróbálható. A demó adatok nem hagyják el azt az egy böngészőt: más eszköz nem látja őket, és a böngészőadatok törlésével elvesznek. A Supabase bekötésekor nem kerülnek át az adatbázisba.

## Helyi futtatás

A repó gyökerében:

```sh
python3 -m http.server 8000
```

Majd <http://localhost:8000>. Az ES modulokhoz szerver kell, ezért az `index.html` közvetlen megnyitása (`file://`) nem működik.

Ha a `js/config.js` már ki van töltve, a helyi példány is az éles adatbázisba ír.

## Biztonság, őszintén

A kulcs nyilvános repóban van, és az RLS szabályok névtelen írást is engednek. **Aki elolvassa az oldal forráskódját, az olvashatja, módosíthatja és törölheti a teljes adatbázist** – a szervezői kód ismerete nélkül is. A nevek és az eredmények nyilvánosak.

A szervezői kód csak sózott PBKDF2-SHA256 hash-ként szerepel a fájlokban, tehát a forráskódból nem lehet kiolvasni. Ettől még nem titok: az ellenőrzés a böngészőben fut, így elég idővel és szándékkal végig lehet próbálni az összes kódot. Arra jó, amire való: hogy egy egyesületi tag ne nyúljon bele véletlenül az adatokba.

Ez tudatos döntés egy kis tétű egyesületi versenynél. Ne tárolj benne a neveken kívül személyes adatot, és a fontos végeredményt jegyezd fel máshol is.

Ha egyszer számítani fog:

- Ha visszaélés történt, cseréld le a kulcsot (**Project Settings** → **API Keys**). Az új kulcs is nyilvános lesz, tehát ez önmagában nem véd.
- Szűkítsd a szabályokat: az `anon` szerepnek csak `select` maradjon.
- Az írást tedd Supabase Auth mögé (`authenticated` szerepre szóló szabályok és jogok, bejelentkezés a szervezőnek, az új regisztrációk letiltása). Ehhez az alkalmazás kódját is módosítani kell.

A `supabase.sql` újrafuttatása visszaállítja a megengedő szabályokat, ezért szigorításkor azt is írd át.

## Fájlok

| Fájl | Mi van benne |
| --- | --- |
| `index.html` | Az oldal váza: nyilvános és szervezői nézet |
| `css/tokens.css` | Design tokenek (színek, méretek), világos és sötét téma |
| `css/styles.css` | Komponensek stílusai |
| `js/config.js` | Beállítások; beüzemeléskor csak ezt kell szerkeszteni |
| `js/db.js` | Adatelérés: Supabase vagy demó (localStorage) |
| `js/species.js` | Halfajlista |
| `js/app.js` | Az alkalmazás logikája |
| `supabase.sql` | Adatbázis-séma és jogosultságok |
| `migrate-to-english.sql` | Egyszeri migráció a régi, magyar nevű sémáról |
| `manifest.webmanifest`, `icons/` | Kezdőképernyőre telepítés adatai, a tó logójából készült ikonok és az appban használt `logo.png` |
