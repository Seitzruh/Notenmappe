// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Notenmappe – Anzeige für PDF (1, 2 oder 3 Seiten nebeneinander), Bilder und Videos.
import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;
const PDF_OPTS = {
  cMapUrl: new URL('./vendor/pdfjs/cmaps/', import.meta.url).href,
  cMapPacked: true,
  standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', import.meta.url).href,
  wasmUrl: new URL('./vendor/pdfjs/wasm/', import.meta.url).href,
  iccUrl: new URL('./vendor/pdfjs/iccs/', import.meta.url).href,
  isEvalSupported: false,
  enableScripting: false,
};

const $ = (id) => document.getElementById(id);
const el = $('viewer');
const stage = $('vwStage');
const pref = {
  get mode() { return localStorage.getItem('vw.mode') || 'auto'; },   // auto | 1 | 2 | 3
  set mode(v) { localStorage.setItem('vw.mode', v); },
  get offset() { return localStorage.getItem('vw.offset') === '1'; },
  set offset(v) { localStorage.setItem('vw.offset', v ? '1' : '0'); },
};

const S = { lo: 1, hi: 1, docUrl: null, rseq: 0, queue: [], idx: 0, doc: null, page: 1, pages: 0, kind: null, token: 0, onOpen: null, onShare: null };

