// Adatréteg: Supabase (PostgREST) vagy, ha nincs beállítva, demó mód a böngészőben.
// A DOM-hoz nem nyúl, hibát csak dob (magyar üzenettel).

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const ALAP_URL = SUPABASE_URL.trim().replace(/\/+$/, '');

export const DEMO = ALAP_URL === '';

/* ---------- közös segédek ---------- */

// crypto.randomUUID csak biztonságos környezetben van (pl. LAN-os http-n nincs)
function ujId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

const kulcsNev = (nev) => String(nev ?? '').trim().toLowerCase();

function kotelezoNev(nev) {
  const t = String(nev ?? '').trim();
  if (!t) throw new Error('A név nem lehet üres.');
  return t;
}

function ervenyesSuly(sulyKg) {
  const s = Math.round(Number(sulyKg) * 1000) / 1000;
  // a numeric(6,3) oszlopba legfeljebb 999,999 fér
  if (!(s > 0 && s < 1000)) throw new Error('A súly 0 és 1000 kg között legyen.');
  return s;
}

const versenyObj = (v) => ({
  id: v.id,
  nev: v.nev,
  datum: v.datum,
  helyek_szama: v.helyek_szama,
  sorsolas_kesz: v.sorsolas_kesz,
  lezarva: v.lezarva,
  aktiv: v.aktiv,
});

const horgaszObj = (h) => ({ id: h.id, nev: h.nev });

const nevezoObj = (n) => ({
  id: n.id,
  verseny_id: n.verseny_id,
  horgasz_id: n.horgasz_id,
  nev: n.nev,
  hely: n.hely ?? null,
});

// a numeric típus szövegként is jöhet, ezért mindig számmá alakítjuk
const fogasObj = (f) => ({
  id: f.id,
  nevezo_id: f.nevezo_id,
  suly_kg: Number(f.suly_kg),
  faj: f.faj ?? null,
  rogzitve: f.rogzitve,
});

// hely szerint (sorsolatlanok a végén), majd név szerint
const nevezoSorrend = (a, b) =>
  (a.hely ?? Infinity) - (b.hely ?? Infinity) || a.nev.localeCompare(b.nev, 'hu') || 0;

/* ---------- számlálók gyorsítótára ---------- */

// Elsőre betölti, utána memóriából szolgál ki; írás után helyben módosítjuk.
function szamlalo(betolt) {
  let igeret = null;

  const terkep = () => {
    if (!igeret) {
      igeret = betolt().then((kulcsok) => {
        const m = new Map();
        for (const k of kulcsok) if (k) m.set(k, (m.get(k) ?? 0) + 1);
        return m;
      });
      // sikertelen betöltés ne ragadjon be
      igeret.catch(() => { igeret = null; });
    }
    return igeret;
  };

  return {
    betoltve: () => igeret !== null,
    async olvas() {
      return new Map(await terkep()); // másolat, a hívó ne módosíthassa
    },
    async leptet(kulcs, delta) {
      if (!igeret || !kulcs) return; // még nincs betöltve: a lekérdezés úgyis friss lesz
      try {
        const m = await igeret;
        const uj = (m.get(kulcs) ?? 0) + delta;
        if (uj > 0) m.set(kulcs, uj);
        else m.delete(kulcs);
      } catch { /* a következő olvasás újratölti */ }
    },
    urit() { igeret = null; },
  };
}

/* ---------- Supabase háttér ---------- */

const varj = (ms) => new Promise((r) => setTimeout(r, ms));

