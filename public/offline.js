// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Notenmappe – Offline speichern: einzelne Stücke, Mappen, Ordner, Kategorien oder alles.
// Dateien liegen im Cache des Browsers (vom Service Worker auch offline ausgeliefert),
// die Angaben zu jedem gespeicherten Paket in einem eigenen Cache – so geht auch „alles“ (tausende Stücke).

const FILE_CACHE = 'nm-files';
const META_CACHE = 'nm-offmeta';
const PACKS = 'nm.packs';
const WARN_BYTES = 100e6;     // ab hier vorher fragen
const WARN_FILES = 300;
const THUMB_GUESS = 25e3;     // Vorschaubild ca. 25 KB

let D = null;   // { api, dialog, h, toast, onChange }
export function initOffline(deps) { D = deps; }

export const canOffline = () => 'caches' in window;
export const packs = () => JSON.parse(localStorage.getItem(PACKS) || '[]');
const savePacks = (p) => localStorage.setItem(PACKS, JSON.stringify(p));
export const findPack = (key) => packs().find((p) => p.key === key) || null;
const metaUrl = (key) => 'offline-paket?k=' + encodeURIComponent(key);

export const fmtBytes = (b) => b >= 1e9 ? (b / 1e9).toFixed(1).replace('.', ',') + ' GB'
  : b >= 1e6 ? Math.round(b / 1e6) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';

/** Angaben (Stück-Liste) eines Pakets */
async function packItems(key) {
  const r = await (await caches.open(META_CACHE)).match(metaUrl(key));
  return r ? r.json() : [];
}

/** Alle offline gespeicherten Stücke (ohne Doppelte) */
export async function offlineItems() {
  if (!canOffline()) return [];
  const seen = new Map();
  for (const p of packs()) for (const it of await packItems(p.key)) if (!seen.has(it.uid)) seen.set(it.uid, it);
  return [...seen.values()];
}

/** Stücke eines Pakets laden: Ansichten seitenweise über die Suche, sonst die mitgegebenen */
async function collect(spec, onStep) {
  if (spec.items) return spec.items;
  const out = [];
  for (let off = 0; ; off += 2000) {
    const r = await D.api('search', { ...spec.params, offset: off, limit: 2000 });
    out.push(...r.items);
    onStep?.(`Liste wird geholt … ${out.length}/${r.total}`);
    if (out.length >= r.total || !r.items.length) break;
  }
  return out;
}

const fileUrls = (items) => {
  const m = new Map();   // url → Größe (Hefte: mehrere Stücke, eine Datei)
  for (const it of items) if (it.url && !m.has(it.url)) m.set(it.url, it.size || 0);
  return m;
};
const thumbUrls = (items) => new Set(items.map((i) => i.thumb).filter(Boolean));

/**
 * Paket speichern bzw. aktualisieren.
 * spec: { key, type: 'file'|'list'|'view'|'all', name, items? | params? }
 */
export async function savePack(spec) {
  if (!canOffline()) { D.toast('Dieser Browser kann nichts offline speichern.', 4000); return false; }
  if (!navigator.onLine) { D.toast('Zum Offline-Speichern braucht es Internet.', 4000); return false; }
  const bar = progressBar();
  try {
    bar.set('Wird vorbereitet …');
    const items = (await collect(spec, bar.set)).filter((i) => i.url);
    if (!items.length) { bar.close(); D.toast('Hier gibt es nichts zum Speichern.', 3000); return false; }
    const files = fileUrls(items), thumbs = thumbUrls(items);
    const cache = await caches.open(FILE_CACHE);
    // schon vorhandene Dateien nicht nochmal laden
    const todo = [];
    let bytes = 0, k = 0;
    for (const [u, size] of files) {
      if (++k % 200 === 0) bar.set(`Prüfe, was schon da ist … ${k}/${files.size}`);
      if (!(await cache.match(u))) { todo.push(u); bytes += size; }
    }
    for (const u of thumbs) if (!(await cache.match(u))) { todo.push(u); bytes += THUMB_GUESS; }
    if (bytes > WARN_BYTES || todo.length > WARN_FILES) {
      bar.close();
      if (!(await confirmBig(spec.name, items.length, todo.length, bytes))) return false;
      bar.open();
    }
    navigator.storage?.persist?.().catch(() => {});
    const fail = await fetchAll(todo, cache, bar);
    if (bar.cancelled) { D.toast('Abgebrochen – schon Geladenes bleibt gespeichert.', 4000); return false; }
    // Angaben des Pakets ablegen
    const slim = items.map(({ text, snippet, ...rest }) => rest);
    await (await caches.open(META_CACHE)).put(metaUrl(spec.key), new Response(JSON.stringify(slim), { headers: { 'Content-Type': 'application/json' } }));
    let total = 0;
    for (const s of files.values()) total += s;
    const p = { key: spec.key, type: spec.type, name: spec.name, params: spec.params || null, listId: spec.listId ?? null,
      n: items.length, bytes: total, at: Date.now(), fail };
    savePacks([p, ...packs().filter((x) => x.key !== spec.key)]);
    bar.close();
    D.toast(fail ? `„${spec.name}“ offline gespeichert – ${fail} Dateien fehlgeschlagen` : `„${spec.name}“ ist jetzt offline verfügbar`, 4000);
    D.onChange?.();
    return true;
  } catch (e) {
    bar.close();
    D.toast('Offline speichern ging nicht: ' + e.message, 5000);
    return false;
  }
}