export function initViewer({ onOpen, onSeen, onShare, onStar, onAddToList, onEdit, onRate, onPage, onNote, onNoteEdit }) {
  S.onPage = onPage;
  S.onNote = onNote;
  S.onNoteEdit = onNoteEdit;
  // Notizzettel: Knopf oben schreibt/ändert, der Zettel selbst lässt sich verschieben und zusammenklappen
  // (die Freigabe-Seite hat keinen Notizzettel)
  if (noteEl && $('vwNoteBtn')) {
    $('vwNoteBtn').hidden = !onNoteEdit;
    $('vwNoteBtn').onclick = () => editNote();
    noteDrag();
  } else S.onNote = S.onNoteEdit = null;
  S.onOpen = onOpen;
  S.onSeen = onSeen;
  S.onShare = onShare;
  // Favorit / Liste direkt aus der Anzeige
  $('vwStar').onclick = async () => {
    const it = S.queue[S.idx];
    if (!it || !onStar) return;
    it.star = await onStar(it, !it.star);
    starState();
  };
  $('vwList').onclick = () => { const it = S.queue[S.idx]; if (it && onAddToList) onAddToList(it); };
  // Bewerten: Leiste mit 5 Sternen unter der Kopfzeile ein-/ausblenden
  if ($('vwRate')) {
    $('vwRate').hidden = !onRate;
    S.onRate = onRate;
    $('vwRate').onclick = (e) => { e.stopPropagation(); toggleRateBar(); };
  }
  // Titel/Angaben korrigieren, ohne die Anzeige zu verlassen
  if ($('vwEdit')) {
    $('vwEdit').hidden = !onEdit;
    $('vwEdit').onclick = async () => {
      const it = S.queue[S.idx];
      if (!it || !onEdit) return;
      const r = await onEdit(it, pagesNow());
      if (r?.title && !r.part) { it.title = r.title; $('vwTitle').textContent = r.title; }
      refreshRateBar();
    };
  }
  $('vwClose').onclick = () => close();
  // sichtbare Blätter-Pfeile links/rechts
  $('vwPrev').onclick = (e) => { e.stopPropagation(); prev(); };
  $('vwNext').onclick = (e) => { e.stopPropagation(); next(); };
  // dieselben Pfeile nochmal oben in der Leiste
  $('vwPrevTop').onclick = (e) => { e.stopPropagation(); prev(); };
  $('vwNextTop').onclick = (e) => { e.stopPropagation(); next(); };
  // Zurück-Taste des Browsers/Handys schließt die Anzeige
  window.addEventListener('popstate', (e) => {
    if (!el.hidden && !e.state?.nmViewer) hide();
  });
  $('vwMode').onclick = () => {
    // reihum 1 → 2 → 3 → 1 Seite(n); 3 nur, wenn das Stück mindestens 3 Seiten hat
    const cur = spreadSize();
    pref.mode = cur === 1 ? '2' : cur === 2 && S.hi - S.lo >= 2 ? '3' : '1';
    render();
  };
  $('vwOffset').onclick = () => { pref.offset = !pref.offset; render(); };
  // Stück aus einem Heft: zwischen „nur dieses Stück“ und „ganzes Heft“ umschalten (aktuelle Seite bleibt)
  $('vwHeft').onclick = () => {
    const item = S.queue[S.idx];
    if (!item?.from || !S.doc) return;
    S.whole = !S.whole;
    S.lo = S.whole ? 1 : Math.max(1, item.from);
    S.hi = S.whole ? S.pages : Math.min(S.pages, item.to || S.pages);
    S.page = Math.min(Math.max(S.page, S.lo), S.hi);
    render();
  };
  $('vwShare').onclick = () => S.onShare && S.onShare(S.queue[S.idx]);

  document.addEventListener('keydown', (e) => {
    if (el.hidden) return;
    // beim Tippen in Eingabefeldern (z. B. Titel ändern) nicht blättern; offener Dialog hat Vorrang
    const t = e.target;
    if (t && (t.closest?.('input, textarea, select, [contenteditable="true"]') || t.isContentEditable)) return;
    if (!document.getElementById('dialog')?.hidden) return;
    if (['ArrowRight', 'PageDown', 'ArrowDown', ' ', 'Enter'].includes(e.key)) { e.preventDefault(); next(); }
    else if (['ArrowLeft', 'PageUp', 'ArrowUp', 'Backspace'].includes(e.key)) { e.preventDefault(); prev(); }
    else if (e.key === 'Escape') close();
    else if (e.key === 'Home') { S.page = S.lo; render(); }
    else if (e.key === 'End') { S.page = S.hi; render(); }
  });

  // Größer/kleiner: Knöpfe oben, zwei Finger aufziehen, Strg + Mausrad
  $('vwZoomIn').onclick = (e) => { e.stopPropagation(); setZoom(Z.z * 1.5); };
  $('vwZoomOut').onclick = (e) => { e.stopPropagation(); setZoom(Z.z / 1.5 < 1.2 ? 1 : Z.z / 1.5); };
  stage.addEventListener('wheel', (e) => {
    if (!e.ctrlKey || !canZoom()) return;
    e.preventDefault();
    setZoom(Z.z * (e.deltaY < 0 ? 1.2 : 1 / 1.2), e.clientX, e.clientY);
  }, { passive: false });

  // Tippen links/rechts = blättern, Mitte = Leiste ein/aus; Wischen = blättern.
  // Vergrößert: ein Finger (oder die Maus) verschiebt das Blatt, zwei Finger ändern die Größe.
  let sx = 0, sy = 0, st = 0;
  const pts = new Map();   // Finger am Bildschirm
  let pinch = null;        // { d: Abstand am Anfang, z: Größe am Anfang, px, py: Punkt im Blatt unter den Fingern }
  let moved = false;       // es wurde verschoben oder gezoomt → kein Tippen, kein Wischen
  const mid = () => { const [a, b] = [...pts.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) }; };
  stage.addEventListener('pointerdown', (e) => {
    sx = e.clientX; sy = e.clientY; st = Date.now();
    if (!pts.size) moved = false;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && canZoom()) {
      const m = mid(), c = zoomCentre();
      pinch = { d: m.d || 1, z: Z.z, px: (m.x - c.x - Z.x) / Z.z, py: (m.y - c.y - Z.y) / Z.z };
      moved = true;
    }
  });
  stage.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    if (pinch && pts.size === 2) {
      const m = mid(), c = zoomCentre();
      Z.z = Math.max(1, Math.min(ZMAX, pinch.z * m.d / pinch.d));
      Z.x = m.x - c.x - pinch.px * Z.z;
      Z.y = m.y - c.y - pinch.py * Z.z;
      applyZoom(true);
    } else if (pts.size === 1 && Z.z > 1) {
      if (Math.abs(e.clientX - sx) > 10 || Math.abs(e.clientY - sy) > 10) moved = true;
      Z.x += dx; Z.y += dy;
      applyZoom(false);
    }
  });
  const lift = (e) => { pts.delete(e.pointerId); if (pts.size < 2) pinch = null; };
  stage.addEventListener('pointercancel', lift);
  stage.addEventListener('pointerleave', lift);
  stage.addEventListener('pointerup', (e) => {
    lift(e);
    if (moved || pts.size) return;
    if (S.kind === 'video' || S.kind === 'audio') return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - st < 800) {
      dx < 0 ? next() : prev();
      return;
    }
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const x = e.clientX / window.innerWidth;
    if (x < 0.3) prev();
    else if (x > 0.7) next();
    else el.classList.toggle('immersive');
  });
  let rt;
  window.addEventListener('resize', () => {
    if (el.hidden || typing()) return;   // Tastatur geht auf: nicht neu zeichnen, sonst schließt sie sofort wieder
    clearTimeout(rt);
    rt = setTimeout(() => { render(); if (S.note) drawNote(); }, 150);
  });
}