// Minden hálózati forgalom ezen megy át.
async function request(path, { method = 'GET', body, prefer } = {}) {
  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  };
  if (method !== 'GET') headers.Prefer = prefer ?? 'return=representation';

  const probal = async () => {
    const res = await fetch(`${ALAP_URL}/rest/v1/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    return { res, szoveg: await res.text() };
  };

  let valasz;
  try {
    try {
      valasz = await probal();
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      await varj(200);
      valasz = await probal();
    }
  } catch (e) {
    throw new Error('Nincs kapcsolat a szerverrel. Ellenőrizd az internetet.', { cause: e });
  }

  const { res, szoveg } = valasz;
  let adat = null;
  try {
    adat = szoveg ? JSON.parse(szoveg) : null;
  } catch {
    if (res.ok) throw new Error('Érvénytelen válasz érkezett a szerverről.');
  }

  if (!res.ok) {
    const reszlet = [adat?.message, adat?.hint].filter(Boolean).join(' – ');
    const hiba = new Error(`A szerver hibát jelzett (${res.status})${reszlet ? `: ${reszlet}` : ''}`);
    hiba.status = res.status;
    hiba.code = adat?.code;
    throw hiba;
  }
  return adat;
}

// A PostgREST egyszerre legfeljebb 1000 sort ad, ezért lapozunk.
async function mindenSor(path) {
  const LAP = 1000;
  const sorok = [];
  for (let offset = 0; ; offset += LAP) {
    const lap = await request(`${path}&limit=${LAP}&offset=${offset}`);
    sorok.push(...lap);
    if (lap.length < LAP) return sorok;
  }
}

const eq = (ertek) => `eq.${encodeURIComponent(ertek)}`;

// Beszúrás kliensoldali azonosítóval: ha a hálózati újrapróbálás kétszer küldi el,
// a második nem hoz létre másolatot, hanem a már meglévő sort kapjuk vissza.
async function beszur(tabla, sor) {
  const teljes = { id: ujId(), ...sor };
  const [uj] = await request(`${tabla}?on_conflict=id`, {
    method: 'POST',
    body: teljes,
    prefer: 'return=representation,resolution=ignore-duplicates',
  });
  if (uj) return uj;
  const [meglevo] = await request(`${tabla}?select=*&id=${eq(teljes.id)}`);
  if (!meglevo) throw new Error('A mentés nem sikerült.');
  return meglevo;
}

async function versenytModosit(id, mezok) {
  const sorok = await request(`verseny?id=${eq(id)}`, { method: 'PATCH', body: mezok });
  if (!sorok?.length) throw new Error('A verseny nem található, a módosítás nem mentődött el.');
}

function supabaseHatter() {
  const reszvetel = szamlalo(async () =>
    (await mindenSor('nevezo?select=horgasz_id&order=id')).map((s) => s.horgasz_id));
  const fajok = szamlalo(async () =>
    (await mindenSor('fogas?select=faj&order=id')).map((s) => s.faj));

  const listHorgaszok = async () =>
    (await mindenSor('horgasz?select=id,nev&order=nev,id')).map(horgaszObj);

  const listNevezok = async (versenyId) =>
    (await mindenSor(`nevezo?select=*&verseny_id=${eq(versenyId)}&order=id`))
      .map(nevezoObj)
      .sort(nevezoSorrend);

  const listFogasok = async (versenyId) =>
    (await mindenSor(`fogas?select=*&verseny_id=${eq(versenyId)}&order=rogzitve.desc,id`))
      .map(fogasObj);

  return {
    async listVersenyek() {
      return (await mindenSor('verseny?select=*&order=datum.desc,letrehozva.desc,id')).map(versenyObj);
    },

    async getAktivVerseny() {
      const [v] = await request('verseny?select=*&aktiv=is.true&limit=1');
      return v ? versenyObj(v) : null;
    },

    async createVerseny({ nev, datum }) {
      const sor = { nev: kotelezoNev(nev) };
      if (datum) sor.datum = datum; // üresen az adatbázis alapértéke (mai nap) érvényes
      return versenyObj(await beszur('verseny', sor));
    },

    async setAktiv(id) {
      // előbb törölni kell a régit, különben az egyedi index elutasítja az újat
      await request(`verseny?aktiv=is.true&id=neq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { aktiv: false },
      });
      await versenytModosit(id, { aktiv: true });
    },

    async setHelyekSzama(id, n) {
      await versenytModosit(id, { helyek_szama: n });
    },

    async closeVerseny(id) {
      await versenytModosit(id, { lezarva: true });
    },

    listHorgaszok,

    async createHorgasz(nev) {
      const tiszta = kotelezoNev(nev);
      try {
        return horgaszObj(await beszur('horgasz', { nev: tiszta }));
      } catch (e) {
        if (e.status !== 409 && e.code !== '23505') throw e;
        // kliensoldali egyeztetés: az ilike mintában a * és % nem védhető megbízhatóan
        const meglevo = (await listHorgaszok()).find((h) => kulcsNev(h.nev) === kulcsNev(tiszta));
        if (!meglevo) throw e;
        return meglevo;
      }
    },

    reszvetelSzamok: () => reszvetel.olvas(),

    listNevezok,

    async addNevezo(versenyId, horgaszId, nev) {
      const sor = await beszur('nevezo', {
        verseny_id: versenyId,
        horgasz_id: horgaszId,
        nev: kotelezoNev(nev),
      });
      await reszvetel.leptet(sor.horgasz_id, 1);
      return nevezoObj(sor);
    },

    async removeNevezo(id) {
      // a nevező fogásai kaszkádban törlődnek, a fajszámlálóhoz előbb feljegyezzük őket
      const vele = fajok.betoltve()
        ? await request(`fogas?select=faj&nevezo_id=${eq(id)}`)
        : [];
      const torolt = await request(`nevezo?id=${eq(id)}`, { method: 'DELETE' });
      for (const n of torolt ?? []) await reszvetel.leptet(n.horgasz_id, -1);
      if (torolt?.length) for (const f of vele) await fajok.leptet(f.faj, -1);
    },

    async saveHelyek(versenyId, parok) {
      await Promise.all(parok.map(async ({ id, hely }) => {
        const sorok = await request(`nevezo?id=${eq(id)}&verseny_id=${eq(versenyId)}`, {
          method: 'PATCH',
          body: { hely },
        });
        if (!sorok?.length) throw new Error('Egy nevező nem található, a sorsolás nem mentődött el teljesen.');
      }));
      await versenytModosit(versenyId, { sorsolas_kesz: true });
    },

    listFogasok,

    async addFogas(versenyId, nevezoId, sulyKg, faj) {
      const sor = await beszur('fogas', {
        verseny_id: versenyId,
        nevezo_id: nevezoId,
        suly_kg: ervenyesSuly(sulyKg),
        faj: String(faj ?? '').trim() || null,
      });
      await fajok.leptet(sor.faj, 1);
      return fogasObj(sor);
    },

    async removeFogas(id) {
      const torolt = await request(`fogas?id=${eq(id)}`, { method: 'DELETE' });
      for (const f of torolt ?? []) await fajok.leptet(f.faj, -1);
    },

    fajSzamok: () => fajok.olvas(),

    async loadVerseny(versenyId) {
      const [versenySorok, nevezok, fogasok] = await Promise.all([
        request(`verseny?select=*&id=${eq(versenyId)}`),
        listNevezok(versenyId),
        listFogasok(versenyId),
      ]);
      if (!versenySorok.length) throw new Error('A verseny nem található.');
      return { verseny: versenyObj(versenySorok[0]), nevezok, fogasok };
    },
  };
}

