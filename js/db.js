// Data layer: Supabase (PostgREST) or, if it is not configured, a demo mode in the browser.
// Never touches the DOM, only throws errors (with a Hungarian message).

import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const BASE_URL = SUPABASE_URL.trim().replace(/\/+$/, '');

export const DEMO = BASE_URL === '';

/* ---------- shared helpers ---------- */

// crypto.randomUUID only exists in a secure context (e.g. not over plain http on a LAN)
function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const hex = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

const nameKey = (name) => String(name ?? '').trim().toLowerCase();

function requiredName(name) {
  const t = String(name ?? '').trim();
  if (!t) throw new Error('A név nem lehet üres.');
  return t;
}

// Takes grams (what the UI works in) and returns kilograms (what the column
// stores). numeric(6,3) holds at most 999.999 kg, i.e. 999 999 g, and three
// decimals are exactly one gram, so nothing is lost either way.
// one weighing may hold several fish; the weight belongs to the whole catch
function validPieces(value) {
  const n = Math.round(Number(value ?? 1));
  if (!(n > 0 && n < 1000)) throw new Error('A halak száma 1 és 999 között legyen.');
  return n;
}

function validWeight(grams) {
  const g = Math.round(Number(grams));
  if (!(g > 0 && g < 1000000)) throw new Error('A súly 1 és 999 999 gramm között legyen.');
  return g / 1000;
}

function validDate(value) {
  const t = String(value ?? '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t) || Number.isNaN(Date.parse(t))) {
    throw new Error('A dátum formátuma: ÉÉÉÉ-HH-NN.');
  }
  return t;
}

function validPeg(value) {
  if (value === null || value === '') return null;
  const n = Math.round(Number(value));
  if (!Number.isFinite(n) || n < 1 || n > 999) throw new Error('A hely száma 1 és 999 között legyen.');
  return n;
}

const toCompetition = (c) => ({
  id: c.id,
  name: c.name,
  held_on: c.held_on,
  peg_count: c.peg_count,
  draw_done: c.draw_done,
  closed: c.closed,
  active: c.active,
});

const toAngler = (a) => ({ id: a.id, name: a.name });

const toEntrant = (e) => ({
  id: e.id,
  competition_id: e.competition_id,
  angler_id: e.angler_id,
  name: e.name,
  peg: e.peg ?? null,
});

// the numeric type may arrive as a string, so always convert it to a number
const toCatch = (c) => ({
  id: c.id,
  entrant_id: c.entrant_id,
  // grams, as a whole number, so sums never drift
  weight_g: Math.round(Number(c.weight_kg) * 1000),
  pieces: Math.max(1, Math.round(Number(c.pieces) || 1)),
  species: c.species ?? null,
  recorded_at: c.recorded_at,
});

// the raw rows for the backup file: everything the database holds, with the
// weights in grams so the file matches what the app shows
const toEntrantRow = (e) => ({
  id: e.id,
  competition_id: e.competition_id,
  angler_id: e.angler_id,
  name: e.name,
  peg: e.peg,
  created_at: e.created_at,
});

const toCatchRow = (c) => ({
  id: c.id,
  competition_id: c.competition_id,
  entrant_id: c.entrant_id,
  weight_g: Math.round(Number(c.weight_kg) * 1000),
  pieces: Math.max(1, Math.round(Number(c.pieces) || 1)),
  species: c.species ?? null,
  recorded_at: c.recorded_at,
});

// by peg (undrawn ones last), then by name
const entrantOrder = (a, b) =>
  (a.peg ?? Infinity) - (b.peg ?? Infinity) || a.name.localeCompare(b.name, 'hu') || 0;

/* ---------- counter cache ---------- */

// Loads on first use, then serves from memory until reset() drops it. The
// counts only change when a competition is closed, reopened or deleted, which
// is rare, so reloading then is cheaper than tracking every single write.
function counter(load) {
  let promise = null;

  const getMap = () => {
    if (!promise) {
      promise = load().then((keys) => {
        const m = new Map();
        for (const k of keys) if (k) m.set(k, (m.get(k) ?? 0) + 1);
        return m;
      });
      // a failed load must not stay cached
      promise.catch(() => { promise = null; });
    }
    return promise;
  };

  return {
    async read() {
      return new Map(await getMap()); // a copy, so the caller cannot modify ours
    },
    reset() { promise = null; },
  };
}

