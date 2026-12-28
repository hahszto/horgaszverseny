/* Horgászverseny – UI and state management.
   Public view: #/   ·   Organizer view: #/szervezo
   Data is served by db.js (Supabase or demo). */

import { AUTO_REFRESH_SEC } from './config.js';
import { verifyPin } from './pin.js';
import { db, DEMO } from './db.js';
import { SPECIES, normalize, wordStartMatch } from './species.js';

const $ = (id) => document.getElementById(id);
// bumping this suffix logs every phone out, so a new code actually takes effect
const PIN_KEY = 'horgaszverseny.pin.ok.v2';

const state = {
  view: 'public',
  unlocked: false,
  competitions: [],
  competitionId: null,
  competition: null,
  entrants: [],
  catches: [],
  anglers: [],
  participation: new Map(),
  speciesCount: new Map(),
  editingCatchId: null,
  editingEntrantId: null,
  competitionSheetMode: 'new',
  step: 'entrants',
  publicTab: 'results',
  pegCount: 0,
  draw: null,            // { pairs: [{entrantId, name, peg}], i }
  sheetEntrantId: null,  // whose catch sheet is open
  selectedSpecies: '',
  catchPieces: 1,        // how many fish the weighing being entered holds
  retryFn: null,         // called by the error banner's "Újra" button
  refreshTimer: null,
};

/* ---------- helpers ---------- */

// weights are whole grams everywhere in the app, printed as "1 250"
const fmtG = (n) => Math.round(Number(n) || 0).toLocaleString('hu-HU');

// accepts "1250", "1 250" and "1.250"; a comma is read as a separator too, so
// a half-typed "1,250" still means 1250 g rather than one and a quarter
function parseGrams(text) {
  const cleaned = String(text || '').trim().replace(/[\s.,]/g, '');
  if (!/^\d+$/.test(cleaned)) return NaN;
  return Number(cleaned);
}

function formatDate(d) {
  if (!d) return '';
  try {
    return new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: 'long', day: 'numeric' })
      .format(new Date(d));
  } catch { return String(d); }
}

function formatTime(d = new Date()) {
  return new Intl.DateTimeFormat('hu-HU', { hour: '2-digit', minute: '2-digit' }).format(new Date(d));
}

function shuffle(array) {
  const t = array.slice();
  for (let i = t.length - 1; i > 0; i--) {
    const r = new Uint32Array(1);
    (globalThis.crypto || {}).getRandomValues
      ? crypto.getRandomValues(r)
      : (r[0] = Math.floor(Math.random() * 2 ** 32));
    const j = r[0] % (i + 1);
    [t[i], t[j]] = [t[j], t[i]];
  }
  return t;
}

function clearEl(el) { while (el.firstChild) el.removeChild(el.firstChild); }

function fromTemplate(id) { return $(id).content.firstElementChild.cloneNode(true); }

/* ---------- standings calculation ---------- */

// Once the competition is closed nothing is still to come, so the empty states
// stop saying "yet".
const isOver = () => !!state.competition?.closed;

function standings() {
  const rows = new Map(
    state.entrants.map((n) => [n.id, { entrant: n, count: 0, total: 0, biggest: 0 }])
  );
  for (const c of state.catches) {
    const s = rows.get(c.entrant_id);
    if (!s) continue;
    const w = Number(c.weight_g) || 0;
    const pieces = Math.max(1, Number(c.pieces) || 1);
    s.count += pieces;
    s.total += w;
    // only a weighing of a single fish says what one fish weighed; the big ones
    // go on the scale alone anyway
    if (pieces === 1 && w > s.biggest) s.biggest = w;
  }
  const list = [...rows.values()].sort(
    (a, b) =>
      b.total - a.total ||
      b.biggest - a.biggest ||
      b.count - a.count ||
      a.entrant.name.localeCompare(b.entrant.name, 'hu')
  );
  let previous = null, rank = 0;
  list.forEach((s, i) => {
    if (previous === null || s.total !== previous) rank = i + 1;
    s.rank = rank;
    previous = s.total;
  });
  return list;
}

const totalWeight = () => state.catches.reduce((a, c) => a + (Number(c.weight_g) || 0), 0);

// how many fish were caught in all: one weighing may hold several
const fishCount = () =>
  state.catches.reduce((a, c) => a + Math.max(1, Number(c.pieces) || 1), 0);

// the biggest single fish of the whole competition: only weighings that held
// one fish can tell us what a single fish weighed
const biggestCatch = () =>
  state.catches.reduce(
    (m, c) => (Math.max(1, Number(c.pieces) || 1) === 1 ? Math.max(m, Number(c.weight_g) || 0) : m),
    0,
  );
const biggestHtml = () => {
  const g = biggestCatch();
  return g ? `${fmtG(g)} <span class="unit">g</span>` : '–';
};

/* ---------- export ---------- */

// Every competition in one file: each with its entrant list, the drawn pegs
// and every catch with who caught it. Weights are whole grammes.
function buildExport(raw) {
  const entrantsOf = (id) => raw.entrants.filter((e) => e.competition_id === id);
  const catchesOf = (id) => raw.catches.filter((c) => c.competition_id === id);
  const names = new Map(raw.entrants.map((e) => [e.id, e.name]));
  return {
    format: 'horgaszverseny-export',
    version: 2,
    exported_at: new Date().toISOString(),
    summary: {
      competitions: raw.competitions.length,
      entrants: raw.entrants.length,
      catches: raw.catches.length,
      fish: raw.catches.reduce((a, c) => a + Math.max(1, Number(c.pieces) || 1), 0),
      total_weight_g: raw.catches.reduce((a, c) => a + (Number(c.weight_g) || 0), 0),
    },
    competitions: raw.competitions.map((c) => {
      const rows = catchesOf(c.id);
      return {
        name: c.name,
        held_on: c.held_on,
        peg_count: c.peg_count,
        draw_done: c.draw_done,
        closed: c.closed,
        total_weight_g: rows.reduce((a, x) => a + (Number(x.weight_g) || 0), 0),
        entrants: entrantsOf(c.id).map((e) => ({ name: e.name, peg: e.peg })),
        catches: rows.map((x) => ({
          entrant: names.get(x.entrant_id) ?? null,
          weight_g: x.weight_g,
          pieces: Math.max(1, Number(x.pieces) || 1),
          species: x.species,
          recorded_at: x.recorded_at,
        })),
      };
    }),
  };
}