/** Mehrere Dateien gleichzeitig laden (4 parallel); gibt die Zahl der Fehler zurück */
async function fetchAll(urls, cache, bar) {
  let done = 0, fail = 0, next = 0;
  const t0 = Date.now();
  const worker = async () => {
    while (next < urls.length && !bar.cancelled) {
      const u = urls[next++];
      try {
        const r = await fetch(u, { cache: 'reload' });
        if (r.ok) await cache.put(u, r); else fail++;
      } catch { fail++; }
      done++;
      const left = done > 5 ? Math.round((Date.now() - t0) / done * (urls.length - done) / 60000) : null;
      bar.set(`Offline speichern … ${done}/${urls.length}` + (left ? ` (noch ca. ${left} Min.)` : ''), done / urls.length);
    }
  };
  await Promise.all([worker(), worker(), worker(), worker()]);
  return fail;
}

/** Warnung vor großen Speicherungen – mit freiem Platz auf dem Gerät */
async function confirmBig(name, nItems, nFiles, bytes) {
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const free = est?.quota ? est.quota - (est.usage || 0) : null;
  const tight = free !== null && bytes > free * 0.9;
  return D.dialog((done) => [
    D.h('h3', {}, 'Große Speicherung'),
    D.h('p', {}, `„${name}“: ${nItems} Stücke, ${nFiles} Dateien zu laden – etwa `, D.h('b', {}, fmtBytes(bytes)), '.'),
    free !== null ? D.h('p', { class: tight ? 'warn' : 'hint' }, tight
      ? `⚠ Auf diesem Gerät sind nur noch etwa ${fmtBytes(free)} für die App frei – das reicht wahrscheinlich nicht.`
      : `Frei für die App: etwa ${fmtBytes(free)}.`) : null,
    D.h('p', { class: 'hint' }, 'Am besten im WLAN. Die Seite dabei offen lassen; Abbrechen geht jederzeit, schon Geladenes bleibt.'),
    D.h('div', { class: 'btns' },
      D.h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
      D.h('button', { class: 'btn primary', onclick: () => done(true) }, tight ? 'Trotzdem versuchen' : 'Speichern')),
  ]);
}

/** Paket entfernen: nur Dateien löschen, die kein anderes Paket mehr braucht */
export async function removePack(key) {
  const rest = packs().filter((p) => p.key !== key);
  const keep = new Set();
  for (const p of rest) for (const it of await packItems(p.key)) { if (it.url) keep.add(it.url); if (it.thumb) keep.add(it.thumb); }
  const cache = await caches.open(FILE_CACHE);
  for (const it of await packItems(key)) {
    for (const u of [it.url, it.thumb]) if (u && !keep.has(u)) await cache.delete(u);
  }
  await (await caches.open(META_CACHE)).delete(metaUrl(key));
  savePacks(rest);
  D.onChange?.();
}

/** Fortschrittsanzeige unten mit „Abbrechen“ */
function progressBar() {
  const fill = D.h('div', { class: 'off-fill' });
  const txt = D.h('span', {}, '');
  const el = D.h('div', { class: 'off-prog' }, D.h('div', { class: 'off-track' }, fill), txt,
    D.h('button', { class: 'btn sm', onclick: () => { b.cancelled = true; txt.textContent = 'Wird abgebrochen …'; } }, 'Abbrechen'));
  const b = {
    cancelled: false,
    open: () => { if (!el.isConnected) document.body.append(el); },
    close: () => el.remove(),
    set: (t, f) => { b.open(); txt.textContent = t; if (f !== undefined) fill.style.width = Math.round(f * 100) + '%'; },
  };
  return b;
}

/** Offline-Suche: gespeicherte Stücke wie die Suche am Server filtern (einfacher) */
export function filterOffline(items, p) {
  const low = (s) => (s || '').toLowerCase();
  const terms = low(p.q).split(/\s+/).filter((t) => t.length >= 2);
  const srcs = p.src ? p.src.split(',') : null;
  const tops = p.top ? p.top.split(',') : null;   // Hauptordner
  const dances = p.dance ? p.dance.split(',') : null;
  const tags = p.tag ? p.tag.split(',') : null;
  const inFolder = (it) => [it.folder, ...(it.linked || [])].some((f) => f && (f === p.folder || (p.deep !== '0' && f.startsWith(p.folder + '/'))));
  return items.filter((it) =>
    (!srcs || srcs.includes(it.cat) || srcs.includes(it.src))
    && (!tops || tops.includes((it.folder || '').split('/')[0]))
    && (!p.folder || inFolder(it))
    && (!dances || dances.includes(it.dance))
    && (!tags || (it.tags || []).some((t) => tags.includes(t)))
    && (p.special !== 'stars' || it.star)
    && terms.every((t) => low(it.title + ' ' + it.folder + ' ' + it.name + ' ' + (it.heft || '')).includes(t)))
    .sort((a, b) => a.title.localeCompare(b.title, 'de'));
}
