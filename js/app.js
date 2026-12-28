/* Horgászverseny – felület és állapotkezelés.
   Nyilvános nézet: #/   ·   Szervezői nézet: #/szervezo
   Az adatokat a db.js szolgálja ki (Supabase vagy demó). */

import { SZERVEZO_PIN, AUTO_REFRESH_SEC } from './config.js';
import { db, DEMO } from './db.js';
import { FAJOK, normalize, szoKezdoEgyezes } from './fajok.js';

const $ = (id) => document.getElementById(id);
const PIN_KULCS = 'horgaszverseny.pin.ok';

const state = {
  nezet: 'public',
  belepve: false,
  versenyek: [],
  versenyId: null,
  verseny: null,
  nevezok: [],
  fogasok: [],
  horgaszok: [],
  reszvetel: new Map(),
  fajSzam: new Map(),
  lepes: 'nevezok',
  pubFul: 'eredmeny',
  helyekSzama: 0,
  sorsolas: null,       // { parok: [{nevezoId, nev, hely}], i }
  lapNevezoId: null,    // melyik horgász fogáslapja van nyitva
  valasztottFaj: '',
  ujraFn: null,         // a hibasáv "Újra" gombja ezt hívja
  frissitoId: null,
};

/* ---------- segédek ---------- */

const kg = (n) =>
  Number(n || 0).toLocaleString('hu-HU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function kgErtek(szoveg) {
  const tisztitott = String(szoveg || '').trim().replace(',', '.').replace(/\s/g, '');
  const n = Number(tisztitott);
  return Number.isFinite(n) ? n : NaN;
}

function datumSzoveg(d) {
  if (!d) return '';
  try {
    return new Intl.DateTimeFormat('hu-HU', { year: 'numeric', month: 'long', day: 'numeric' })
      .format(new Date(d));
  } catch { return String(d); }
}

function oraPerc(d = new Date()) {
  return new Intl.DateTimeFormat('hu-HU', { hour: '2-digit', minute: '2-digit' }).format(new Date(d));
}