function downloadJson(data, filename) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari needs the URL to outlive the click
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// Helyi dátum, nem toISOString(): az UTC-ben éjfél után még az előző nap lenne.
function todayIso() {
  const d = new Date();
  return [d.getFullYear(), d.getMonth() + 1, d.getDate()]
    .map((n, i) => (i ? String(n).padStart(2, '0') : String(n))).join('-');
}

/* ---------- feedback ---------- */

function toast(text, undo) {
  const el = fromTemplate('tpl-toast');
  el.querySelector('.toast__text').textContent = text;
  const button = el.querySelector('.toast__action');
  if (undo) {
    button.addEventListener('click', () => { el.remove(); undo(); });
  } else {
    button.hidden = true;
  }
  const area = $('toast-area');
  area.appendChild(el);
  // never let the stack bury the page: only the two most recent stay
  while (area.children.length > 2) area.firstElementChild.remove();
  setTimeout(() => el.remove(), 5000);
}

function showError(err, retryFn) {
  console.error(err);
  $('error-text').textContent = err?.message || 'Nem sikerült menteni.';
  state.retryFn = retryFn || null;
  $('error-retry').hidden = !retryFn;
  $('error-banner').hidden = false;
}

function clearError() { $('error-banner').hidden = true; state.retryFn = null; }

/* ---------- routing ---------- */