// Bildschirm wach halten, solange Noten offen sind – sonst wird das Tablet mitten im Stück dunkel.
// Der Browser gibt die Sperre von selbst frei, wenn die Seite in den Hintergrund geht; beim Zurückkommen neu holen.
let wake = null;
async function stayAwake() {
  if (wake || el.hidden || document.visibilityState !== 'visible' || !navigator.wakeLock) return;
  try {
    wake = await navigator.wakeLock.request('screen');
    wake.addEventListener('release', () => { wake = null; });
    if (el.hidden) maySleep();   // inzwischen wieder geschlossen
  } catch { /* z. B. Stromsparmodus: dann eben ohne */ }
}
function maySleep() {
  const w = wake;
  wake = null;
  w?.release().catch(() => {});
}
document.addEventListener('visibilitychange', stayAwake);

export function openViewer(queue, idx = 0) {
  S.queue = queue.filter((x) => x && (x.url || x.kind === 'text'));
  if (!S.queue.length) return;
  S.idx = Math.max(0, Math.min(idx, S.queue.length - 1));
  S.clicked = true;
  if (el.hidden) history.pushState({ ...(history.state || {}), nmViewer: 1 }, '');
  el.hidden = false;
  stayAwake();
  el.classList.remove('immersive');
  document.body.style.overflow = 'hidden';
  if (document.documentElement.requestFullscreen && matchMedia('(pointer: coarse)').matches) {
    document.documentElement.requestFullscreen().catch(() => {});
  }
  const hint = $('vwHint');
  hint.style.opacity = 1;
  setTimeout(() => (hint.style.opacity = 0), 2500);
  load(false);
}

export function close() {
  // über den Verlauf schließen, damit „Zurück“ und ✕ dasselbe tun
  if (history.state?.nmViewer) history.back();
  else hide();
}

function hide() {
  S.clicked = false;
  el.hidden = true;
  maySleep();
  stage.replaceChildren();
  dropDoc();
  document.body.style.overflow = '';
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
}

// ---------------------------------------------------------------- Notizzettel
const noteEl = $('vwNote');
const notePref = {
  get min() { return localStorage.getItem('vw.noteMin') === '1'; },
  set min(v) { localStorage.setItem('vw.noteMin', v ? '1' : '0'); },
  get pos() { try { return JSON.parse(localStorage.getItem('vw.notePos')) || null; } catch { return null; } },
  set pos(v) { localStorage.setItem('vw.notePos', JSON.stringify(v)); },
};

async function showNote(item, token) {
  S.note = '';
  if (!noteEl) return;
  noteEl.hidden = true;
  $('vwNoteBtn').hidden = !S.onNoteEdit || item.kind === 'text';
  $('vwNoteBtn').classList.remove('on');
  if (!S.onNote || item.kind === 'text') return;
  const text = await S.onNote(item).catch(() => '');
  if (token !== S.token) return;
  S.note = text || '';
  drawNote();
}

function drawNote() {
  $('vwNoteBtn').classList.toggle('on', !!S.note);
  noteEl.hidden = !S.note;
  if (!S.note) return;
  const min = notePref.min;
  noteEl.classList.toggle('min', min);
  noteEl.title = min ? 'Notiz zeigen' : 'Antippen: klein machen · Ziehen: verschieben · Doppelt: ändern';
  noteEl.textContent = min ? '📝' : S.note;
  const p = notePref.pos;
  // Lage als Anteil des Fensters merken (rechts oben als Vorgabe), immer ganz sichtbar halten
  const r = el.getBoundingClientRect();
  const w = noteEl.offsetWidth, hh = noteEl.offsetHeight;
  const x = p ? p.x * r.width : r.width - w - 12;
  const y = p ? p.y * r.height : 64;
  noteEl.style.left = Math.max(4, Math.min(x, r.width - w - 4)) + 'px';
  noteEl.style.top = Math.max(4, Math.min(y, r.height - hh - 4)) + 'px';
}