function keverj(tomb) {
  const t = tomb.slice();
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

function urits(el) { while (el.firstChild) el.removeChild(el.firstChild); }

function sablon(id) { return $(id).content.firstElementChild.cloneNode(true); }

/* ---------- állás számítása ---------- */

function allas() {
  const sorok = new Map(
    state.nevezok.map((n) => [n.id, { nevezo: n, darab: 0, ossz: 0, legnagyobb: 0 }])
  );
  for (const f of state.fogasok) {
    const s = sorok.get(f.nevezo_id);
    if (!s) continue;
    const w = Number(f.suly_kg) || 0;
    s.darab += 1;
    s.ossz += w;
    if (w > s.legnagyobb) s.legnagyobb = w;
  }
  const lista = [...sorok.values()].sort(
    (a, b) =>
      b.ossz - a.ossz ||
      b.legnagyobb - a.legnagyobb ||
      b.darab - a.darab ||
      a.nevezo.nev.localeCompare(b.nevezo.nev, 'hu')
  );
  let elozo = null, hely = 0;
  lista.forEach((s, i) => {
    if (elozo === null || s.ossz !== elozo) hely = i + 1;
    s.helyezes = hely;
    elozo = s.ossz;
  });
  return lista;
}

const osszSuly = () => state.fogasok.reduce((a, f) => a + (Number(f.suly_kg) || 0), 0);

/* ---------- visszajelzések ---------- */

function uzenet(szoveg, visszavonas) {
  const el = sablon('tpl-toast');
  el.querySelector('.toast__text').textContent = szoveg;
  const gomb = el.querySelector('.toast__action');
  if (visszavonas) {
    gomb.addEventListener('click', () => { el.remove(); visszavonas(); });
  } else {
    gomb.hidden = true;
  }
  $('toast-area').appendChild(el);
  setTimeout(() => el.remove(), 5000);
}

function hiba(err, ujraFn) {
  console.error(err);
  $('error-text').textContent = err?.message || 'Nem sikerült menteni – nincs internet?';
  state.ujraFn = ujraFn || null;
  $('error-retry').hidden = !ujraFn;
  $('error-banner').hidden = false;
}

function hibaEl() { $('error-banner').hidden = true; state.ujraFn = null; }

/* ---------- útvonal ---------- */

async function utvonal() {
  const admin = location.hash.replace(/^#/, '') === '/szervezo';
  state.nezet = admin ? 'admin' : 'public';
  $('view-public').hidden = admin;
  $('view-admin').hidden = !admin;
  allitsFrissitot(false);
  if (admin) await adminBe(); else await publikusBe();
}

/* ---------- nyilvános nézet ---------- */

async function publikusBe() {
  try {
    const v = await db.getAktivVerseny();
    if (!v) {
      $('pub-title').textContent = 'Nincs aktív verseny';
      $('pub-date').textContent = DEMO ? 'Demó mód' : '';
      $('pub-count').textContent = '0 nevező';
      state.verseny = null; state.nevezok = []; state.fogasok = [];
      publikusRajzol();
      return;
    }
    await versenytTolt(v.id);
    publikusRajzol();
    allitsFrissitot(true);
    hibaEl();
  } catch (e) {
    hiba(e, publikusBe);
  }
}

function publikusRajzol() {
  const v = state.verseny;
  if (v) {
    $('pub-title').textContent = v.nev;
    $('pub-date').textContent = datumSzoveg(v.datum) + (v.lezarva ? ' · lezárva' : '');
    $('pub-count').textContent = `${state.nevezok.length} nevező`;
  }
  $('pub-total').innerHTML = `${kg(osszSuly())} <span class="unit">kg</span>`;
  $('pub-fish').textContent = `${state.fogasok.length} db`;
  allastRajzol($('pub-rank'), $('pub-rank-empty'));
  helyeketRajzol($('pub-pegs'), $('pub-pegs-empty'));
  $('pub-updated').textContent = `Frissítve: ${oraPerc()}`;
}

function allastRajzol(ol, uresEl) {
  urits(ol);
  const lista = allas();
  const vanFogas = state.fogasok.length > 0;
  uresEl.hidden = vanFogas;
  ol.hidden = !vanFogas;
  if (!vanFogas) return;
  for (const s of lista) {
    const li = sablon('tpl-rank-row');
    if (s.helyezes <= 3) li.classList.add(`is-top${s.helyezes}`);
    li.querySelector('.rank-row__pos').textContent = `${s.helyezes}.`;
    li.querySelector('.rank-row__name').textContent = s.nevezo.nev;
    li.querySelector('.rank-row__peg').textContent = s.nevezo.hely ? `${s.nevezo.hely}. hely` : '';
    li.querySelector('.rank-row__count').textContent = `${s.darab} hal`;
    li.querySelector('.rank-row__weight').textContent = `${kg(s.ossz)} kg`;
    ol.appendChild(li);
  }
}

function helyeketRajzol(ul, uresEl) {
  urits(ul);
  const vannak = state.nevezok.filter((n) => n.hely != null).sort((a, b) => a.hely - b.hely);
  uresEl.hidden = vannak.length > 0;
  ul.hidden = vannak.length === 0;
  for (const n of vannak) {
    const li = sablon('tpl-peg-row');
    li.querySelector('.peg-row__num').textContent = n.hely;
    li.querySelector('.peg-row__name').textContent = n.nev;
    ul.appendChild(li);
  }
}

function allitsFrissitot(be) {
  if (state.frissitoId) { clearInterval(state.frissitoId); state.frissitoId = null; }
  if (be && AUTO_REFRESH_SEC > 0) {
    state.frissitoId = setInterval(async () => {
      if (document.hidden || state.nezet !== 'public' || !state.verseny) return;
      try { await versenytTolt(state.verseny.id); publikusRajzol(); hibaEl(); } catch (e) { console.warn(e); }
    }, AUTO_REFRESH_SEC * 1000);
  }
}

/* ---------- szervezői nézet ---------- */

async function adminBe() {
  let mentett = false;
  try { mentett = localStorage.getItem(PIN_KULCS) === '1'; } catch { /* privát mód */ }
  state.belepve = state.belepve || mentett;
  $('pin-gate').hidden = state.belepve;
  $('admin-ui').hidden = !state.belepve;
  if (!state.belepve) { $('pin-input').focus(); return; }
  await adminTolt();
}

async function adminTolt() {
  try {
    state.versenyek = await db.listVersenyek();
    state.horgaszok = await db.listHorgaszok();
    state.reszvetel = await db.reszvetelSzamok();
    state.fajSzam = await db.fajSzamok();
    versenyValasztoRajzol();
    const valasztott =
      state.versenyId && state.versenyek.some((v) => v.id === state.versenyId)
        ? state.versenyId
        : (state.versenyek.find((v) => v.aktiv) || state.versenyek[0] || {}).id || null;
    if (!valasztott) { uresAdmin(); return; }
    await versenyreValt(valasztott);
    hibaEl();
  } catch (e) {
    hiba(e, adminTolt);
  }
}

function uresAdmin() {
  state.versenyId = null; state.verseny = null; state.nevezok = []; state.fogasok = [];
  adminRajzol();
  $('entrant-empty').textContent = 'Előbb hozz létre egy versenyt a fenti + gombbal.';
  $('entrant-empty').hidden = false;
}

function versenyValasztoRajzol() {
  const sel = $('verseny-select');
  urits(sel);
  for (const v of state.versenyek) {
    const o = document.createElement('option');
    o.value = v.id;
    const rovidDatum = String(v.datum || '').slice(5).replace('-', '. ') + '.';
    o.textContent = `${v.nev} · ${rovidDatum}${v.aktiv ? ' (aktív)' : ''}`;
    sel.appendChild(o);
  }
  if (state.versenyId) sel.value = state.versenyId;
}

async function versenytTolt(id) {
  const adat = await db.loadVerseny(id);
  state.verseny = adat.verseny;
  state.nevezok = adat.nevezok;
  state.fogasok = adat.fogasok;
  state.versenyId = id;
}

async function versenyreValt(id) {
  await versenytTolt(id);
  state.helyekSzama = Math.max(state.verseny.helyek_szama || 0, state.nevezok.length);
  state.sorsolas = null;
  $('verseny-select').value = id;
  adminRajzol();
}

function adminRajzol() {
  const v = state.verseny;
  $('verseny-aktiv').checked = !!v?.aktiv;
  $('verseny-aktiv').disabled = !v;
  $('adm-count').textContent = `${state.nevezok.length} nevező`;
  $('verseny-closed-note').hidden = !v?.lezarva;
  $('verseny-close').hidden = !v || !!v.lezarva;
  nevezoketRajzol();
  sorsolastRajzol();
  horgaszokatRajzol();
  eredmenytRajzol();
  lepesreValt(state.lepes);
}

function lepesreValt(lepes) {
  state.lepes = lepes;
  for (const p of document.querySelectorAll('.panel--step')) p.hidden = p.dataset.step !== lepes;
  for (const b of document.querySelectorAll('.tabbar__btn')) {
    b.classList.toggle('is-active', b.dataset.step === lepes);
    b.setAttribute('aria-current', b.dataset.step === lepes ? 'page' : 'false');
  }
  $('nevezo-form').hidden = lepes !== 'nevezok' || !state.verseny;
  // az aktív-kapcsoló a beállítás helye: a többi lépésen csak helyet foglalna
  document.querySelector('.adm-sub').hidden = lepes !== 'nevezok';
}

/* ---------- 1. nevezők ---------- */

function nevezoketRajzol() {
  const ol = $('entrant-list');
  urits(ol);
  const van = state.nevezok.length > 0;
  $('entrant-empty').hidden = van;
  if (van) $('entrant-empty').textContent = 'Még nincs nevező – írd be az első nevet lent.';
  ol.hidden = !van;
  state.nevezok.forEach((n, i) => {
    const li = sablon('tpl-entrant-row');
    li.dataset.id = n.id;
    if (n._fugoben) li.classList.add('is-pending');
    li.querySelector('.avatar').textContent = (n.nev || '?').trim().charAt(0).toUpperCase();
    li.querySelector('.entrant-row__name').textContent = n.nev;
    li.querySelector('.entrant-row__meta').textContent = n.hely != null ? `${n.hely}. hely` : `${i + 1}.`;
    ol.appendChild(li);
  });
}

function javaslatokRajzol() {
  const mezo = $('nevezo-input');
  const lista = $('nevezo-suggest');
  urits(lista);
  const nyers = mezo.value.trim();
  const q = normalize(nyers);
  if (!q) { lista.hidden = true; return; }

  const beirva = new Set(state.nevezok.map((n) => n.horgasz_id));
  const talalatok = state.horgaszok
    .filter((h) => szoKezdoEgyezes(h.nev, nyers))
    .sort(
      (a, b) =>
        (state.reszvetel.get(b.id) || 0) - (state.reszvetel.get(a.id) || 0) ||
        a.nev.localeCompare(b.nev, 'hu')
    )
    .slice(0, 8);
  const pontosVan = state.horgaszok.some((h) => normalize(h.nev) === q);

  const sorok = talalatok.map((h) => ({ horgasz: h }));
  if (!pontosVan) {
    const uj = { ujNev: nyers };
    if (sorok.length === 0) sorok.unshift(uj); else sorok.push(uj);
  }

  for (const s of sorok) {
    const li = sablon('tpl-suggest-row');
    const gomb = li.querySelector('.suggest__btn');
    if (s.ujNev) {
      li.querySelector('.suggest__name').textContent = `„${s.ujNev}” hozzáadása`;
      li.querySelector('.suggest__count').textContent = 'új horgász';
      gomb.addEventListener('click', () => nevezotFelvesz(null, s.ujNev));
    } else {
      const db_ = state.reszvetel.get(s.horgasz.id) || 0;
      li.querySelector('.suggest__name').textContent = s.horgasz.nev;
      if (beirva.has(s.horgasz.id)) {
        li.classList.add('is-disabled');
        gomb.disabled = true;
        li.querySelector('.suggest__count').textContent = 'már nevezett';
      } else {
        li.querySelector('.suggest__count').textContent = db_ ? `${db_} verseny` : 'első versenye';
        gomb.addEventListener('click', () => nevezotFelvesz(s.horgasz, s.horgasz.nev));
      }
    }
    lista.appendChild(li);
  }
  lista.hidden = sorok.length === 0;
}

async function nevezotFelvesz(horgasz, nev) {
  const tiszta = (nev || '').trim().replace(/\s+/g, ' ');
  if (!tiszta || !state.versenyId) return;
  if (horgasz && state.nevezok.some((n) => n.horgasz_id === horgasz.id)) return;

  const mezo = $('nevezo-input');
  mezo.value = '';
  $('nevezo-suggest').hidden = true;
  mezo.focus();

  const ideiglenesId = `tmp-${Math.random().toString(36).slice(2)}`;
  state.nevezok.push({ id: ideiglenesId, nev: tiszta, horgasz_id: horgasz?.id || null, hely: null, _fugoben: true });
  nevezoketRajzol();
  $('adm-count').textContent = `${state.nevezok.length} nevező`;

  try {
    const h = horgasz || (await db.createHorgasz(tiszta));
    if (!state.horgaszok.some((x) => x.id === h.id)) state.horgaszok.push(h);
    const sor = await db.addNevezo(state.versenyId, h.id, h.nev);
    const i = state.nevezok.findIndex((n) => n.id === ideiglenesId);
    if (i >= 0) state.nevezok[i] = sor;
    state.reszvetel.set(h.id, (state.reszvetel.get(h.id) || 0) + 1);
    state.helyekSzama = Math.max(state.helyekSzama, state.nevezok.length);
    nevezoketRajzol();
    sorsolastRajzol();
    horgaszokatRajzol();
    hibaEl();
  } catch (e) {
    state.nevezok = state.nevezok.filter((n) => n.id !== ideiglenesId);
    nevezoketRajzol();
    $('adm-count').textContent = `${state.nevezok.length} nevező`;
    hiba(e, () => nevezotFelvesz(horgasz, tiszta));
  }
}

async function nevezotTorol(id) {
  const i = state.nevezok.findIndex((n) => n.id === id);
  if (i < 0) return;
  const sor = state.nevezok[i];
  const sajatFogasok = state.fogasok.filter((f) => f.nevezo_id === id);

  if (sajatFogasok.length && !confirm(`${sor.nev} ${sajatFogasok.length} fogása is törlődik. Biztosan törlöd?`)) return;

  state.nevezok.splice(i, 1);
  if (sajatFogasok.length) state.fogasok = state.fogasok.filter((f) => f.nevezo_id !== id);
  nevezoketRajzol();
  horgaszokatRajzol();
  eredmenytRajzol();
  $('adm-count').textContent = `${state.nevezok.length} nevező`;

  try {
    await db.removeNevezo(id);
    if (sor.horgasz_id) {
      state.reszvetel.set(sor.horgasz_id, Math.max(0, (state.reszvetel.get(sor.horgasz_id) || 1) - 1));
    }
    for (const f of sajatFogasok) {
      if (f.faj) state.fajSzam.set(f.faj, Math.max(0, (state.fajSzam.get(f.faj) || 1) - 1));
    }
    // Visszavonást csak akkor kínálunk, ha nem veszett vele fogás is.
    if (sajatFogasok.length === 0 && sor.horgasz_id) {
      uzenet(`${sor.nev} törölve`, () => nevezotFelvesz({ id: sor.horgasz_id, nev: sor.nev }, sor.nev));
    } else {
      uzenet(`${sor.nev} törölve`);
    }
    hibaEl();
  } catch (e) {
    state.nevezok.splice(i, 0, sor);
    state.fogasok.push(...sajatFogasok);
    nevezoketRajzol();
    horgaszokatRajzol();
    eredmenytRajzol();
    $('adm-count').textContent = `${state.nevezok.length} nevező`;
    hiba(e, () => nevezotTorol(id));
  }
}

/* ---------- 2. sorsolás ---------- */

function sorsolastRajzol() {
  const n = state.nevezok.length;
  state.helyekSzama = Math.max(state.helyekSzama, n);
  $('pegs-count').textContent = state.helyekSzama;
  $('pegs-minus').disabled = state.helyekSzama <= n;
  $('draw-start').disabled = n === 0 || !!state.verseny?.lezarva;

  const kesz = !!state.verseny?.sorsolas_kesz;
  const folyamatban = !!state.sorsolas;
  $('draw-empty').hidden = folyamatban || kesz || n === 0;
  if (n === 0) {
    $('draw-empty').hidden = false;
    $('draw-empty').textContent = 'Előbb vedd fel a nevezőket.';
  } else {
    $('draw-empty').textContent = 'Minden nevező megvan? Indítsd el a sorsolást.';
  }
  $('reveal-card').hidden = !folyamatban;
  $('draw-progress').hidden = !folyamatban;
  $('draw-next').hidden = !folyamatban;
  $('draw-start').hidden = folyamatban;
  $('draw-start').textContent = kesz ? 'Újrasorsolás' : 'Sorsolás indítása';

  const eredmeny = $('draw-result');
  if (folyamatban) { eredmeny.hidden = true; urits(eredmeny); return; }
  helyeketRajzol(eredmeny, $('draw-empty'));
  if (!kesz) { eredmeny.hidden = true; }
  else { $('draw-empty').hidden = true; }
}

function sorsolastIndit() {
  if (!state.nevezok.length) return;
  if (state.verseny?.sorsolas_kesz && !confirm('Volt már sorsolás. Biztosan újrasorsolod? A mostani helyek elvesznek.')) return;
  const helyek = keverj(Array.from({ length: state.helyekSzama }, (_, i) => i + 1));
  const parok = keverj(state.nevezok.slice()).map((n, i) => ({ nevezoId: n.id, nev: n.nev, hely: helyek[i] }));
  state.sorsolas = { parok, i: 0 };
  sorsolastRajzol();
  kartyatMutat();
}

function kartyatMutat() {
  const s = state.sorsolas;
  if (!s) return;
  const p = s.parok[s.i];
  $('reveal-peg').textContent = p.hely;
  $('reveal-name').textContent = p.nev;
  $('draw-progress').textContent = `${s.i + 1} / ${s.parok.length}`;
  $('draw-next').textContent = s.i === s.parok.length - 1 ? 'Mentés' : 'Következő';
  const kartya = $('reveal-card');
  kartya.hidden = true;
  void kartya.offsetWidth;   // reflow, hogy a belépő animáció újra lefusson
  kartya.hidden = false;
}

async function sorsolasTovabb() {
  const s = state.sorsolas;
  if (!s) return;
  if (s.i < s.parok.length - 1) { s.i += 1; kartyatMutat(); return; }

  const parok = s.parok.map((p) => ({ id: p.nevezoId, hely: p.hely }));
  $('draw-next').disabled = true;
  try {
    await db.setHelyekSzama(state.versenyId, state.helyekSzama);
    await db.saveHelyek(state.versenyId, parok);
    state.sorsolas = null;
    await versenytTolt(state.versenyId);
    adminRajzol();
    uzenet('Helyek elmentve');
    hibaEl();
  } catch (e) {
    hiba(e, sorsolasTovabb);
  } finally {
    $('draw-next').disabled = false;
  }
}

/* ---------- 3. fogások ---------- */

function horgaszokatRajzol() {
  const ul = $('angler-list');
  urits(ul);
  const van = state.nevezok.length > 0;
  $('angler-empty').hidden = van;
  ul.hidden = !van;
  if (!van) return;

  const sorok = allas();
  const vezeto = Math.max(...sorok.map((s) => s.ossz), 0);
  const rend = sorok.slice().sort((a, b) => {
    const ah = a.nevezo.hely ?? 1e9, bh = b.nevezo.hely ?? 1e9;
    return ah - bh || a.nevezo.nev.localeCompare(b.nevezo.nev, 'hu');
  });

  for (const s of rend) {
    const li = sablon('tpl-angler-card');
    li.dataset.id = s.nevezo.id;
    const kartya = li.querySelector('.angler-card');
    if (vezeto > 0 && s.ossz === vezeto) kartya.classList.add('is-leader');
    li.querySelector('.peg-badge').textContent = s.nevezo.hely ?? '–';
    li.querySelector('.angler-card__name').textContent = s.nevezo.nev;
    li.querySelector('.angler-card__meta').textContent = s.darab
      ? `${s.darab} hal · legnagyobb ${kg(s.legnagyobb)} kg`
      : 'még nincs fogás';
    li.querySelector('.angler-card__weight').textContent = `${kg(s.ossz)} kg`;
    li.querySelector('.bar__fill').style.width = vezeto > 0 ? `${Math.round((s.ossz / vezeto) * 100)}%` : '0%';
    ul.appendChild(li);
  }
}

/* A lap előre meg van rajzolva, csak megmutatjuk – így a fókusz (és a billentyűzet)
   még a kattintás eseményén belül, await nélkül kerül a súlymezőre. */
function lapotNyit(nevezoId) {
  const n = state.nevezok.find((x) => x.id === nevezoId);
  if (!n) return;
  state.lapNevezoId = nevezoId;
  state.valasztottFaj = '';
  $('sheet-who').textContent = `${n.hely != null ? n.hely + '. hely · ' : ''}${n.nev}`;
  $('catch-weight').value = '';
  $('species-search').value = '';
  fajChipeketRajzol();
  fogasListatRajzol();
  $('sheet-backdrop').hidden = false;
  $('catch-sheet').hidden = false;
  document.body.classList.add('sheet-open');
  const mezo = $('catch-weight');
  mezo.focus();
  mezo.select?.();
}

function lapotZar() {
  $('catch-sheet').hidden = true;
  $('sheet-backdrop').hidden = true;
  document.body.classList.remove('sheet-open');
  state.lapNevezoId = null;
}

function fajSorrend() {
  const szamok = state.fajSzam;
  const alap = new Map(FAJOK.map((f, i) => [normalize(f), { nev: f, rend: i, db: 0 }]));
  for (const [faj, darab] of szamok) {
    if (!faj) continue;
    const k = normalize(faj);
    const meglevo = alap.get(k);
    if (meglevo) meglevo.db += darab;
    else alap.set(k, { nev: faj, rend: 1e6, db: darab });
  }
  return [...alap.values()].sort((a, b) => b.db - a.db || a.rend - b.rend || a.nev.localeCompare(b.nev, 'hu'));
}

function fajChipeketRajzol() {
  const doboz = $('species-chips');
  urits(doboz);
  const q = $('species-search').value.trim();
  const szurt = q
    ? fajSorrend().filter((f) => szoKezdoEgyezes(f.nev, q) || normalize(f.nev).includes(normalize(q)))
    : fajSorrend();
  for (const f of szurt.slice(0, 60)) {
    const chip = sablon('tpl-chip-select');
    chip.textContent = f.nev;
    chip.dataset.faj = f.nev;
    if (normalize(f.nev) === normalize(state.valasztottFaj)) chip.classList.add('is-selected');
    chip.addEventListener('click', () => {
      state.valasztottFaj = state.valasztottFaj === f.nev ? '' : f.nev;
      fajChipeketRajzol();
    });
    doboz.appendChild(chip);
  }
}

function fogasListatRajzol() {
  const ul = $('catch-list');
  urits(ul);
  const sajat = state.fogasok
    .filter((f) => f.nevezo_id === state.lapNevezoId)
    .sort((a, b) => new Date(b.rogzitve) - new Date(a.rogzitve));
  $('catch-empty').hidden = sajat.length > 0;
  $('catch-list-title').hidden = sajat.length === 0;
  ul.hidden = sajat.length === 0;
  for (const f of sajat) {
    const li = sablon('tpl-catch-row');
    li.dataset.id = f.id;
    if (f._fugoben) li.classList.add('is-pending');
    li.querySelector('.catch-row__weight').textContent = `${kg(f.suly_kg)} kg`;
    li.querySelector('.catch-row__species').textContent = f.faj || '—';
    const ido = li.querySelector('.catch-row__time');
    ido.textContent = oraPerc(f.rogzitve);
    ido.dateTime = f.rogzitve || '';
    ul.appendChild(li);
  }
}

async function fogastMent() {
  const nevezoId = state.lapNevezoId;
  const n = state.nevezok.find((x) => x.id === nevezoId);
  if (!n) return;
  const suly = kgErtek($('catch-weight').value);
  if (!Number.isFinite(suly) || suly <= 0) {
    $('catch-weight').focus();
    uzenet('Írd be a súlyt kilogrammban, pl. 2,45');
    return;
  }
  const faj = state.valasztottFaj || $('species-search').value.trim();

  const ideiglenesId = `tmp-${Math.random().toString(36).slice(2)}`;
  const ideiglenes = {
    id: ideiglenesId, nevezo_id: nevezoId, suly_kg: suly, faj,
    rogzitve: new Date().toISOString(), _fugoben: true,
  };
  state.fogasok.push(ideiglenes);
  lapotZar();
  horgaszokatRajzol();
  eredmenytRajzol();

  try {
    const sor = await db.addFogas(state.versenyId, nevezoId, suly, faj);
    const i = state.fogasok.findIndex((f) => f.id === ideiglenesId);
    if (i >= 0) state.fogasok[i] = sor;
    if (faj) state.fajSzam.set(faj, (state.fajSzam.get(faj) || 0) + 1);
    horgaszokatRajzol();
    eredmenytRajzol();
    uzenet(`Rögzítve: ${n.nev} – ${kg(suly)} kg${faj ? ' ' + faj : ''}`, () => fogastTorol(sor.id, true));
    hibaEl();
  } catch (e) {
    state.fogasok = state.fogasok.filter((f) => f.id !== ideiglenesId);
    horgaszokatRajzol();
    eredmenytRajzol();
    hiba(e, () => {
      state.lapNevezoId = nevezoId;
      state.valasztottFaj = faj;
      $('catch-weight').value = String(suly).replace('.', ',');
      return fogastMent();
    });
  }
}

async function fogastTorol(id, csendben) {
  const i = state.fogasok.findIndex((f) => f.id === id);
  if (i < 0) return;
  const sor = state.fogasok[i];
  state.fogasok.splice(i, 1);
  horgaszokatRajzol();
  eredmenytRajzol();
  if (state.lapNevezoId) fogasListatRajzol();
  try {
    await db.removeFogas(id);
    if (sor.faj) state.fajSzam.set(sor.faj, Math.max(0, (state.fajSzam.get(sor.faj) || 1) - 1));
    if (!csendben) uzenet(`${kg(sor.suly_kg)} kg törölve`);
    hibaEl();
  } catch (e) {
    state.fogasok.splice(i, 0, sor);
    horgaszokatRajzol();
    eredmenytRajzol();
    if (state.lapNevezoId) fogasListatRajzol();
    hiba(e, () => fogastTorol(id, csendben));
  }
}

/* ---------- 4. eredmény ---------- */

function eredmenytRajzol() {
  const lista = allas().filter((s) => s.ossz > 0);
  for (const hely of [1, 2, 3]) {
    const oszlop = $(`podium-${hely}`);
    const s = lista.find((x) => x.helyezes === hely);
    oszlop.hidden = !s;
    if (s) {
      oszlop.querySelector('.podium__name').textContent = s.nevezo.nev;
      oszlop.querySelector('.podium__weight').textContent = `${kg(s.ossz)} kg`;
    }
  }
  $('podium').hidden = lista.length === 0;
  allastRajzol($('adm-rank'), $('adm-rank-empty'));
  $('adm-total').innerHTML = `${kg(osszSuly())} <span class="unit">kg</span>`;
  $('adm-fish').textContent = `${state.fogasok.length} db`;
}

/* ---------- események ---------- */

function esemenyek() {
  // nyilvános fülek
  $('pub-tabs').addEventListener('click', (e) => {
    const gomb = e.target.closest('[data-ptab]');
    if (!gomb) return;
    state.pubFul = gomb.dataset.ptab;
    for (const b of $('pub-tabs').querySelectorAll('[data-ptab]')) {
      const aktiv = b.dataset.ptab === state.pubFul;
      b.classList.toggle('is-active', aktiv);
      b.setAttribute('aria-selected', String(aktiv));
    }
    $('pub-panel-eredmeny').hidden = state.pubFul !== 'eredmeny';
    $('pub-panel-helyek').hidden = state.pubFul !== 'helyek';
  });
  $('pub-refresh').addEventListener('click', publikusBe);

  // belépés
  $('pin-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const jo = $('pin-input').value.trim() === String(SZERVEZO_PIN);
    $('pin-error').hidden = jo;
    if (!jo) { $('pin-input').value = ''; $('pin-input').focus(); return; }
    state.belepve = true;
    try { localStorage.setItem(PIN_KULCS, '1'); } catch { /* privát mód */ }
    $('pin-input').value = '';
    await adminBe();
  });

  // verseny
  $('verseny-select').addEventListener('change', async (e) => {
    try { await versenyreValt(e.target.value); hibaEl(); } catch (err) { hiba(err, adminTolt); }
  });
  $('verseny-new').addEventListener('click', async () => {
    const ma = new Date();
    const alap = `Verseny ${ma.getFullYear()}. ${String(ma.getMonth() + 1).padStart(2, '0')}. ${String(ma.getDate()).padStart(2, '0')}.`;
    const nev = prompt('A verseny neve:', alap);
    if (nev === null) return;
    try {
      const v = await db.createVerseny({ nev: nev.trim() || alap, datum: ma.toISOString().slice(0, 10) });
      state.versenyId = v.id;
      if (!state.versenyek.some((x) => x.aktiv)) await db.setAktiv(v.id);
      await adminTolt();
      lepesreValt('nevezok');
      $('nevezo-input').focus();
    } catch (e) { hiba(e, null); }
  });
  $('verseny-aktiv').addEventListener('change', async (e) => {
    if (!state.versenyId) return;
    if (!e.target.checked) {
      // Kikapcsolni nem lehet: valamelyik versenynek aktívnak kell lennie.
      e.target.checked = true;
      uzenet('Válaszd ki inkább a másik versenyt, és ott kapcsold be.');
      return;
    }
    e.target.disabled = true;
    try {
      await db.setAktiv(state.versenyId);
      state.versenyek = await db.listVersenyek();
      await versenytTolt(state.versenyId);
      versenyValasztoRajzol();
      adminRajzol();
      uzenet('Ez látszik a nyilvános oldalon');
      hibaEl();
    } catch (err) {
      e.target.checked = false;
      hiba(err, null);
    } finally {
      e.target.disabled = false;
    }
  });
  $('verseny-close').addEventListener('click', async () => {
    if (!confirm('Lezárod a versenyt? Utána már nem lehet fogást rögzíteni.')) return;
    try {
      await db.closeVerseny(state.versenyId);
      await versenytTolt(state.versenyId);
      adminRajzol();
      hibaEl();
    } catch (e) { hiba(e, null); }
  });

  // lépések
  $('tabbar').addEventListener('click', (e) => {
    const gomb = e.target.closest('[data-step]');
    if (gomb) lepesreValt(gomb.dataset.step);
  });

  // nevezők
  const nevMezo = $('nevezo-input');
  nevMezo.addEventListener('input', javaslatokRajzol);
  // a javaslatra kattintás ne vegye el a fókuszt a mezőtől (ne csukódjon a billentyűzet)
  $('nevezo-suggest').addEventListener('pointerdown', (e) => e.preventDefault());
  $('nevezo-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const elso = $('nevezo-suggest').querySelector('.suggest__btn:not([disabled])');
    if (elso) elso.click();
    else nevezotFelvesz(null, nevMezo.value);
  });
  $('entrant-list').addEventListener('click', (e) => {
    const gomb = e.target.closest('[data-act="remove"]');
    if (gomb) nevezotTorol(gomb.closest('.entrant-row').dataset.id);
  });

  // sorsolás
  $('pegs-minus').addEventListener('click', () => {
    state.helyekSzama = Math.max(state.nevezok.length, state.helyekSzama - 1);
    sorsolastRajzol();
  });
  $('pegs-plus').addEventListener('click', () => {
    state.helyekSzama = Math.min(99, state.helyekSzama + 1);
    sorsolastRajzol();
  });
  $('draw-start').addEventListener('click', sorsolastIndit);
  $('draw-next').addEventListener('click', sorsolasTovabb);

  // fogások
  $('angler-list').addEventListener('click', (e) => {
    const kartya = e.target.closest('.angler-card');
    if (!kartya) return;
    if (state.verseny?.lezarva) { uzenet('A verseny le van zárva.'); return; }
    lapotNyit(kartya.closest('.angler-item').dataset.id);
  });
  $('sheet-close').addEventListener('click', lapotZar);
  $('sheet-backdrop').addEventListener('click', lapotZar);
  $('catch-form').addEventListener('submit', (e) => { e.preventDefault(); fogastMent(); });
  $('species-search').addEventListener('input', fajChipeketRajzol);
  $('species-search').addEventListener('keydown', (e) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const elso = $('species-chips').querySelector('.chip-select');
    if (elso) { state.valasztottFaj = elso.dataset.faj; fajChipeketRajzol(); }
    $('catch-weight').focus();
  });
  $('catch-list').addEventListener('click', (e) => {
    const gomb = e.target.closest('[data-act="remove"]');
    if (gomb) fogastTorol(gomb.closest('.catch-row').dataset.id);
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !$('catch-sheet').hidden) lapotZar();
  });

  // hibasáv
  $('error-retry').addEventListener('click', () => {
    const fn = state.ujraFn;
    hibaEl();
    if (fn) fn();
  });

  window.addEventListener('hashchange', utvonal);
}

/* ---------- indulás ---------- */

async function indul() {
  document.documentElement.classList.remove('no-js');
  esemenyek();
  await utvonal();
  $('boot').hidden = true;
}

indul();