async function route() {
  const admin = location.hash.replace(/^#/, '') === '/szervezo';
  state.view = admin ? 'admin' : 'public';
  $('view-public').hidden = admin;
  $('view-admin').hidden = !admin;
  setAutoRefresh(false);
  if (admin) await enterAdmin(); else await enterPublic();
}

/* ---------- public view ---------- */

async function enterPublic() {
  try {
    const c = await db.getActiveCompetition();
    if (!c) {
      $('pub-title').textContent = 'Nincs aktív verseny';
      $('pub-date').textContent = DEMO ? 'Demó mód' : '';
      $('pub-count').textContent = '0 nevező';
      state.competition = null; state.entrants = []; state.catches = [];
      renderPublic();
      return;
    }
    await fetchCompetition(c.id);
    renderPublic();
    setAutoRefresh(true);
    clearError();
  } catch (e) {
    showError(e, enterPublic);
  }
}

function renderPublic() {
  const c = state.competition;
  if (c) {
    $('pub-title').textContent = c.name;
    $('pub-date').textContent = formatDate(c.held_on) + (c.closed ? ' · lezárva' : '');
    $('pub-count').textContent = `${state.entrants.length} nevező`;
  }
  $('pub-total').innerHTML = `${fmtG(totalWeight())} <span class="unit">g</span>`;
  $('pub-fish').textContent = `${fishCount()} db`;
  $('pub-biggest').innerHTML = biggestHtml();
  renderStandings($('pub-rank'), $('pub-rank-empty'));
  renderPegs($('pub-pegs'), $('pub-pegs-empty'));
  $('pub-updated').textContent = `Frissítve: ${formatTime()}`;
}

function renderStandings(ol, emptyEl) {
  clearEl(ol);
  const list = standings();
  const hasCatches = state.catches.length > 0;
  emptyEl.textContent = isOver() ? 'Nem volt fogás.' : 'Még nincs fogás.';
  emptyEl.hidden = hasCatches;
  ol.hidden = !hasCatches;
  if (!hasCatches) return;
  for (const s of list) {
    const li = fromTemplate('tpl-rank-row');
    if (s.rank <= 3) li.classList.add(`is-top${s.rank}`);
    li.querySelector('.rank-row__pos').textContent = `${s.rank}.`;
    li.querySelector('.rank-row__name').textContent = s.entrant.name;
    li.querySelector('.rank-row__count b').textContent = String(s.count);
    li.querySelector('.rank-row__max b').textContent = s.biggest ? `${fmtG(s.biggest)} g` : '';
    li.querySelector('.rank-row__max').hidden = !s.biggest;
    li.querySelector('.rank-row__num').textContent = fmtG(s.total);
    ol.appendChild(li);
  }
}

function renderPegs(ul, emptyEl, editable = false) {
  clearEl(ul);
  const drawn = state.entrants.filter((n) => n.peg != null).sort((a, b) => a.peg - b.peg);
  emptyEl.hidden = drawn.length > 0;
  ul.hidden = drawn.length === 0;
  for (const n of drawn) {
    const li = fromTemplate(editable ? 'tpl-peg-row-edit' : 'tpl-peg-row');
    li.dataset.id = n.id;
    li.querySelector('.peg-row__num').textContent = n.peg;
    li.querySelector('.peg-row__name').textContent = n.name;
    ul.appendChild(li);
  }
}

function setAutoRefresh(on) {
  if (state.refreshTimer) { clearInterval(state.refreshTimer); state.refreshTimer = null; }
  if (on && AUTO_REFRESH_SEC > 0) {
    state.refreshTimer = setInterval(async () => {
      if (document.hidden || state.view !== 'public' || !state.competition) return;
      try { await fetchCompetition(state.competition.id); renderPublic(); clearError(); } catch (e) { console.warn(e); }
    }, AUTO_REFRESH_SEC * 1000);
  }
}

/* ---------- organizer view ---------- */

async function enterAdmin() {
  let saved = false;
  try { saved = localStorage.getItem(PIN_KEY) === '1'; } catch { /* private mode */ }
  state.unlocked = state.unlocked || saved;
  $('pin-gate').hidden = state.unlocked;
  $('admin-ui').hidden = !state.unlocked;
  if (!state.unlocked) { $('pin-input').focus(); return; }
  await loadAdmin();
}

async function loadAdmin() {
  try {
    state.competitions = await db.listCompetitions();
    state.anglers = await db.listAnglers();
    state.participation = await db.participationCounts();
    state.speciesCount = await db.speciesCounts();
    renderCompetitionSelect();
    const selected =
      state.competitionId && state.competitions.some((c) => c.id === state.competitionId)
        ? state.competitionId
        : (state.competitions.find((c) => c.active) || state.competitions[0] || {}).id || null;
    if (!selected) { renderEmptyAdmin(); return; }
    await switchCompetition(selected);
    clearError();
  } catch (e) {
    showError(e, loadAdmin);
  }
}

function renderEmptyAdmin() {
  state.competitionId = null; state.competition = null; state.entrants = []; state.catches = [];
  renderAdmin();
  $('entrant-empty').textContent = 'Hozz létre egy versenyt a + gombbal.';
  $('entrant-empty').hidden = false;
}

function renderCompetitionSelect() {
  const sel = $('competition-select');
  clearEl(sel);
  for (const c of state.competitions) {
    const o = document.createElement('option');
    o.value = c.id;
    const shortDate = String(c.held_on || '').slice(5).replace('-', '. ') + '.';
    o.textContent = `${c.name} · ${shortDate}${c.active ? ' (aktív)' : ''}`;
    sel.appendChild(o);
  }
  if (state.competitionId) sel.value = state.competitionId;
}

// The registry counts only follow finished competitions, so they are reloaded
// when one is closed or reopened, not after every entrant or catch.
async function refreshCounters() {
  try {
    state.anglers = await db.listAnglers();
    state.participation = await db.participationCounts();
    state.speciesCount = await db.speciesCounts();
  } catch { /* the next full load picks them up */ }
}

async function fetchCompetition(id) {
  const data = await db.loadCompetition(id);
  state.competition = data.competition;
  state.entrants = data.entrants;
  state.catches = data.catches;
  state.competitionId = id;
}

async function switchCompetition(id) {
  await fetchCompetition(id);
  state.pegCount = Math.max(state.competition.peg_count || 0, state.entrants.length);
  state.draw = null;
  $('competition-select').value = id;
  renderAdmin();
}

function renderAdmin() {
  const c = state.competition;
  $('competition-active').checked = !!c?.active;
  $('competition-active').disabled = !c;
  $('adm-count').textContent = `${state.entrants.length} nevező`;
  $('competition-closed-note').hidden = !c?.closed;
  $('competition-close').hidden = !c || !!c.closed;
  renderEntrants();
  renderDraw();
  renderAnglers();
  renderResults();
  setStep(state.step);
}

function setStep(step) {
  state.step = step;
  for (const p of document.querySelectorAll('.panel--step')) p.hidden = p.dataset.step !== step;
  for (const b of document.querySelectorAll('.tabbar__btn')) {
    b.classList.toggle('is-active', b.dataset.step === step);
    b.setAttribute('aria-current', b.dataset.step === step ? 'page' : 'false');
  }
  $('entrant-form').hidden = step !== 'entrants' || !state.competition;
  // the active switch is a setup control: on the other steps it would only take up space
  document.querySelector('.adm-sub').hidden = step !== 'entrants';
}

/* ---------- 1. entrants ---------- */

function renderEntrants() {
  const ol = $('entrant-list');
  clearEl(ol);
  const hasEntrants = state.entrants.length > 0;
  $('entrant-empty').hidden = hasEntrants;
  if (hasEntrants) $('entrant-empty').textContent = 'Írd be az első nevet lent.';
  ol.hidden = !hasEntrants;
  state.entrants.forEach((n, i) => {
    const li = fromTemplate('tpl-entrant-row');
    li.dataset.id = n.id;
    if (n._pending) li.classList.add('is-pending');
    li.querySelector('.avatar').textContent = (n.name || '?').trim().charAt(0).toUpperCase();
    li.querySelector('.entrant-row__name').textContent = n.name;
    li.querySelector('.entrant-row__meta').textContent = n.peg != null ? `${n.peg}. hely` : `${i + 1}.`;
    ol.appendChild(li);
  });
}

function renderSuggestions() {
  const input = $('entrant-input');
  const list = $('entrant-suggest');
  clearEl(list);
  const raw = input.value.trim();
  const q = normalize(raw);
  if (!q) { list.hidden = true; return; }

  const entered = new Set(state.entrants.map((n) => n.angler_id));
  // Someone is only remembered once they have a finished competition behind
  // them; until then the name lives on in this competition's entrant list, not
  // in the suggestions. Whoever is already entered here stays visible, so the
  // list can say so instead of silently offering them twice.
  const known = state.anglers.filter(
    (a) => (state.participation.get(a.id) || 0) > 0 || entered.has(a.id)
  );
  const matches = known
    .filter((a) => wordStartMatch(a.name, raw))
    .sort(
      (a, b) =>
        (state.participation.get(b.id) || 0) - (state.participation.get(a.id) || 0) ||
        a.name.localeCompare(b.name, 'hu')
    )
    .slice(0, 8);
  // only the visible names count: an unremembered one must still be addable
  const hasExact = matches.some((a) => normalize(a.name) === q);

  const rows = matches.map((a) => ({ angler: a }));
  if (!hasExact) {
    const fresh = { newName: raw };
    if (rows.length === 0) rows.unshift(fresh); else rows.push(fresh);
  }

  for (const row of rows) {
    const li = fromTemplate('tpl-suggest-row');
    const button = li.querySelector('.suggest__btn');
    if (row.newName) {
      li.querySelector('.suggest__name').textContent = `„${row.newName}” hozzáadása`;
      li.querySelector('.suggest__count').textContent = 'új horgász';
      button.addEventListener('click', () => addEntrant(null, row.newName));
    } else {
      const times = state.participation.get(row.angler.id) || 0;
      li.querySelector('.suggest__name').textContent = row.angler.name;
      if (entered.has(row.angler.id)) {
        li.classList.add('is-disabled');
        button.disabled = true;
        li.querySelector('.suggest__count').textContent = 'már nevezett';
      } else {
        li.querySelector('.suggest__count').textContent = times ? `${times} verseny` : 'új horgász';
        button.addEventListener('click', () => addEntrant(row.angler, row.angler.name));
      }
    }
    list.appendChild(li);
  }
  list.hidden = rows.length === 0;
}

async function addEntrant(angler, name) {
  const clean = (name || '').trim().replace(/\s+/g, ' ');
  if (!clean || !state.competitionId) return;
  if (angler && state.entrants.some((n) => n.angler_id === angler.id)) return;

  const input = $('entrant-input');
  input.value = '';
  $('entrant-suggest').hidden = true;
  input.focus();

  const tempId = `tmp-${Math.random().toString(36).slice(2)}`;
  state.entrants.push({ id: tempId, name: clean, angler_id: angler?.id || null, peg: null, _pending: true });
  renderEntrants();
  $('adm-count').textContent = `${state.entrants.length} nevező`;

  try {
    const a = angler || (await db.createAngler(clean));
    if (!state.anglers.some((x) => x.id === a.id)) state.anglers.push(a);
    const row = await db.addEntrant(state.competitionId, a.id, a.name);
    const i = state.entrants.findIndex((n) => n.id === tempId);
    if (i >= 0) state.entrants[i] = row;
    state.pegCount = Math.max(state.pegCount, state.entrants.length);
    renderEntrants();
    renderDraw();
    renderAnglers();
    clearError();
  } catch (e) {
    state.entrants = state.entrants.filter((n) => n.id !== tempId);
    renderEntrants();
    $('adm-count').textContent = `${state.entrants.length} nevező`;
    showError(e, () => addEntrant(angler, clean));
  }
}

async function removeEntrant(id) {
  const i = state.entrants.findIndex((n) => n.id === id);
  if (i < 0) return;
  const row = state.entrants[i];
  const ownCatches = state.catches.filter((c) => c.entrant_id === id);

  if (ownCatches.length && !confirm(`${row.name} ${ownCatches.length} fogása is törlődik. Biztosan törlöd?`)) return;

  state.entrants.splice(i, 1);
  if (ownCatches.length) state.catches = state.catches.filter((c) => c.entrant_id !== id);
  renderEntrants();
  renderAnglers();
  renderResults();
  $('adm-count').textContent = `${state.entrants.length} nevező`;

  try {
    await db.removeEntrant(id);
    // Undo is offered only if no catches were lost along with the entrant.
    if (ownCatches.length === 0 && row.angler_id) {
      toast(`${row.name} törölve`, () => addEntrant({ id: row.angler_id, name: row.name }, row.name));
    } else {
      toast(`${row.name} törölve`);
    }
    clearError();
  } catch (e) {
    state.entrants.splice(i, 0, row);
    state.catches.push(...ownCatches);
    renderEntrants();
    renderAnglers();
    renderResults();
    $('adm-count').textContent = `${state.entrants.length} nevező`;
    showError(e, () => removeEntrant(id));
  }
}

/* ---------- 2. peg draw ---------- */

function renderDraw() {
  const n = state.entrants.length;
  state.pegCount = Math.max(state.pegCount, n);
  $('pegs-count').textContent = state.pegCount;
  $('pegs-minus').disabled = state.pegCount <= n;
  $('draw-start').disabled = n === 0 || !!state.competition?.closed;

  const done = !!state.competition?.draw_done;
  const inProgress = !!state.draw;
  $('draw-empty').hidden = inProgress || done || n === 0;
  if (n === 0) {
    $('draw-empty').hidden = false;
    $('draw-empty').textContent = 'Előbb vedd fel a nevezőket.';
  } else {
    $('draw-empty').textContent = 'Indítsd el a sorsolást.';
  }
  $('reveal-card').hidden = !inProgress;
  $('draw-progress').hidden = !inProgress;
  $('draw-next').hidden = !inProgress;
  $('draw-start').hidden = inProgress;
  $('draw-start').textContent = done ? 'Újrasorsolás' : 'Sorsolás indítása';

  const result = $('draw-result');
  if (inProgress) { result.hidden = true; clearEl(result); return; }
  renderPegs(result, $('draw-empty'));
  if (!done) { result.hidden = true; }
  else { $('draw-empty').hidden = true; }
}

function startDraw() {
  if (!state.entrants.length) return;
  if (state.competition?.draw_done && !confirm('Újrasorsolod? A mostani helyek elvesznek.')) return;
  const pegs = shuffle(Array.from({ length: state.pegCount }, (_, i) => i + 1));
  const pairs = shuffle(state.entrants.slice()).map((n, i) => ({ entrantId: n.id, name: n.name, peg: pegs[i] }));
  state.draw = { pairs, i: 0 };
  renderDraw();
  showRevealCard();
}

function showRevealCard() {
  const d = state.draw;
  if (!d) return;
  const p = d.pairs[d.i];
  $('reveal-peg').textContent = p.peg;
  $('reveal-name').textContent = p.name;
  $('draw-progress').textContent = `${d.i + 1} / ${d.pairs.length}`;
  $('draw-next').textContent = d.i === d.pairs.length - 1 ? 'Mentés' : 'Következő';
  const card = $('reveal-card');
  card.hidden = true;
  void card.offsetWidth;   // reflow, so that the entrance animation replays
  card.hidden = false;
}

async function drawNext() {
  const d = state.draw;
  if (!d) return;
  if (d.i < d.pairs.length - 1) { d.i += 1; showRevealCard(); return; }

  const pairs = d.pairs.map((p) => ({ id: p.entrantId, peg: p.peg }));
  $('draw-next').disabled = true;
  try {
    await db.setPegCount(state.competitionId, state.pegCount);
    await db.savePegs(state.competitionId, pairs);
    state.draw = null;
    await fetchCompetition(state.competitionId);
    renderAdmin();
    toast('Helyek elmentve');
    clearError();
  } catch (e) {
    showError(e, drawNext);
  } finally {
    $('draw-next').disabled = false;
  }
}

/* ---------- 3. catches ---------- */

function renderAnglers() {
  const ul = $('angler-list');
  clearEl(ul);
  const hasEntrants = state.entrants.length > 0;
  $('angler-empty').hidden = hasEntrants;
  ul.hidden = !hasEntrants;
  if (!hasEntrants) return;

  const rows = standings();
  const leader = Math.max(...rows.map((s) => s.total), 0);
  const ordered = rows.slice().sort((a, b) => {
    const ap = a.entrant.peg ?? 1e9, bp = b.entrant.peg ?? 1e9;
    return ap - bp || a.entrant.name.localeCompare(b.entrant.name, 'hu');
  });

  for (const s of ordered) {
    const li = fromTemplate('tpl-angler-card');
    li.dataset.id = s.entrant.id;
    const card = li.querySelector('.angler-card');
    if (leader > 0 && s.total === leader) card.classList.add('is-leader');
    li.querySelector('.peg-badge').textContent = s.entrant.peg ?? '–';
    li.querySelector('.angler-card__name').textContent = s.entrant.name;
    li.querySelector('.angler-card__count b').textContent = String(s.count);
    li.querySelector('.angler-card__max b').textContent = s.biggest ? `${fmtG(s.biggest)} g` : '';
    li.querySelector('.angler-card__count').hidden = !s.count;
    li.querySelector('.angler-card__max').hidden = !s.biggest;
    const none = li.querySelector('.angler-card__none');
    none.textContent = isOver() ? 'nem fogott' : 'még nincs fogás';
    none.hidden = s.count > 0;
    li.querySelector('.angler-card__weight').textContent = `${fmtG(s.total)} g`;
    li.querySelector('.bar__fill').style.width = leader > 0 ? `${Math.round((s.total / leader) * 100)}%` : '0%';
    ul.appendChild(li);
  }
}

/* Two popups. The angler's sheet lists what they have caught, heaviest first,
   with "Új fogás" above it. That button and the pencil on a row both open the
   same form on top of the list: empty for a new catch, filled in for an old
   one. The form is rendered in advance and only shown, so focus (and with it
   the keypad) reaches the weight field still inside the tap event. */

function anglerTotals(entrantId) {
  const own = state.catches.filter((c) => c.entrant_id === entrantId);
  return { count: own.length, total: own.reduce((a, c) => a + (Number(c.weight_g) || 0), 0) };
}

function openSheet(entrantId) {
  const n = state.entrants.find((x) => x.id === entrantId);
  if (!n) return;
  state.sheetEntrantId = entrantId;
  renderAnglerSheet();
  $('sheet-backdrop').hidden = false;
  $('angler-sheet').hidden = false;
  document.body.classList.add('sheet-open');
}

function renderAnglerSheet() {
  const n = state.entrants.find((x) => x.id === state.sheetEntrantId);
  if (!n) return;
  const { count, total } = anglerTotals(n.id);
  $('angler-sheet-title').textContent = n.name;
  $('sheet-who').textContent = [
    n.peg != null ? `${n.peg}. hely` : null,
    `${count} hal`,
    `${fmtG(total)} g`,
  ].filter(Boolean).join(' · ');
  renderCatchList();
}

function closeSheet() {
  closeCatchForm();
  $('angler-sheet').hidden = true;
  $('sheet-backdrop').hidden = true;
  document.body.classList.remove('sheet-open');
  state.sheetEntrantId = null;
}

/* the form on top: editing is the same form with the values already in it */
function setPieces(n) {
  state.catchPieces = Math.min(999, Math.max(1, Math.round(n) || 1));
  $('catch-pieces').textContent = String(state.catchPieces);
  $('pieces-minus').disabled = state.catchPieces <= 1;
}

function openCatchForm(editing) {
  const n = state.entrants.find((x) => x.id === state.sheetEntrantId);
  if (!n) return;
  state.editingCatchId = editing?.id ?? null;
  setPieces(editing?.pieces ?? 1);
  $('sheet-title').textContent = editing ? 'Fogás módosítása' : 'Új fogás';
  $('catch-who').textContent = n.name;
  $('catch-delete').hidden = !editing;
  $('catch-weight').value = editing ? String(editing.weight_g) : '';
  state.selectedSpecies = editing?.species || '';
  $('species-search').value = '';
  renderSpeciesChips();
  $('catch-backdrop').hidden = false;
  $('catch-sheet').hidden = false;
  document.body.classList.add('sheet-open');
  const input = $('catch-weight');
  input.focus();
  input.select?.();
}

function closeCatchForm() {
  $('catch-sheet').hidden = true;
  $('catch-backdrop').hidden = true;
  state.editingCatchId = null;
  $('catch-delete').hidden = true;
}

function startEditingCatch(id) {
  const c = state.catches.find((x) => x.id === id);
  if (!c || c._pending) return;
  openCatchForm(c);
}

/* ---------- the other two sheets: competition and entrant ---------- */

function openSideSheet(id, backdropId) {
  $(backdropId).hidden = false;
  $(id).hidden = false;
  document.body.classList.add('sheet-open');
}

function closeSideSheet(id, backdropId) {
  $(id).hidden = true;
  $(backdropId).hidden = true;
  if ($('catch-sheet').hidden && $('angler-sheet').hidden) document.body.classList.remove('sheet-open');
}

function openCompetitionSheet(mode) {
  const c = state.competition;
  state.competitionSheetMode = mode;
  const isNew = mode === 'new';
  if (!isNew && !c) return;
  $('competition-sheet-title').textContent = isNew ? 'Új verseny' : 'Verseny módosítása';
  const localDate = todayIso();
  $('competition-name').value = isNew ? '' : c.name;
  $('competition-date').value = isNew ? localDate : (c.held_on || localDate);
  $('danger-zone').hidden = isNew;
  $('danger-zone').open = false;
  $('delete-confirm').value = '';
  $('competition-delete').disabled = true;
  $('delete-name').textContent = c ? c.name : '–';
  openSideSheet('competition-sheet', 'competition-backdrop');
  $('competition-name').focus();
}

function openEntrantSheet(entrantId) {
  const n = state.entrants.find((x) => x.id === entrantId);
  if (!n || n._pending) return;
  state.editingEntrantId = entrantId;
  $('entrant-name').value = n.name;
  $('entrant-peg').value = n.peg != null ? String(n.peg) : '';
  openSideSheet('entrant-sheet', 'entrant-backdrop');
  $('entrant-name').focus();
}

function speciesOrder() {
  const counts = state.speciesCount;
  const byKey = new Map(SPECIES.map((s, i) => [normalize(s), { name: s, order: i, count: 0 }]));
  for (const [species, count] of counts) {
    if (!species) continue;
    const k = normalize(species);
    const existing = byKey.get(k);
    if (existing) existing.count += count;
    else byKey.set(k, { name: species, order: 1e6, count });
  }
  return [...byKey.values()].sort((a, b) => b.count - a.count || a.order - b.order || a.name.localeCompare(b.name, 'hu'));
}

function renderSpeciesChips() {
  const box = $('species-chips');
  clearEl(box);
  const q = $('species-search').value.trim();
  const filtered = q
    ? speciesOrder().filter((s) => wordStartMatch(s.name, q) || normalize(s.name).includes(normalize(q)))
    : speciesOrder();
  for (const s of filtered.slice(0, 60)) {
    const chip = fromTemplate('tpl-chip-select');
    chip.textContent = s.name;
    chip.dataset.species = s.name;
    if (normalize(s.name) === normalize(state.selectedSpecies)) chip.classList.add('is-selected');
    chip.addEventListener('click', () => {
      state.selectedSpecies = state.selectedSpecies === s.name ? '' : s.name;
      renderSpeciesChips();
    });
    box.appendChild(chip);
  }
}

function renderCatchList() {
  const ul = $('catch-list');
  clearEl(ul);
  // heaviest first, so the biggest fish of the day is at the top
  const own = state.catches
    .filter((c) => c.entrant_id === state.sheetEntrantId)
    .sort((a, b) => b.weight_g - a.weight_g || new Date(b.recorded_at) - new Date(a.recorded_at));
  $('catch-empty').textContent = isOver() ? 'Nem fogott halat.' : 'Még nincs fogása.';
  $('catch-empty').hidden = own.length > 0;
  ul.hidden = own.length === 0;
  for (const c of own) {
    const li = fromTemplate('tpl-catch-row');
    li.dataset.id = c.id;
    if (c._pending) li.classList.add('is-pending');
    li.querySelector('.catch-row__weight').textContent = `${fmtG(c.weight_g)} g`;
    li.querySelector('.catch-row__species').textContent = c.species || '—';
    const pieces = Math.max(1, Number(c.pieces) || 1);
    const piecesEl = li.querySelector('.catch-row__pieces');
    piecesEl.textContent = pieces > 1 ? `${pieces} db` : '';
    piecesEl.hidden = pieces === 1;
    const time = li.querySelector('.catch-row__time');
    time.textContent = formatTime(c.recorded_at);
    time.dateTime = c.recorded_at || '';
    ul.appendChild(li);
  }
}

async function saveCatch() {
  const entrantId = state.sheetEntrantId;
  const n = state.entrants.find((x) => x.id === entrantId);
  if (!n) return;
  const weight = parseGrams($('catch-weight').value);
  if (!Number.isFinite(weight) || weight <= 0) {
    $('catch-weight').focus();
    toast('Írd be a súlyt grammban, pl. 1250.');
    return;
  }
  const species = state.selectedSpecies || $('species-search').value.trim();
  const pieces = state.catchPieces || 1;

  if (state.editingCatchId) return updateCatch(state.editingCatchId, weight, species, pieces);

  const tempId = `tmp-${Math.random().toString(36).slice(2)}`;
  const pending = {
    id: tempId, entrant_id: entrantId, weight_g: weight, species, pieces,
    recorded_at: new Date().toISOString(), _pending: true,
  };
  state.catches.push(pending);
  closeCatchForm();
  renderAnglerSheet();
  renderAnglers();
  renderResults();

  try {
    const row = await db.addCatch(state.competitionId, entrantId, weight, species, pieces);
    const i = state.catches.findIndex((c) => c.id === tempId);
    if (i >= 0) state.catches[i] = row;

    if (state.sheetEntrantId) renderAnglerSheet();
    renderAnglers();
    renderResults();
    const what = `${fmtG(weight)} g${pieces > 1 ? ` (${pieces} db)` : ''}${species ? ' ' + species : ''}`;
    toast(`Rögzítve: ${n.name} – ${what}`, () => removeCatch(row.id, true));
    clearError();
  } catch (e) {
    state.catches = state.catches.filter((c) => c.id !== tempId);
    if (state.sheetEntrantId) renderAnglerSheet();
    renderAnglers();
    renderResults();
    showError(e, () => {
      state.sheetEntrantId = entrantId;
      state.selectedSpecies = species;
      setPieces(pieces);
      $('catch-weight').value = String(weight);
      return saveCatch();
    });
  }
}

async function updateCatch(id, weight, species, pieces) {
  const i = state.catches.findIndex((c) => c.id === id);
  if (i < 0) return;
  const before = state.catches[i];
  state.catches[i] = { ...before, weight_g: weight, species, pieces };
  closeCatchForm();
  renderAnglerSheet();
  renderAnglers();
  renderResults();
  try {
    const row = await db.updateCatch(id, weight, species, pieces);
    const j = state.catches.findIndex((c) => c.id === id);
    if (j >= 0) state.catches[j] = row;
    if (state.sheetEntrantId) renderAnglerSheet();
    renderAnglers();
    renderResults();
    clearError();
    toast(`Módosítva: ${fmtG(weight)} g${pieces > 1 ? ` (${pieces} db)` : ''}${species ? ' ' + species : ''}`);
  } catch (e) {
    const j = state.catches.findIndex((c) => c.id === id);
    if (j >= 0) state.catches[j] = before;
    if (state.sheetEntrantId) renderAnglerSheet();
    renderAnglers();
    renderResults();
    showError(e, null);
  }
}

async function saveEntrantEdit() {
  const id = state.editingEntrantId;
  const n = state.entrants.find((x) => x.id === id);
  if (!n) return;
  const name = $('entrant-name').value.trim().replace(/\s+/g, ' ');
  const pegText = $('entrant-peg').value.trim();
  if (!name) { $('entrant-name').focus(); toast('A név nem lehet üres.'); return; }
  if (pegText && !/^\d{1,3}$/.test(pegText)) { $('entrant-peg').focus(); toast('A hely egy szám legyen.'); return; }
  const peg = pegText === '' ? null : Number(pegText);

  try {
    let row = n;
    if (name !== n.name) row = await db.renameEntrant(id, name);
    if (peg !== (n.peg ?? null)) row = await db.setPeg(id, peg);
    const i = state.entrants.findIndex((x) => x.id === id);
    if (i >= 0) state.entrants[i] = row;
    state.entrants.sort((a, b) => (a.peg ?? Infinity) - (b.peg ?? Infinity) || a.name.localeCompare(b.name, 'hu'));
    closeSideSheet('entrant-sheet', 'entrant-backdrop');
    await refreshCounters();
    renderAdmin();
    clearError();
    toast('Módosítva.');
  } catch (e) {
    showError(e, null);
  }
}

async function saveCompetitionSheet() {
  const name = $('competition-name').value.trim();
  const heldOn = $('competition-date').value;
  if (!name) { $('competition-name').focus(); toast('Adj nevet a versenynek.'); return; }
  if (!heldOn) { $('competition-date').focus(); toast('Válassz dátumot.'); return; }
  try {
    if (state.competitionSheetMode === 'new') {
      const c = await db.createCompetition({ name, heldOn });
      state.competitionId = c.id;
      if (!state.competitions.some((x) => x.active)) await db.setActive(c.id);
      closeSideSheet('competition-sheet', 'competition-backdrop');
      await loadAdmin();
      setStep('entrants');
      $('entrant-input').focus();
    } else {
      await db.editCompetition(state.competitionId, { name, heldOn });
      closeSideSheet('competition-sheet', 'competition-backdrop');
      await loadAdmin();
      toast('Módosítva.');
    }
    clearError();
  } catch (e) { showError(e, null); }
}

async function removeCatch(id, silent) {
  const i = state.catches.findIndex((c) => c.id === id);
  if (i < 0) return;
  const row = state.catches[i];
  state.catches.splice(i, 1);
  renderAnglers();
  renderResults();
  if (state.sheetEntrantId) renderAnglerSheet();
  try {
    await db.removeCatch(id);

    if (!silent) toast(`${fmtG(row.weight_g)} g törölve`);
    clearError();
  } catch (e) {
    state.catches.splice(i, 0, row);
    renderAnglers();
    renderResults();
    if (state.sheetEntrantId) renderAnglerSheet();
    showError(e, () => removeCatch(id, silent));
  }
}

/* ---------- 4. results ---------- */

function renderResults() {
  const list = standings().filter((s) => s.total > 0);
  for (const place of [1, 2, 3]) {
    const column = $(`podium-${place}`);
    const s = list.find((x) => x.rank === place);
    column.hidden = !s;
    if (s) {
      column.querySelector('.podium__name').textContent = s.entrant.name;
      column.querySelector('.podium__weight').textContent = `${fmtG(s.total)} g`;
    }
  }
  $('podium').hidden = list.length === 0;
  renderStandings($('adm-rank'), $('adm-rank-empty'));
  $('adm-total').innerHTML = `${fmtG(totalWeight())} <span class="unit">g</span>`;
  $('adm-fish').textContent = `${fishCount()} db`;
  $('adm-biggest').innerHTML = biggestHtml();
}

/* ---------- events ---------- */

function wireEvents() {
  // public tabs
  $('pub-tabs').addEventListener('click', (e) => {
    const button = e.target.closest('[data-ptab]');
    if (!button) return;
    state.publicTab = button.dataset.ptab;
    for (const b of $('pub-tabs').querySelectorAll('[data-ptab]')) {
      const active = b.dataset.ptab === state.publicTab;
      b.classList.toggle('is-active', active);
      b.setAttribute('aria-selected', String(active));
    }
    $('pub-panel-results').hidden = state.publicTab !== 'results';
    $('pub-panel-pegs').hidden = state.publicTab !== 'pegs';
  });
  $('pub-refresh').addEventListener('click', enterPublic);

  // sign-in
  let pinBusy = false;
  $('pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    // checking the hash takes a moment; a second submit meanwhile would clear
    // the field under the first one
    if (pinBusy) return;
    pinBusy = true;

    const button = e.target.querySelector('button[type=submit]');
    const input = $('pin-input');
    const label = button.textContent;
    const typed = input.value;
    button.disabled = true;
    input.disabled = true;
    button.textContent = 'Ellenőrzés…';

    let ok = false;
    let message = 'Hibás kód.';
    try {
      ok = await verifyPin(typed);
    } catch (err) {
      message = err.message;
    }

    button.disabled = false;
    input.disabled = false;
    button.textContent = label;
    pinBusy = false;
    $('pin-error').textContent = message;
    $('pin-error').hidden = ok;
    input.value = '';
    if (!ok) { input.focus(); return; }
    state.unlocked = true;
    try { localStorage.setItem(PIN_KEY, '1'); } catch { /* private mode */ }
    await enterAdmin();
  });

  // competition
  $('competition-select').addEventListener('change', async (e) => {
    try { await switchCompetition(e.target.value); clearError(); } catch (err) { showError(err, loadAdmin); }
  });
  $('competition-new').addEventListener('click', () => openCompetitionSheet('new'));
  $('competition-active').addEventListener('change', async (e) => {
    if (!state.competitionId) return;
    if (!e.target.checked) {
      // It cannot be switched off: one of the competitions has to be active.
      e.target.checked = true;
      toast('Kapcsold be a másik versenynél.');
      return;
    }
    e.target.disabled = true;
    try {
      await db.setActive(state.competitionId);
      state.competitions = await db.listCompetitions();
      await fetchCompetition(state.competitionId);
      renderCompetitionSelect();
      renderAdmin();
      toast('Ez látszik a nyilvános oldalon');
      clearError();
    } catch (err) {
      e.target.checked = false;
      showError(err, null);
    } finally {
      e.target.disabled = false;
    }
  });
  $('competition-close').addEventListener('click', async () => {
    if (!confirm('Lezárod a versenyt? Utána nem lehet fogást rögzíteni.')) return;
    try {
      await db.closeCompetition(state.competitionId);
      await fetchCompetition(state.competitionId);
      await refreshCounters();
      renderAdmin();
      clearError();
      toast('A verseny lezárva.');
    } catch (e) { showError(e, null); }
  });
  $('competition-export').addEventListener('click', async (e) => {
    const button = e.currentTarget;
    button.disabled = true;
    try {
      const raw = await db.exportEverything();
      downloadJson(buildExport(raw), `horgaszverseny-${todayIso()}.json`);
      clearError();
      toast('Adatok mentve.');
    } catch (err) { showError(err, null); } finally { button.disabled = false; }
  });

  // the delete button only wakes up once the competition's name is typed out
  $('delete-confirm').addEventListener('input', (e) => {
    const typed = e.target.value.trim().toLowerCase();
    const name = (state.competition?.name ?? '').trim().toLowerCase();
    $('competition-delete').disabled = !name || typed !== name;
  });

  $('competition-delete').addEventListener('click', async (e) => {
    const c = state.competition;
    if (!c) return;
    if (!confirm(`Véglegesen törlöd: „${c.name}”?\n\nNem vonható vissza.`)) return;
    e.target.disabled = true;
    try {
      await db.deleteCompetition(c.id);
      state.competitionId = null;
      closeSideSheet('competition-sheet', 'competition-backdrop');
      await loadAdmin();
      setStep('entrants');
      clearError();
      toast(`„${c.name}” törölve.`);
    } catch (err) {
      e.target.disabled = false;
      showError(err, null);
    }
  });

  $('competition-reopen').addEventListener('click', async () => {
    try {
      await db.reopenCompetition(state.competitionId);
      await fetchCompetition(state.competitionId);
      await refreshCounters();
      renderAdmin();
      clearError();
      toast('A verseny újra nyitva.');
    } catch (e) { showError(e, null); }
  });

  // steps
  $('tabbar').addEventListener('click', (e) => {
    const button = e.target.closest('[data-step]');
    if (button) setStep(button.dataset.step);
  });

  // entrants
  const nameInput = $('entrant-input');
  nameInput.addEventListener('input', renderSuggestions);
  // tapping a suggestion must not take focus away from the field (so the keyboard stays open)
  $('entrant-suggest').addEventListener('pointerdown', (e) => e.preventDefault());
  $('entrant-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const first = $('entrant-suggest').querySelector('.suggest__btn:not([disabled])');
    if (first) first.click();
    else addEntrant(null, nameInput.value);
  });
  $('entrant-list').addEventListener('click', (e) => {
    const button = e.target.closest('[data-act="edit"]');
    if (button) openEntrantSheet(button.closest('.entrant-row').dataset.id);
  });
  $('draw-result').addEventListener('click', (e) => {
    const button = e.target.closest('[data-act="edit"]');
    if (button) openEntrantSheet(button.closest('.peg-row').dataset.id);
  });

  // entrant sheet
  $('entrant-sheet-close').addEventListener('click', () => closeSideSheet('entrant-sheet', 'entrant-backdrop'));
  $('entrant-backdrop').addEventListener('click', () => closeSideSheet('entrant-sheet', 'entrant-backdrop'));
  $('entrant-edit-form').addEventListener('submit', (e) => { e.preventDefault(); saveEntrantEdit(); });
  $('entrant-delete').addEventListener('click', () => {
    const id = state.editingEntrantId;
    closeSideSheet('entrant-sheet', 'entrant-backdrop');
    if (id) removeEntrant(id);
  });

  // competition sheet
  $('competition-edit').addEventListener('click', () => openCompetitionSheet('edit'));
  $('competition-sheet-close').addEventListener('click', () => closeSideSheet('competition-sheet', 'competition-backdrop'));
  $('competition-backdrop').addEventListener('click', () => closeSideSheet('competition-sheet', 'competition-backdrop'));
  $('competition-form').addEventListener('submit', (e) => { e.preventDefault(); saveCompetitionSheet(); });

  // peg draw
  $('pegs-minus').addEventListener('click', () => {
    state.pegCount = Math.max(state.entrants.length, state.pegCount - 1);
    renderDraw();
  });
  $('pegs-plus').addEventListener('click', () => {
    state.pegCount = Math.min(99, state.pegCount + 1);
    renderDraw();
  });
  $('draw-start').addEventListener('click', startDraw);
  $('draw-next').addEventListener('click', drawNext);

  // catches
  $('angler-list').addEventListener('click', (e) => {
    const card = e.target.closest('.angler-card');
    if (!card) return;
    if (state.competition?.closed) { toast('A verseny le van zárva.'); return; }
    openSheet(card.closest('.angler-item').dataset.id);
  });
  $('sheet-close').addEventListener('click', closeSheet);
  $('sheet-backdrop').addEventListener('click', closeSheet);
  $('catch-form').addEventListener('submit', (e) => { e.preventDefault(); saveCatch(); });
  $('species-search').addEventListener('input', renderSpeciesChips);
  $('species-search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const first = $('species-chips').querySelector('.chip-select');
    if (first) { state.selectedSpecies = first.dataset.species; renderSpeciesChips(); }
    $('catch-weight').focus();
  });
  $('catch-list').addEventListener('click', (e) => {
    const button = e.target.closest('[data-act="edit"]');
    if (button) startEditingCatch(button.closest('.catch-row').dataset.id);
  });
  $('catch-new').addEventListener('click', () => openCatchForm(null));
  $('pieces-minus').addEventListener('click', () => setPieces(state.catchPieces - 1));
  $('pieces-plus').addEventListener('click', () => setPieces(state.catchPieces + 1));
  $('catch-sheet-close').addEventListener('click', closeCatchForm);
  $('catch-backdrop').addEventListener('click', closeCatchForm);
  $('catch-delete').addEventListener('click', () => {
    const id = state.editingCatchId;
    closeCatchForm();
    renderAnglerSheet();
    if (id) removeCatch(id);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (!$('catch-sheet').hidden) closeCatchForm();
    else if (!$('angler-sheet').hidden) closeSheet();
    else if (!$('entrant-sheet').hidden) closeSideSheet('entrant-sheet', 'entrant-backdrop');
    else if (!$('competition-sheet').hidden) closeSideSheet('competition-sheet', 'competition-backdrop');
  });

  // error banner
  $('error-retry').addEventListener('click', () => {
    const fn = state.retryFn;
    clearError();
    if (fn) fn();
  });

  window.addEventListener('hashchange', route);
}

/* ---------- startup ---------- */

async function boot() {
  document.documentElement.classList.remove('no-js');
  wireEvents();
  await route();
  $('boot').hidden = true;
}

boot();