/* ---------- Supabase backend ---------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// All network traffic goes through here.
async function request(path, { method = 'GET', body, prefer } = {}) {
  const headers = {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  };
  if (method !== 'GET') headers.Prefer = prefer ?? 'return=representation';

  const attempt = async () => {
    const res = await fetch(`${BASE_URL}/rest/v1/${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: 'no-store',
    });
    return { res, text: await res.text() };
  };

  let response;
  try {
    try {
      response = await attempt();
    } catch (e) {
      if (!(e instanceof TypeError)) throw e;
      await sleep(200);
      response = await attempt();
    }
  } catch (e) {
    throw new Error('Nincs kapcsolat a szerverrel.', { cause: e });
  }

  const { res, text } = response;
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    if (res.ok) throw new Error('Érvénytelen válasz érkezett a szerverről.');
  }

  if (!res.ok) {
    const detail = [data?.message, data?.hint].filter(Boolean).join(' – ');
    const error = new Error(`A szerver hibát jelzett (${res.status})${detail ? `: ${detail}` : ''}`);
    error.status = res.status;
    error.code = data?.code;
    throw error;
  }
  return data;
}

// PostgREST returns at most 1000 rows at a time, so we page through them.
async function allRows(path) {
  const PAGE = 1000;
  const rows = [];
  for (let offset = 0; ; offset += PAGE) {
    const page = await request(`${path}&limit=${PAGE}&offset=${offset}`);
    rows.push(...page);
    if (page.length < PAGE) return rows;
  }
}

const eq = (value) => `eq.${encodeURIComponent(value)}`;

// Insert with a client-side id: if the network retry sends it twice,
// the second one creates no duplicate, we get the already existing row back instead.
/* The `pieces` column arrived after the app went live. If the database has not
   had supabase.sql run on it yet, writing it fails; rather than lose the catch
   we save it without and it counts as one fish. Can be dropped once every
   database has the column. */
const missingPieces = (e) => e?.code === 'PGRST204' || /pieces/i.test(String(e?.message ?? e));
const withoutPieces = ({ pieces, ...rest }) => rest;

async function insert(table, row) {
  const full = { id: newId(), ...row };
  const [created] = await request(`${table}?on_conflict=id`, {
    method: 'POST',
    body: full,
    prefer: 'return=representation,resolution=ignore-duplicates',
  });
  if (created) return created;
  const [existing] = await request(`${table}?select=*&id=${eq(full.id)}`);
  if (!existing) throw new Error('A mentés nem sikerült.');
  return existing;
}

async function updateCompetition(id, fields) {
  const rows = await request(`competition?id=${eq(id)}`, { method: 'PATCH', body: fields });
  if (!rows?.length) throw new Error('A verseny nem található, a módosítás nem mentődött el.');
}