/* ---------- demó háttér (localStorage) ---------- */

const DEMO_KULCS = 'horgaszverseny.demo.v1';

const uresAdat = () => ({ horgasz: [], verseny: [], nevezo: [], fogas: [] });

function demoHatter() {
  let memoria = uresAdat();
  let csakMemoria = false; // ha a tároló nem használható (pl. privát mód)

  // minden művelet frissen olvas, így a másik fülön mentett adat is látszik
  function olvas() {
    if (!csakMemoria) {
      try {
        const nyers = localStorage.getItem(DEMO_KULCS);
        memoria = uresAdat();
        if (nyers) {
          try {
            Object.assign(memoria, JSON.parse(nyers));
          } catch { /* sérült adat: üresen indulunk */ }
        }
      } catch {
        csakMemoria = true;
      }
    }
    return memoria;
  }

  function ment(adat) {
    memoria = adat;
    if (csakMemoria) return;
    try {
      localStorage.setItem(DEMO_KULCS, JSON.stringify(adat));
    } catch {
      csakMemoria = true;
    }
  }

  const keres = (lista, id, uzenet) => {
    const sor = lista.find((x) => x.id === id);
    if (!sor) throw new Error(uzenet);
    return sor;
  };

  const versenytModosit = (id, mezok) => {
    const adat = olvas();
    Object.assign(keres(adat.verseny, id, 'A verseny nem található.'), mezok);
    ment(adat);
  };

  const reszvetel = szamlalo(async () => olvas().nevezo.map((n) => n.horgasz_id));
  const fajok = szamlalo(async () => olvas().fogas.map((f) => f.faj));

  const nevezokLista = (adat, versenyId) =>
    adat.nevezo.filter((n) => n.verseny_id === versenyId).map(nevezoObj).sort(nevezoSorrend);

  // fordított beszúrási sorrendből indul, így azonos időbélyegnél is a legújabb van elöl
  const fogasokLista = (adat, versenyId) =>
    adat.fogas
      .filter((f) => f.verseny_id === versenyId)
      .reverse()
      .sort((a, b) => b.rogzitve.localeCompare(a.rogzitve))
      .map(fogasObj);

  return {
    async listVersenyek() {
      return olvas().verseny
        .slice()
        .reverse()
        .sort((a, b) => b.datum.localeCompare(a.datum))
        .map(versenyObj);
    },

    async getAktivVerseny() {
      const v = olvas().verseny.find((x) => x.aktiv);
      return v ? versenyObj(v) : null;
    },

    async createVerseny({ nev, datum }) {
      const adat = olvas();
      const ma = new Date();
      const maiDatum = [ma.getFullYear(), ma.getMonth() + 1, ma.getDate()]
        .map((x) => String(x).padStart(2, '0'))
        .join('-');
      const sor = {
        id: ujId(),
        nev: kotelezoNev(nev),
        datum: datum || maiDatum,
        helyek_szama: 0,
        sorsolas_kesz: false,
        lezarva: false,
        aktiv: false,
        letrehozva: ma.toISOString(),
      };
      adat.verseny.push(sor);
      ment(adat);
      return versenyObj(sor);
    },

    async setAktiv(id) {
      const adat = olvas();
      keres(adat.verseny, id, 'A verseny nem található.');
      for (const v of adat.verseny) v.aktiv = v.id === id;
      ment(adat);
    },

    async setHelyekSzama(id, n) {
      versenytModosit(id, { helyek_szama: n });
    },

    async closeVerseny(id) {
      versenytModosit(id, { lezarva: true });
    },

    async listHorgaszok() {
      return olvas().horgasz.map(horgaszObj).sort((a, b) => a.nev.localeCompare(b.nev, 'hu'));
    },

    async createHorgasz(nev) {
      const tiszta = kotelezoNev(nev);
      const adat = olvas();
      let sor = adat.horgasz.find((h) => kulcsNev(h.nev) === kulcsNev(tiszta));
      if (!sor) {
        sor = { id: ujId(), nev: tiszta, letrehozva: new Date().toISOString() };
        adat.horgasz.push(sor);
        ment(adat);
      }
      return horgaszObj(sor);
    },

    reszvetelSzamok: () => reszvetel.olvas(),

    async listNevezok(versenyId) {
      return nevezokLista(olvas(), versenyId);
    },

    async addNevezo(versenyId, horgaszId, nev) {
      const adat = olvas();
      keres(adat.verseny, versenyId, 'A verseny nem található.');
      keres(adat.horgasz, horgaszId, 'A horgász nem található.');
      if (adat.nevezo.some((n) => n.verseny_id === versenyId && n.horgasz_id === horgaszId)) {
        throw new Error('Ez a horgász már nevezett erre a versenyre.');
      }
      const sor = {
        id: ujId(),
        verseny_id: versenyId,
        horgasz_id: horgaszId,
        nev: kotelezoNev(nev),
        hely: null,
        letrehozva: new Date().toISOString(),
      };
      adat.nevezo.push(sor);
      ment(adat);
      await reszvetel.leptet(horgaszId, 1);
      return nevezoObj(sor);
    },

    async removeNevezo(id) {
      const adat = olvas();
      const sor = adat.nevezo.find((n) => n.id === id);
      if (!sor) return;
      const vele = adat.fogas.filter((f) => f.nevezo_id === id);
      adat.nevezo = adat.nevezo.filter((n) => n.id !== id);
      adat.fogas = adat.fogas.filter((f) => f.nevezo_id !== id);
      ment(adat);
      await reszvetel.leptet(sor.horgasz_id, -1);
      for (const f of vele) await fajok.leptet(f.faj, -1);
    },

    async saveHelyek(versenyId, parok) {
      const adat = olvas();
      const verseny = keres(adat.verseny, versenyId, 'A verseny nem található.');
      for (const { id, hely } of parok) {
        const sor = adat.nevezo.find((n) => n.id === id && n.verseny_id === versenyId);
        if (!sor) throw new Error('Egy nevező nem található, a sorsolás nem mentődött el.');
        sor.hely = hely;
      }
      verseny.sorsolas_kesz = true;
      ment(adat);
    },

    async listFogasok(versenyId) {
      return fogasokLista(olvas(), versenyId);
    },

    async addFogas(versenyId, nevezoId, sulyKg, faj) {
      const suly = ervenyesSuly(sulyKg);
      const adat = olvas();
      if (!adat.nevezo.some((n) => n.id === nevezoId && n.verseny_id === versenyId)) {
        throw new Error('A nevező nem található.');
      }
      const sor = {
        id: ujId(),
        verseny_id: versenyId,
        nevezo_id: nevezoId,
        suly_kg: suly,
        faj: String(faj ?? '').trim() || null,
        rogzitve: new Date().toISOString(),
      };
      adat.fogas.push(sor);
      ment(adat);
      await fajok.leptet(sor.faj, 1);
      return fogasObj(sor);
    },

    async removeFogas(id) {
      const adat = olvas();
      const sor = adat.fogas.find((f) => f.id === id);
      if (!sor) return;
      adat.fogas = adat.fogas.filter((f) => f.id !== id);
      ment(adat);
      await fajok.leptet(sor.faj, -1);
    },

    fajSzamok: () => fajok.olvas(),

    async loadVerseny(versenyId) {
      const adat = olvas();
      const verseny = keres(adat.verseny, versenyId, 'A verseny nem található.');
      return {
        verseny: versenyObj(verseny),
        nevezok: nevezokLista(adat, versenyId),
        fogasok: fogasokLista(adat, versenyId),
      };
    },
  };
}

export const db = DEMO ? demoHatter() : supabaseHatter();