async function editNote() {
  const item = S.queue[S.idx];
  if (!item || !S.onNoteEdit) return;
  const text = await S.onNoteEdit(item, S.note);
  if (text === null || text === undefined || S.queue[S.idx] !== item) return;
  S.note = text;
  if (text) notePref.min = false;
  drawNote();
}

function noteDrag() {
  let sx = 0, sy = 0, ox = 0, oy = 0, moved = false, down = false;
  noteEl.addEventListener('pointerdown', (e) => {
    down = true; moved = false;
    sx = e.clientX; sy = e.clientY; ox = noteEl.offsetLeft; oy = noteEl.offsetTop;
    noteEl.setPointerCapture(e.pointerId);
    e.stopPropagation();
  });
  noteEl.addEventListener('pointermove', (e) => {
    if (!down) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    if (!moved && Math.abs(dx) + Math.abs(dy) < 8) return;
    moved = true;
    noteEl.style.left = ox + dx + 'px';
    noteEl.style.top = oy + dy + 'px';
  });
  noteEl.addEventListener('pointerup', (e) => {
    if (!down) return;
    down = false;
    e.stopPropagation();
    const r = el.getBoundingClientRect();
    if (moved) notePref.pos = { x: noteEl.offsetLeft / r.width, y: noteEl.offsetTop / r.height };
    else notePref.min = !notePref.min;
    drawNote();
  });
  noteEl.addEventListener('pointercancel', () => { down = false; });
  // Doppeltippen: Notiz ändern
  noteEl.addEventListener('dblclick', (e) => { e.stopPropagation(); notePref.min = false; editNote(); });
}

function dropDoc() {
  try { S.task && S.task.destroy(); } catch {}
  S.task = null;
  S.doc = null;
  S.docUrl = null;
}

function gotoItem(i, atEnd = false) {
  if (i < 0 || i >= S.queue.length) return false;
  S.idx = i;
  load(atEnd);
  return true;
}

async function load(atEnd) {
  const item = S.queue[S.idx];
  const token = ++S.token;
  const sameDoc = S.doc && S.docUrl === item.url;   // nächstes Stück im selben Heft: PDF nicht neu laden
  if (!sameDoc) dropDoc();
  S.kind = item.kind;
  S.page = 1;
  S.pages = 1;
  S.lo = S.hi = 1;
  $('vwTitle').textContent = item.title;
  starState();
  rateState();
  stage.replaceChildren(msg('Lädt …'));
  const clicked = S.clicked;   // nur beim ersten Laden nach dem Anklicken
  S.clicked = false;
  if (item.kind !== 'text') S.onOpen && S.onOpen(item);
  showNote(item, token);
  try {
    if (item.kind === 'pdf') {
      if (!sameDoc) {
        const res = await fetch(item.url);
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = new Uint8Array(await res.arrayBuffer());
        if (token !== S.token) return;
        S.task = pdfjsLib.getDocument({ ...PDF_OPTS, data });
        S.doc = await S.task.promise;
        S.docUrl = item.url;
        if (token !== S.token) return;
      }
      S.pages = S.doc.numPages;
      // Stück in einem Heft: nur dessen Seiten zeigen
      S.whole = false;
      S.anchor = Math.max(1, item.from || 1);
      S.lo = Math.max(1, item.from || 1);
      S.hi = Math.min(S.pages, item.to || S.pages);
      S.page = atEnd ? S.hi : S.lo;
      // Suchtreffer in einem Heft: gleich auf der gefundenen Seite aufschlagen
      if (!atEnd && !item.from && item.hitpage && item.hitpage <= S.hi) { S.page = item.hitpage; S.anchor = item.hitpage; }
    }
    render();
    // „Zuletzt geöffnet“: nur das angeklickte Stück, sobald es angezeigt wird – nicht, was man im Viewer weiterblättert
    if (clicked && token === S.token && item.kind !== 'text' && S.onSeen) S.onSeen(item);
  } catch (e) {
    if (token === S.token) stage.replaceChildren(msg('Konnte nicht geladen werden (' + e.message + '). Offline? Dann diese Mappe vorher „offline speichern“.'));
  }
}

function msg(t) {
  const d = document.createElement('div');
  d.className = 'vw-msg';
  d.textContent = t;
  return d;
}