function supabaseBackend() {
  // Only finished (closed) competitions feed the registry. A name or a species
  // that exists only in a running competition — or in one that was deleted — is
  // not kept, so the suggestions stay the history of real, completed events.
  const closedIds = async () =>
    (await allRows('competition?select=id&closed=is.true&order=id')).map((r) => r.id);
  const ofClosed = (ids) => `competition_id=in.(${ids.map((id) => `"${id}"`).join(',')})`;

  const participation = counter(async () => {
    const ids = await closedIds();
    if (!ids.length) return [];
    return (await allRows(`entrant?select=angler_id&${ofClosed(ids)}&order=id`)).map((r) => r.angler_id);
  });
  const species = counter(async () => {
    const ids = await closedIds();
    if (!ids.length) return [];
    return (await allRows(`catch?select=species&${ofClosed(ids)}&order=id`)).map((r) => r.species);
  });

  // the counters change when a competition finishes or disappears, not on each
  // entrant or catch, so they are simply dropped and reloaded on next use
  const resetCounters = () => { species.reset(); participation.reset(); };

  const listAnglers = async () =>
    (await allRows('angler?select=id,name&order=name,id')).map(toAngler);

  const listEntrants = async (competitionId) =>
    (await allRows(`entrant?select=*&competition_id=${eq(competitionId)}&order=id`))
      .map(toEntrant)
      .sort(entrantOrder);

  const listCatches = async (competitionId) =>
    (await allRows(`catch?select=*&competition_id=${eq(competitionId)}&order=recorded_at.desc,id`))
      .map(toCatch);

  return {
    async listCompetitions() {
      return (await allRows('competition?select=*&order=held_on.desc,created_at.desc,id')).map(toCompetition);
    },

    async getActiveCompetition() {
      const [c] = await request('competition?select=*&active=is.true&limit=1');
      return c ? toCompetition(c) : null;
    },

    async createCompetition({ name, heldOn }) {
      const row = { name: requiredName(name) };
      if (heldOn) row.held_on = heldOn; // if empty, the database default (today) applies
      return toCompetition(await insert('competition', row));
    },

    async setActive(id) {
      // the old one has to be cleared first, otherwise the unique index rejects the new one
      await request(`competition?active=is.true&id=neq.${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: { active: false },
      });
      await updateCompetition(id, { active: true });
    },

    async setPegCount(id, n) {
      await updateCompetition(id, { peg_count: n });
    },

    // corrections to the competition itself
    async editCompetition(id, { name, heldOn }) {
      const patch = {};
      if (name !== undefined) patch.name = requiredName(name);
      if (heldOn !== undefined) patch.held_on = validDate(heldOn);
      if (!Object.keys(patch).length) return;
      await updateCompetition(id, patch);
    },

    async closeCompetition(id) {
      await updateCompetition(id, { closed: true });
      resetCounters();
    },

    async reopenCompetition(id) {
      await updateCompetition(id, { closed: false });
      resetCounters();
    },

    // the entrant and catch rows go with it: both reference competition(id)
    // with "on delete cascade", so the competition's catches and its entrants
    // disappear with it, and stop counting towards the registry.
    async deleteCompetition(id) {
      await request(`competition?id=${eq(id)}`, { method: 'DELETE' });
      resetCounters();
    },

    listAnglers,

    async createAngler(name) {
      const clean = requiredName(name);
      try {
        return toAngler(await insert('angler', { name: clean }));
      } catch (e) {
        if (e.status !== 409 && e.code !== '23505') throw e;
        // matched on the client: * and % cannot be reliably escaped in an ilike pattern
        const existing = (await listAnglers()).find((a) => nameKey(a.name) === nameKey(clean));
        if (!existing) throw e;
        return existing;
      }
    },

    participationCounts: () => participation.read(),

    listEntrants,

    async addEntrant(competitionId, anglerId, name) {
      const row = await insert('entrant', {
        competition_id: competitionId,
        angler_id: anglerId,
        name: requiredName(name),
      });
      resetCounters();
      return toEntrant(row);
    },

    async removeEntrant(id) {
      // the entrant's catches go with them, by cascade
      await request(`entrant?id=${eq(id)}`, { method: 'DELETE' });
      resetCounters();
    },

    // A correction to the name is a correction to who this is: the entrant is
    // pointed at the angler of that name, creating them if they are new.
    async renameEntrant(entrantId, newName) {
      const clean = requiredName(newName);
      const angler = await this.createAngler(clean);
      try {
        const rows = await request(`entrant?id=${eq(entrantId)}`, {
          method: 'PATCH',
          body: { angler_id: angler.id, name: angler.name },
        });
        if (!rows?.length) throw new Error('A nevező nem található.');
        resetCounters();
        return toEntrant(rows[0]);
      } catch (e) {
        if (e.status === 409 || e.code === '23505') {
          throw new Error('Ez a horgász már nevezett erre a versenyre.');
        }
        throw e;
      }
    },

    async setPeg(entrantId, peg) {
      const rows = await request(`entrant?id=${eq(entrantId)}`, {
        method: 'PATCH',
        body: { peg: validPeg(peg) },
      });
      if (!rows?.length) throw new Error('A nevező nem található.');
      return toEntrant(rows[0]);
    },

    async savePegs(competitionId, pairs) {
      await Promise.all(pairs.map(async ({ id, peg }) => {
        const rows = await request(`entrant?id=${eq(id)}&competition_id=${eq(competitionId)}`, {
          method: 'PATCH',
          body: { peg },
        });
        if (!rows?.length) throw new Error('Egy nevező nem található, a sorsolás nem mentődött el teljesen.');
      }));
      await updateCompetition(competitionId, { draw_done: true });
    },

    listCatches,

    async addCatch(competitionId, entrantId, grams, speciesName, pieces) {
      const body = {
        competition_id: competitionId,
        entrant_id: entrantId,
        weight_kg: validWeight(grams),
        pieces: validPieces(pieces),
        species: String(speciesName ?? '').trim() || null,
      };
      let row;
      try {
        row = await insert('catch', body);
      } catch (e) {
        if (!missingPieces(e)) throw e;
        row = await insert('catch', withoutPieces(body));
      }
      resetCounters();
      return toCatch(row);
    },

    // everything in the database, for the backup file
    async exportEverything() {
      const [competitions, entrants, catches] = await Promise.all([
        allRows('competition?select=*&order=held_on.desc,created_at.desc'),
        allRows('entrant?select=*&order=competition_id,peg,name'),
        allRows('catch?select=*&order=competition_id,recorded_at'),
      ]);
      return {
        competitions: competitions.map(toCompetition),
        entrants: entrants.map(toEntrantRow),
        catches: catches.map(toCatchRow),
      };
    },

    async removeCatch(id) {
      await request(`catch?id=${eq(id)}`, { method: 'DELETE' });
      resetCounters();
    },

    async updateCatch(id, grams, speciesName, pieces) {
      const body = {
        weight_kg: validWeight(grams),
        pieces: validPieces(pieces),
        species: String(speciesName ?? '').trim() || null,
      };
      const patch = (b) => request(`catch?id=${eq(id)}`, { method: 'PATCH', body: b });
      let rows;
      try {
        rows = await patch(body);
      } catch (e) {
        if (!missingPieces(e)) throw e;
        rows = await patch(withoutPieces(body));
      }
      if (!rows?.length) throw new Error('A fogás nem található.');
      resetCounters();
      return toCatch(rows[0]);
    },

    speciesCounts: () => species.read(),

    async loadCompetition(competitionId) {
      const [competitionRows, entrants, catches] = await Promise.all([
        request(`competition?select=*&id=${eq(competitionId)}`),
        listEntrants(competitionId),
        listCatches(competitionId),
      ]);
      if (!competitionRows.length) throw new Error('A verseny nem található.');
      return { competition: toCompetition(competitionRows[0]), entrants, catches };
    },
  };
}

/* ---------- demo backend (localStorage) ---------- */

const DEMO_KEY = 'horgaszverseny.demo.v1';

const emptyData = () => ({ angler: [], competition: [], entrant: [], catch: [] });

function demoBackend() {
  let memory = emptyData();
  let memoryOnly = false; // if storage is unusable (e.g. private mode)

  // every operation reads afresh, so data saved in another tab shows up too
  function read() {
    if (!memoryOnly) {
      try {
        const raw = localStorage.getItem(DEMO_KEY);
        memory = emptyData();
        if (raw) {
          try {
            Object.assign(memory, JSON.parse(raw));
          } catch { /* corrupt data: start empty */ }
        }
      } catch {
        memoryOnly = true;
      }
    }
    return memory;
  }

  function save(data) {
    memory = data;
    if (memoryOnly) return;
    try {
      localStorage.setItem(DEMO_KEY, JSON.stringify(data));
    } catch {
      memoryOnly = true;
    }
  }

  const findById = (list, id, message) => {
    const row = list.find((x) => x.id === id);
    if (!row) throw new Error(message);
    return row;
  };

  const updateCompetition = (id, fields) => {
    const data = read();
    Object.assign(findById(data.competition, id, 'A verseny nem található.'), fields);
    save(data);
  };

  // same rule as the live backend: only finished competitions are remembered
  const closedIdSet = () => new Set(read().competition.filter((c) => c.closed).map((c) => c.id));
  const participation = counter(async () => {
    const ids = closedIdSet();
    return read().entrant.filter((e) => ids.has(e.competition_id)).map((e) => e.angler_id);
  });
  const species = counter(async () => {
    const ids = closedIdSet();
    return read().catch.filter((c) => ids.has(c.competition_id)).map((c) => c.species);
  });
  const resetCounters = () => { species.reset(); participation.reset(); };

  const entrantsOf = (data, competitionId) =>
    data.entrant.filter((e) => e.competition_id === competitionId).map(toEntrant).sort(entrantOrder);

  // starts from reverse insertion order, so the newest comes first even with equal timestamps
  const catchesOf = (data, competitionId) =>
    data.catch
      .filter((c) => c.competition_id === competitionId)
      .reverse()
      .sort((a, b) => b.recorded_at.localeCompare(a.recorded_at))
      .map(toCatch);

  return {
    async listCompetitions() {
      return read().competition
        .slice()
        .reverse()
        .sort((a, b) => b.held_on.localeCompare(a.held_on))
        .map(toCompetition);
    },

    async getActiveCompetition() {
      const c = read().competition.find((x) => x.active);
      return c ? toCompetition(c) : null;
    },

    async createCompetition({ name, heldOn }) {
      const data = read();
      const now = new Date();
      const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
        .map((x) => String(x).padStart(2, '0'))
        .join('-');
      const row = {
        id: newId(),
        name: requiredName(name),
        held_on: heldOn || today,
        peg_count: 0,
        draw_done: false,
        closed: false,
        active: false,
        created_at: now.toISOString(),
      };
      data.competition.push(row);
      save(data);
      return toCompetition(row);
    },

    async setActive(id) {
      const data = read();
      findById(data.competition, id, 'A verseny nem található.');
      for (const c of data.competition) c.active = c.id === id;
      save(data);
    },

    async setPegCount(id, n) {
      updateCompetition(id, { peg_count: n });
    },

    async editCompetition(id, { name, heldOn }) {
      const patch = {};
      if (name !== undefined) patch.name = requiredName(name);
      if (heldOn !== undefined) patch.held_on = validDate(heldOn);
      if (Object.keys(patch).length) updateCompetition(id, patch);
    },

    async closeCompetition(id) {
      updateCompetition(id, { closed: true });
      resetCounters();
    },

    async reopenCompetition(id) {
      updateCompetition(id, { closed: false });
      resetCounters();
    },

    async deleteCompetition(id) {
      const data = read();
      findById(data.competition, id, 'A verseny nem található.');
      data.catch = data.catch.filter((c) => c.competition_id !== id);
      data.entrant = data.entrant.filter((e) => e.competition_id !== id);
      data.competition = data.competition.filter((c) => c.id !== id);
      save(data);
      resetCounters();
    },

    async listAnglers() {
      return read().angler.map(toAngler).sort((a, b) => a.name.localeCompare(b.name, 'hu'));
    },

    async createAngler(name) {
      const clean = requiredName(name);
      const data = read();
      let row = data.angler.find((a) => nameKey(a.name) === nameKey(clean));
      if (!row) {
        row = { id: newId(), name: clean, created_at: new Date().toISOString() };
        data.angler.push(row);
        save(data);
      }
      return toAngler(row);
    },

    participationCounts: () => participation.read(),

    async listEntrants(competitionId) {
      return entrantsOf(read(), competitionId);
    },

    async addEntrant(competitionId, anglerId, name) {
      const data = read();
      findById(data.competition, competitionId, 'A verseny nem található.');
      findById(data.angler, anglerId, 'A horgász nem található.');
      if (data.entrant.some((e) => e.competition_id === competitionId && e.angler_id === anglerId)) {
        throw new Error('Ez a horgász már nevezett erre a versenyre.');
      }
      const row = {
        id: newId(),
        competition_id: competitionId,
        angler_id: anglerId,
        name: requiredName(name),
        peg: null,
        created_at: new Date().toISOString(),
      };
      data.entrant.push(row);
      save(data);
      resetCounters();
      return toEntrant(row);
    },

    async removeEntrant(id) {
      const data = read();
      const row = data.entrant.find((e) => e.id === id);
      if (!row) return;
      data.entrant = data.entrant.filter((e) => e.id !== id);
      data.catch = data.catch.filter((c) => c.entrant_id !== id);
      save(data);
      resetCounters();
    },

    async renameEntrant(entrantId, newName) {
      const clean = requiredName(newName);
      const angler = await this.createAngler(clean);
      const data = read();
      const row = findById(data.entrant, entrantId, 'A nevező nem található.');
      const clash = data.entrant.some(
        (e) => e.competition_id === row.competition_id && e.angler_id === angler.id && e.id !== row.id
      );
      if (clash) throw new Error('Ez a horgász már nevezett erre a versenyre.');
      row.angler_id = angler.id;
      row.name = angler.name;
      save(data);
      resetCounters();
      return toEntrant(row);
    },

    async setPeg(entrantId, peg) {
      const data = read();
      const row = findById(data.entrant, entrantId, 'A nevező nem található.');
      row.peg = validPeg(peg);
      save(data);
      return toEntrant(row);
    },

    async savePegs(competitionId, pairs) {
      const data = read();
      const competition = findById(data.competition, competitionId, 'A verseny nem található.');
      for (const { id, peg } of pairs) {
        const row = data.entrant.find((e) => e.id === id && e.competition_id === competitionId);
        if (!row) throw new Error('Egy nevező nem található, a sorsolás nem mentődött el.');
        row.peg = peg;
      }
      competition.draw_done = true;
      save(data);
    },

    async listCatches(competitionId) {
      return catchesOf(read(), competitionId);
    },

    async addCatch(competitionId, entrantId, grams, speciesName, pieces) {
      const weight = validWeight(grams);
      const count = validPieces(pieces);
      const data = read();
      if (!data.entrant.some((e) => e.id === entrantId && e.competition_id === competitionId)) {
        throw new Error('A nevező nem található.');
      }
      const row = {
        id: newId(),
        competition_id: competitionId,
        entrant_id: entrantId,
        weight_kg: weight,
        pieces: count,
        species: String(speciesName ?? '').trim() || null,
        recorded_at: new Date().toISOString(),
      };
      data.catch.push(row);
      save(data);
      resetCounters();
      return toCatch(row);
    },

    async removeCatch(id) {
      const data = read();
      const row = data.catch.find((c) => c.id === id);
      if (!row) return;
      data.catch = data.catch.filter((c) => c.id !== id);
      save(data);
      resetCounters();
    },

    async updateCatch(id, grams, speciesName, pieces) {
      const data = read();
      const row = findById(data.catch, id, 'A fogás nem található.');
      row.weight_kg = validWeight(grams);
      row.pieces = validPieces(pieces);
      row.species = String(speciesName ?? '').trim() || null;
      save(data);
      resetCounters();
      return toCatch(row);
    },

    async exportEverything() {
      const data = read();
      return {
        competitions: [...data.competition]
          .sort((a, b) => String(b.held_on).localeCompare(String(a.held_on)))
          .map(toCompetition),
        entrants: data.entrant.map(toEntrantRow),
        catches: data.catch.map(toCatchRow),
      };
    },

    speciesCounts: () => species.read(),

    async loadCompetition(competitionId) {
      const data = read();
      const competition = findById(data.competition, competitionId, 'A verseny nem található.');
      return {
        competition: toCompetition(competition),
        entrants: entrantsOf(data, competitionId),
        catches: catchesOf(data, competitionId),
      };
    },
  };
}

export const db = DEMO ? demoBackend() : supabaseBackend();