/** Versatz (erste Seite einzeln) nur bei Heften – kurze Stücke (2–3 Seiten) immer nebeneinander */
function useOffset() {
  return pref.offset && S.hi - S.lo + 1 > 3;
}

/** Wie viele Seiten nebeneinander: 1, 2 oder 3 (nie mehr, als das Stück hat) */
function spreadSize() {
  if (S.kind !== 'pdf' || S.hi - S.lo < 1) return 1;
  const want = ['1', '2', '3'].includes(pref.mode) ? +pref.mode
    : stage.clientWidth > stage.clientHeight * 1.05 ? 2 : 1;
  return Math.min(want, S.hi - S.lo + 1);
}

// Erste Seite der aktuellen Gruppe (Doppel- bzw. Dreierseite)
// Seiten werden relativ zum Anfang des Stücks (S.lo) gruppiert
function spreadStart(p) {
  const n = spreadSize();
  if (n === 1) return p;
  if (useOffset() && p === S.lo) return p;
  // Gruppen am Anfang des Stücks ausrichten (bleibt beim Umschalten auf „ganzes Heft“ gleich)
  const base = (S.anchor || S.lo) + (useOffset() ? 1 : 0);
  return Math.max(S.lo, base + Math.floor((p - base) / n) * n);
}

function visiblePages() {
  const n = spreadSize();
  const first = spreadStart(S.page);
  if (n === 1 || (useOffset() && first === S.lo)) return [first];
  const out = [];
  for (let k = first; k < first + n && k <= S.hi; k++) out.push(k);
  return out;
}

function next() {
  const vis = visiblePages();
  const last = vis[vis.length - 1];
  if (S.kind === 'pdf' && last < S.hi) { S.page = last + 1; render(); }
  else gotoItem(S.idx + 1);
}

function prev() {
  const first = visiblePages()[0];
  if (S.kind === 'pdf' && first > S.lo) {
    S.page = first - 1;
    S.page = spreadStart(S.page);
    render();
  } else gotoItem(S.idx - 1, true);
}

// Pfeile am Anfang/Ende der ganzen Reihe ausgrauen
function updateNav() {
  const pdf = S.kind === 'pdf' && S.doc;
  const vis = pdf ? visiblePages() : [1];
  $('vwPrev').disabled = $('vwPrevTop').disabled = S.idx === 0 && (!pdf || vis[0] <= S.lo);
  $('vwNext').disabled = $('vwNextTop').disabled = S.idx >= S.queue.length - 1 && (!pdf || vis[vis.length - 1] >= S.hi);
}

// ---- Größer / kleiner (Zoom): das Blatt wird vergrößert und lässt sich verschieben
const ZMAX = 5;
const Z = { z: 1, x: 0, y: 0, key: '', t: null };
const canZoom = () => S.kind === 'pdf' || S.kind === 'image';
/** Mitte der Anzeige am Bildschirm (ohne Verschiebung) */
function zoomCentre() {
  const r = stage.getBoundingClientRect();
  return { x: r.left + r.width / 2 - Z.x, y: r.top + r.height / 2 - Z.y };
}
/** Größe setzen; der Punkt (cx, cy) am Bildschirm bleibt, wo er ist (sonst die Mitte) */
function setZoom(z, cx, cy) {
  if (!canZoom()) return;
  z = Math.max(1, Math.min(ZMAX, z));
  const c = zoomCentre();
  const px = ((cx ?? c.x) - c.x - Z.x) / Z.z, py = ((cy ?? c.y) - c.y - Z.y) / Z.z;
  Z.x = (cx ?? c.x) - c.x - px * z;
  Z.y = (cy ?? c.y) - c.y - py * z;
  Z.z = z;
  applyZoom(true);
}
function applyZoom(sharpen) {
  if (Z.z < 1.02) { Z.z = 1; Z.x = Z.y = 0; }
  const mx = (Z.z - 1) * stage.clientWidth / 2, my = (Z.z - 1) * stage.clientHeight / 2;
  Z.x = Math.max(-mx, Math.min(mx, Z.x));
  Z.y = Math.max(-my, Math.min(my, Z.y));
  stage.style.transform = Z.z > 1 ? `translate(${Z.x}px, ${Z.y}px) scale(${Z.z})` : '';
  el.classList.toggle('zoomed', Z.z > 1);
  $('vwZoomOut').hidden = $('vwZoomIn').hidden = !canZoom();
  $('vwZoomOut').disabled = Z.z <= 1;
  $('vwZoomIn').disabled = Z.z >= ZMAX;
  // nach dem Vergrößern scharf nachzeichnen (PDF)
  if (sharpen && S.kind === 'pdf') { clearTimeout(Z.t); Z.t = setTimeout(() => render(), 300); }
}

async function render() {
  const item = S.queue[S.idx];
  if (!item) return;
  updateNav();
  // anderes Stück oder andere Seite: wieder die ganze Seite zeigen
  const zkey = [S.idx, item.url, S.kind, S.page, S.whole ? 1 : 0, spreadSize()].join('|');
  if (zkey !== Z.key) { Z.key = zkey; Z.z = 1; Z.x = Z.y = 0; clearTimeout(Z.t); }
  applyZoom(false);
  const seq = ++S.rseq;
  const modeBtn = $('vwMode');
  const offBtn = $('vwOffset');
  $('vwHeft').hidden = true;
  modeBtn.hidden = offBtn.hidden = !(S.kind === 'pdf' && S.hi > S.lo);
  // zeigt den aktuellen Zustand; Tippen schaltet um (wird gemerkt)
  const sz = spreadSize();
  const canThree = S.hi - S.lo >= 2;
  modeBtn.textContent = sz === 3 ? '▯▯▯ 3 Seiten' : sz === 2 ? '▯▯ 2 Seiten' : '▯ 1 Seite';
  modeBtn.title = `Jetzt: ${sz === 1 ? '1 Seite' : sz + ' Seiten nebeneinander'} – tippen für `
    + (sz === 1 ? '2 Seiten' : sz === 2 && canThree ? '3 Seiten' : '1 Seite');
  offBtn.classList.toggle('on', pref.offset);
  offBtn.disabled = S.hi - S.lo + 1 <= 3;
  offBtn.title = offBtn.disabled ? 'Versatz gilt nur für Hefte (ab 4 Seiten) – kurze Stücke immer nebeneinander' : 'Erste Seite einzeln (für Hefte)';
  offBtn.hidden = offBtn.hidden || spreadSize() === 1;
  const pos = S.queue.length > 1 ? `Stück ${S.idx + 1}/${S.queue.length}` : '';

  if (S.kind === 'image') {
    const img = new Image();
    img.src = item.url;
    img.alt = item.title;
    img.draggable = false;
    stage.className = '';
    stage.replaceChildren(img);
    $('vwInfo').textContent = [item.label, item.cmp ? item.name : null, pos].filter(Boolean).join(' · ');
    return;
  }
  if (S.kind === 'text') {
    // Stück ohne Noten: Hinweis-Seite mit Titel und Notiz
    const card = document.createElement('div');
    card.className = 'vw-text';
    const t = document.createElement('div');
    t.className = 'vw-text-t';
    t.textContent = item.title;
    const n = document.createElement('div');
    n.className = 'vw-text-n';
    n.textContent = item.note || 'ohne Noten';
    card.append(t, n);
    stage.className = '';
    stage.replaceChildren(card);
    $('vwInfo').textContent = ['ohne Noten', pos].filter(Boolean).join(' · ');
    return;
  }
  if (S.kind === 'video' || S.kind === 'audio') {
    const v = document.createElement(S.kind);
    v.src = item.url;
    v.controls = true;
    v.playsInline = true;
    stage.className = '';
    stage.replaceChildren(v);
    $('vwInfo').textContent = [item.label, item.cmp ? item.name : null, pos].filter(Boolean).join(' · ');
    return;
  }
  if (!S.doc) return;
  const pages = visiblePages();
  const heftBtn = $('vwHeft');
  heftBtn.hidden = !item.from;
  heftBtn.classList.toggle('on', !!S.whole);
  heftBtn.textContent = S.whole ? '♪ nur dieses Stück' : '📖 ganzes Heft';
  // Heft oder einzelnes Stück? – sichtbar in der Infozeile
  const pgs = pages.length > 1 ? `${pages[0]}–${pages[pages.length - 1]}` : String(pages[0]);
  const range = item.from && !S.whole
    ? `📖 Stück aus Heft „${item.heft || ''}“ · Seite ${pgs} (Stück: S. ${S.lo}–${S.hi})`
    : item.from || item.nparts
      ? `📖 Heft${item.nparts ? ` (${item.nparts} Stücke)` : ''} · Seite ${pgs} von ${S.pages}`
      : `Seite ${pgs} von ${S.pages}`;
  $('vwInfo').textContent = [range, item.cmp ? item.name : null, pos].filter(Boolean).join(' · ');
  stage.className = pages.length === 3 ? 'three' : pages.length === 2 ? 'two' : '';
  const W = stage.clientWidth / pages.length - (pages.length > 1 ? 4 : 0);
  const H = stage.clientHeight;
  const dpr = Math.min(window.devicePixelRatio || 1, 3);
  const canvases = await Promise.all(pages.map(async (n) => {
    const page = await S.doc.getPage(n);
    const v1 = page.getViewport({ scale: 1 });
    const scale = Math.min(W / v1.width, H / v1.height);
    // vergrößert: feiner zeichnen, damit es scharf bleibt – aber nicht größer, als Tablets vertragen (ca. 12 Mio. Bildpunkte)
    const fine = Math.max(1, Math.min(Z.z, Math.sqrt(12e6 / (v1.width * v1.height * scale * scale * dpr * dpr * pages.length))));
    const vp = page.getViewport({ scale: scale * dpr * fine });
    const c = document.createElement('canvas');
    c.width = Math.floor(vp.width);
    c.height = Math.floor(vp.height);
    c.style.width = Math.floor(vp.width / dpr / fine) + 'px';
    c.style.height = Math.floor(vp.height / dpr / fine) + 'px';
    await page.render({ canvas: c, viewport: vp }).promise;
    return c;
  }));
  if (seq !== S.rseq) return;
  stage.replaceChildren(...canvases);
  refreshRateBar();
  // im ganzen Heft: Titel = Stück(e) auf den sichtbaren Seiten
  if (S.onPage && item.kind === 'pdf' && (!item.from || S.whole)) {
    S.onPage(item, pages).then((t) => { if (seq === S.rseq) $('vwTitle').textContent = t || item.title; }).catch(() => {});
  } else $('vwTitle').textContent = item.title;
  // nächste Seiten vorab laden
  const nx = pages[pages.length - 1] + 1;
  if (nx <= S.hi) S.doc.getPage(nx).catch(() => {});
}

function rateState() {
  const b = $('vwRate');
  if (!b) return;
  const it = S.queue[S.idx];
  const heft = it && it.kind === 'pdf' && !it.from && (it.pages || 1) > 3;
  const r = it?.rating || 0;
  const narrow = matchMedia('(max-width: 760px)').matches;
  b.textContent = '✎ ' + (!heft && r ? (narrow ? '★' + r : '★'.repeat(r)) : (narrow ? '☆' : '☆ Bewerten'));
  b.classList.toggle('on', !heft && !!r);
  b.hidden = !S.onRate;
  refreshRateBar();
}
/** sichtbare Seiten (bei PDF), sonst [1] */
export function pagesNow() {
  return S.kind === 'pdf' && S.doc ? visiblePages() : [1];
}
const typing = () => !!document.activeElement?.matches?.('input, textarea, select, [contenteditable="true"]');
function refreshRateBar() {
  const bar = document.getElementById('vwRateBar');
  // während im Feld getippt wird, die Leiste nicht neu aufbauen (Fokus/Tastatur bliebe sonst nicht)
  if (bar && !bar.hidden && S.onRate && !(typing() && bar.contains(document.activeElement))) S.onRate(bar, S.queue[S.idx], pagesNow());
}
function toggleRateBar() {
  let bar = document.getElementById('vwRateBar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'vwRateBar';
    bar.hidden = true;
    bar.addEventListener('pointerdown', (e) => e.stopPropagation());
    bar.addEventListener('pointerup', (e) => e.stopPropagation());
    bar.addEventListener('click', (e) => e.stopPropagation());
    el.append(bar);
  }
  bar.hidden = !bar.hidden;
  if (!bar.hidden && !bar.children.length) bar.textContent = 'Lädt …';
  refreshRateBar();
}
export function closeRateBar() {
  const bar = document.getElementById('vwRateBar');
  if (bar) bar.hidden = true;
}

function starState() {
  const it = S.queue[S.idx];
  const b = $('vwStar');
  b.textContent = it?.star ? '♥' : '♡';
  b.classList.toggle('on', !!it?.star);
  b.title = it?.star ? 'Favorit – entfernen' : 'Zu den Favoriten';
}
