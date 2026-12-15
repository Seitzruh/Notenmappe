// Notenmappe – Oberfläche
import { initViewer, openViewer, pagesNow } from './viewer.js';
import { initUpload, uploadDialog } from './upload.js';
import { initInstall, installHelp, isInstalled } from './install.js';
import { initOffline, canOffline, packs, findPack, savePack, removePack, offlineItems, filterOffline, fmtBytes } from './offline.js';

const $ = (id) => document.getElementById(id);
const FILE_CACHE = 'nm-files';

// --------------------------------------------------------------- DOM-Helfer
function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'style') e.style.cssText = v;
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k !== null && k !== undefined && k !== false) e.append(k instanceof Node ? k : String(k));
  return e;
}
const fmtSize = (b) => b > 1e6 ? (b / 1e6).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1e3)) + ' KB';
const fmtDate = (t) => new Date(t * 1000).toLocaleDateString('de-AT');
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
// Demo-Betrieb: Was dort gesperrt ist, bleibt sichtbar, aber grau – der Besucher sieht, dass es die Funktion gibt
const isDemo = () => S.info?.demo != null;
function demoOff(el) {
  el.classList.add('demo-off');
  el.setAttribute('aria-disabled', 'true');
  el.title = (el.title ? el.title + ' – ' : '') + 'in der Demo abgeschaltet';
  el.addEventListener('click', (e) => { e.preventDefault(); e.stopImmediatePropagation(); toast('In der Demo abgeschaltet – in deiner eigenen Notenmappe geht das.', 3000); }, true);
  return el;
}
/** Knopf nur mit Recht; in der Demo stattdessen grau und ohne Wirkung */
const may = (ok, mk) => (ok ? mk() : isDemo() ? demoOff(mk()) : null);

function toast(t, ms = 2200) {
  const e = $('toast');
  e.textContent = t;
  e.hidden = false;
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (e.hidden = true), ms);
}

// --------------------------------------------------------------- API
async function api(a, params = {}, body = null) {
  const qs = new URLSearchParams({ a, ...params });
  const res = await fetch('api.php?' + qs, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {});
  if (res.status === 401) {
    await loginDialog();
    return api(a, params, body);
  }
  const data = await res.json().catch(() => ({ error: 'Antwort unlesbar' }));
  if (!res.ok || data.error) throw new Error(data.error || 'Fehler ' + res.status);
  return data;
}

// --------------------------------------------------------------- Zustand
const S = {
  info: null,
  view: { type: 'all' },          // all | src | stars | recent | list | folder | shares
  q: '', scope: 'title',   // Suche: „nur Titel“ vorbelegt
  f: { src: new Set(), dance: new Set(), tag: new Set(), kind: new Set(), author: new Set(), psource: new Set(), rights: new Set() },
  sort: '',
  items: [], total: 0, limit: 200,
  sel: null,                      // ausgewählte uid
  picking: false, picked: new Set(), minr: localStorage.getItem('nm.minr') || '',
  folders: null, open: new Set(JSON.parse(localStorage.getItem('nm.open') || '[]')),
  listData: null,
};
const offlineLists = () => new Set(JSON.parse(localStorage.getItem('nm.offline') || '[]'));

// --------------------------------------------------------------- Start
async function boot() {
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
  // Zurück-Sperre: die unterste Verlaufsstufe gehört der App. „Zurück“ (z. B. nach dem Schließen der Notenansicht
  // auf dem Tablet) beendet die App so nicht versehentlich – nur zweimal Zurück kurz hintereinander.
  if (!history.state?.nmTop) {
    history.replaceState({ nmRoot: 1 }, '', location.href);
    history.pushState({ nmTop: 1 }, '', location.href);
  }
  let exitAt = 0;
  addEventListener('popstate', (e) => {
    if (!e.state?.nmRoot) return;
    const wasOpen = !$('viewer').hidden || !$('detail').hidden || !$('dialog').hidden || document.body.classList.contains('menu');
    if (!wasOpen && Date.now() - exitAt < 2500) { history.back(); return; }
    if (!wasOpen) { exitAt = Date.now(); toast('Zum Beenden noch einmal „Zurück“', 2500); }
    document.body.classList.remove('menu');
    history.pushState({ nmTop: 1 }, '', location.href);
  }, true);
  initViewer({
    onOpen: () => rememberSearch(),
    onSeen: (it) => api('opened', {}, { uid: it.uid, h: it.key || it.sha1 }).catch(() => {}),
    onShare: (it) => shareDialog(it),
    onEdit: (it, pages) => it.textonly ? textItemDialog(it) : editInViewer(it, pages),
    onRate: (bar, it, pages) => fillRateBar(bar, it, pages),
    onPage: async (it, pages) => {
      // Stück aus einem Heft (it.from): zählt das ganze Heft, nicht die Seiten des Stücks
      if (it.kind !== 'pdf' || (!it.from && (it.pages || 1) < 3)) return null;
      const tg = isHeft(it) ? await targetsFor(it, pages) : [];
      const names = [...new Set(tg.filter((x) => x.part && !x.whole).map((x) => x.part.title))];
      if (names.length) return names.join(' · ');
      // Heft ohne Inhaltsverzeichnis: erkannte Überschrift der Seite zeigen (≈ = automatisch erkannt)
      const heads = await pageHeads(it.sha1);
      const hs = [...new Set(pages.map((p) => (heads[p] || '').trim()).filter((x) => x.length >= 3))];
      return hs.length ? `≈ ${hs.join(' · ')}` : null;
    },
    onStar: async (it, on) => {
      await api('star', {}, { uid: it.uid, h: it.key || it.sha1, on });
      toast(on ? '♥ Zu den Favoriten' : 'Aus den Favoriten entfernt');
      loadInfo();
      return on;
    },
    onAddToList: (it) => addToListDialog([it.uid]),
    onNote: async (it) => (await api('note_get', { uid: it.uid, h: it.key || it.sha1 })).text || '',
    onNoteEdit: (it, text) => noteDialog(it, text),
  });
  initUpload({ api, dialog, h, toast, info: () => S.info });
  initInstall({ h, dialog, toast });
  initOffline({ api, dialog, h, toast, onChange: () => { renderNav(); renderHead(); if (S.view.type === 'offline') refresh(); } });
  // Dateien ins Fenster ziehen → Hochladen
  addEventListener('dragover', (e) => { if (e.dataTransfer?.types?.includes('Files') && $('dialog').hidden) { e.preventDefault(); document.body.classList.add('dropping'); } });
  addEventListener('dragleave', (e) => { if (!e.relatedTarget) document.body.classList.remove('dropping'); });
  addEventListener('drop', (e) => {
    document.body.classList.remove('dropping');
    if (!e.dataTransfer?.files?.length || !$('dialog').hidden) return;
    e.preventDefault();
    startUpload([...e.dataTransfer.files]);
  });
  // Handy: Menü von links hereinschieben. Breiter Bildschirm mit offenen Eigenschaften (z. B. Tablet hochkant):
  // Menü aus- und wieder einblenden, damit die Liste Platz hat – schließt man die Eigenschaften, ist es wieder da
  $('menuBtn').onclick = () => document.body.classList.toggle(matchMedia('(max-width: 760px)').matches ? 'menu' : 'side-off');
  $('scrim').onclick = () => document.body.classList.remove('menu');
  const q = $('q');
  q.addEventListener('input', debounce(() => {
    S.q = q.value.trim();
    // Suche bleibt in der gewählten Ansicht (Ordner samt Unterordnern, Mappe, Favoriten …) – erst „🔍 Alles durchsuchen“ hebt das auf
    if (S.q && ['tree', 'shares', 'folders', 'trash'].includes(S.view.type)) {
      S.view = { type: 'all' };
      history.replaceState(null, '', '#v=all');
      resetFilters();
      renderNav();
    }
    refresh();
  }, 250));
  $('scope').onchange = (e) => { S.scope = e.target.value; refresh(); };
  // eigener Knopf zum Leeren – am iPhone zeigt das Suchfeld von sich aus keinen
  const qClear = $('qClear');
  q.addEventListener('input', () => { qClear.hidden = !q.value; });
  qClear.onpointerdown = (e) => e.preventDefault();   // Tastatur bleibt offen
  qClear.onclick = () => { q.value = ''; q.dispatchEvent(new Event('input')); q.focus(); };
  // iPhone/iPad: bei offener Tastatur die App auf den sichtbaren Bereich verkleinern, sonst schiebt der
  // Browser beim Tippen die ganze Seite nach oben und das Suchfeld verschwindet
  const vv = window.visualViewport;
  if (vv) {
    const fit = () => {
      const st = document.documentElement.style;
      if (Math.abs(vv.scale - 1) > 0.01) return st.removeProperty('--app-h');   // hineingezoomt: nichts ändern
      st.setProperty('--app-h', Math.round(vv.height) + 'px');
      if (document.activeElement === q && (vv.offsetTop > 0 || scrollY > 0)) scrollTo(0, 0);
    };
    vv.addEventListener('resize', fit);
    vv.addEventListener('scroll', fit);
    q.addEventListener('focus', () => setTimeout(fit, 350));
  }
  initSearchHints(q);
  addEventListener('popstate', (e) => {
    if (!$('detail').hidden && !e.state?.nmDetail) hideDetail();
  });
  // Klick außerhalb der Details schließt sie (Klick auf ein anderes Stück öffnet dessen Details)
  document.addEventListener('click', (e) => {
    if ($('detail').hidden || !$('dialog').hidden || !$('viewer').hidden) return;
    const t = e.target;
    if (!t.isConnected || t.closest('#detail, #dialog, #viewer, .row, #installBanner, #toast, #menuBtn')) return;
    closeDetail();
  });
  addEventListener('online', netState);
  addEventListener('offline', netState);
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement.tagName !== 'INPUT' && $('viewer').hidden) { e.preventDefault(); q.focus(); }
    if (e.key === 'Escape' && $('viewer').hidden) closeDetail();
  });
  netState();
  restoreFromHash();
  resetFilters();
  await loadInfo();
  refresh();
  addEventListener('hashchange', async () => { keepAllFilters(); restoreFromHash(); resetFilters(); hideDetail(); renderNav(); await loadInfo(); refresh(); });
}

// Vorbelegung des Kategorie-Filters in „Alle“: keine – es wird alles durchsucht
const DEFAULT_SRC = [];
function resetFilters() {
  clearFilters();
  if (S.view.type !== 'all') return;
  // zurück in „Alle“: zuletzt dort gesetzte Filter wiederherstellen, sonst Vorbelegung
  if (S.allF) for (const k of Object.keys(S.allF)) S.allF[k].forEach((x) => S.f[k].add(x));
  else DEFAULT_SRC.forEach((k) => S.f.src.add(k));
}
// beim Verlassen von „Alle“ die Filter merken
function keepAllFilters() {
  if (S.view?.type !== 'all') return;
  S.allF = Object.fromEntries(['src', 'dance', 'tag', 'kind', 'author', 'psource', 'rights'].map((k) => [k, [...S.f[k]]]));
}

function clearFilters() {
  S.f.src.clear();
  S.f.dance.clear();
  S.f.tag.clear();
  S.f.kind.clear();
  S.f.author.clear();
  S.f.psource.clear();
  S.f.rights.clear();
}

function netState() {
  $('netState').textContent = navigator.onLine ? '' : '● offline';
}

function restoreFromHash() {
  const p = new URLSearchParams(location.hash.slice(1));
  let t = p.get('v') || 'all';
  if (t === 'tree') t = 'all';   // frühere Struktur-Ansicht entfällt (Ordner links)
  S.view = { type: t, id: p.get('id') || null };
}

function setView(v, keepQ = false) {
  keepAllFilters();
  S.view = v;
  if (v.type === 'folder' && v.id) {   // Ordnerbaum links bis zu diesem Ordner aufklappen
    const parts = v.id.split('/');
    for (let i = 1; i < parts.length; i++) S.open.add(parts.slice(0, i).join('/'));
    localStorage.setItem('nm.open', JSON.stringify([...S.open]));
  }
  S.sel = null;
  S.picking = false;
  S.picked.clear();
  S.ordering = false;
  // neue Ansicht (Kategorie, Mappe, Ordner …): Suchtext und Filter zurücksetzen –
  // außer bei „Alles durchsuchen“: dort wird mit dem eingetippten Begriff gleich weitergesucht
  S.q = keepQ ? $('q').value.trim() : '';
  $('q').value = S.q;
  $('qClear').hidden = !S.q;
  resetFilters();
  const p = new URLSearchParams({ v: v.type });
  if (v.id) p.set('id', v.id);
  // eigener Verlaufsschritt je Ansicht: Zurück-Taste (Handy) führt zur vorigen Ansicht/Ebene
  if (location.hash !== '#' + p) history.pushState(null, '', '#' + p);
  else history.replaceState(null, '', '#' + p);
  document.body.classList.remove('menu');
  hideDetail();   // Ansichtswechsel: ohne Verlaufsschritt schließen
  renderNav();
  refresh();
}

async function loadInfo() {
  S.info = await api('info');
  $('appName').textContent = S.info.app_name;
  document.title = S.info.app_name;
  $('builtAt').textContent = S.info.built_at ? 'Stand ' + S.info.built_at : '';
  // Demo-Betrieb: Band über der Suche (was geht, woher die Stücke stammen)
  if (isDemo() && !$('demoBar')) {
    const links = (S.info.demo_links || []).flatMap((l) => [' · ', h('a', { href: l.u, target: '_blank', rel: 'noopener' }, l.t)]);
    $('main').prepend(h('div', { id: 'demoBar' }, h('b', {}, 'Demo'),
      h('span', {}, ' – zum Ausprobieren, jede Nacht wird alles zurückgesetzt. ' + S.info.demo + ' '),
      h('button', { class: 'demo-help', onclick: () => demoHello() }, 'Was kann ich ausprobieren?'), ...links));
    // beim ersten Besuch kurz zeigen, was man ausprobieren kann
    let seen = false;
    try { seen = !!localStorage.getItem('nm-demo-hallo'); localStorage.setItem('nm-demo-hallo', '1'); } catch { /* ohne Speicher: jedes Mal zeigen */ }
    if (!seen) setTimeout(demoHello, 400);
  }
  renderNav();
}

// --------------------------------------------------------------- Navigation
function navItem(icon, label, n, view, extra = {}) {
  const on = S.view.type === view.type && String(S.view.id || '') === String(view.id || '');
  return h('button', { class: 'nav-i' + (on ? ' on' : '') + (extra.off ? ' off' : '') + (extra.sub ? ' sub' : '') + (extra.sub > 1 ? ' sub2' : ''), onclick: () => setView(view), title: label },
    h('span', { class: 'ic' }, icon), h('span', { class: 'lbl' }, label), n !== null ? h('span', { class: 'n' }, n) : null);
}

// einklappbare Bereiche links (gemerkt je Gerät)
const navClosed = new Set(JSON.parse(localStorage.getItem('nm.navClosed') || '[]'));
const navOpened = new Set(JSON.parse(localStorage.getItem('nm.navOpened') || '[]'));
const NAV_DEFAULT_CLOSED = new Set(['catinfo']);   // im Grundzustand zugeklappt
function navSection(key, label, extra, items, view = null) {
  const dflt = NAV_DEFAULT_CLOSED.has(key);
  const closed = dflt ? !navOpened.has(key) : navClosed.has(key);
  const toggle = () => {
    if (dflt) closed ? navOpened.add(key) : navOpened.delete(key);
    else closed ? navClosed.delete(key) : navClosed.add(key);
    localStorage.setItem('nm.navClosed', JSON.stringify([...navClosed]));
    localStorage.setItem('nm.navOpened', JSON.stringify([...navOpened]));
    renderNav();
  };
  // mit view: der Name öffnet die Ansicht (z. B. „Ordner“ → oberste Ebene), der Pfeil klappt auf und zu
  const name = !view ? label : h('span', { class: 'nav-open' + (S.view.type === view.type ? ' on' : ''), title: label + ' anzeigen', onclick: (e) => {
    e.stopPropagation();
    if (closed) { dflt ? navOpened.add(key) : navClosed.delete(key); localStorage.setItem('nm.navClosed', JSON.stringify([...navClosed])); localStorage.setItem('nm.navOpened', JSON.stringify([...navOpened])); }
    setView(view);
  } }, label);
  return [
    h('div', { class: 'nav-h fold' + (closed ? ' closed' : ''), role: 'button', title: closed ? 'Aufklappen' : 'Zuklappen', onclick: toggle },
      h('span', {}, closed ? '▸ ' : '▾ ', name), extra || null),
    ...(closed ? [] : items),
  ];
}

// Sammelmappen: Mappen mit gleichem grp stehen zusammen und lassen sich auf- und zuklappen (Zustand im Browser)
const grpOpen = new Set(JSON.parse(localStorage.getItem('nm.grpOpen') || '[]'));
const groupsOf = (lists) => [...new Set(lists.map((l) => l.grp || '').filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
const saveGrpOpen = () => localStorage.setItem('nm.grpOpen', JSON.stringify([...grpOpen]));

// own: eigene Mappen (mit Freigeben/Umbenennen); sonst Mappen eines anderen Benutzers, eine Ebene eingerückt (pre = Schlüssel-Vorsatz)
function listNavItems(lists, off, { own = true, pre = '', depth = 0 } = {}) {
  const item = (l, sub) => navItem(off.has(String(l.id)) ? '⬇' : '☰', l.name, l.n, { type: 'list', id: String(l.id) }, { sub });
  const cur = S.view.type === 'list' ? lists.find((l) => String(l.id) === String(S.view.id)) : null;
  const out = [];
  for (const g of groupsOf(lists)) {
    const inG = lists.filter((l) => l.grp === g);
    const open = grpOpen.has(pre + g) || cur?.grp === g;
    out.push(h('button', { class: 'nav-i grp' + (depth ? ' sub' : ''), title: open ? 'Zuklappen' : 'Aufklappen', onclick: () => {
      if (open) grpOpen.delete(pre + g); else grpOpen.add(pre + g);
      saveGrpOpen();
      // die gerade offene Mappe hält ihre Sammelmappe offen – beim Zuklappen zur Übersicht wechseln
      if (open && cur?.grp === g) setView({ type: 'all' }); else renderNav();
    } }, h('span', { class: 'ic' }, open ? '📂' : '📁'), h('span', { class: 'lbl' }, g), h('span', { class: 'n' }, inG.length)));
    if (open) {
      out.push(...inG.map((l) => item(l, depth + 1)));
      if (own) out.push(h('button', { class: 'nav-i sub off', title: 'Alle Mappen dieser Sammelmappe mit einem Link freigeben', onclick: () => shareDialog(null, null, null, g) },
        h('span', { class: 'ic' }, '🔗'), h('span', { class: 'lbl' }, 'Sammelmappe freigeben')));
      if (own) out.push(h('button', { class: 'nav-i sub off', onclick: () => renameGroupDialog(g) },
        h('span', { class: 'ic' }, '✎'), h('span', { class: 'lbl' }, 'Sammelmappe umbenennen')));
    }
  }
  out.push(...lists.filter((l) => !l.grp).map((l) => item(l, depth)));
  return out;
}

/** Mappen der anderen: je Benutzer zum Aufklappen, darunter seine Sammelmappen und Mappen wie bei ihm selbst */
function othersNavItems(lists, off) {
  const cur = S.view.type === 'list' ? lists.find((l) => String(l.id) === String(S.view.id)) : null;
  const out = [];
  for (const o of [...new Set(lists.map((l) => l.owner))].sort((a, b) => a.localeCompare(b, 'de'))) {
    const mine = lists.filter((l) => l.owner === o);
    const key = '\u0001' + o;
    const open = grpOpen.has(key) || cur?.owner === o;
    out.push(h('button', { class: 'nav-i grp', title: open ? 'Zuklappen' : 'Aufklappen', onclick: () => {
      if (open) grpOpen.delete(key); else grpOpen.add(key);
      saveGrpOpen();
      if (open && cur?.owner === o) setView({ type: 'all' }); else renderNav();
    } }, h('span', { class: 'ic' }, '👤'), h('span', { class: 'lbl' }, o), h('span', { class: 'n' }, mine.length)));
    if (open) out.push(...listNavItems(mine, off, { own: false, pre: key + '\u0001', depth: 1 }));
  }
  return out;
}

async function renameGroupDialog(g) {
  const to = await dialog((done) => {
    const inp = h('input', { type: 'text', value: g, onkeydown: (e) => e.key === 'Enter' && done(inp.value.trim()) });
    return [h('h3', {}, 'Sammelmappe umbenennen'), inp, h('div', { class: 'btns' },
      h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: () => done(inp.value.trim()) }, 'Speichern'))];
  });
  if (!to || to === g) return;
  S.info.lists = (await api('group_rename', {}, { from: g, to })).lists;
  if (grpOpen.delete(g)) { grpOpen.add(to); saveGrpOpen(); }
  renderNav();
}

/** Sammelmappe wählen: vorhandene, neue oder keine. Ergebnis: Name, '' (keine) oder null (abgebrochen) */
async function pickGroupDialog(L) {
  const groups = groupsOf(S.info.lists);
  const g = await dialog((done) => [
    h('h3', {}, `„${L.name}“ in eine Sammelmappe legen`),
    h('p', { class: 'hint' }, 'Eine Sammelmappe fasst mehrere Mappen zusammen. Links lässt sie sich auf- und zuklappen.'),
    h('div', { class: 'pick' },
      ...groups.map((x) => h('button', { class: 'btn' + (x === L.grp ? ' on' : ''), onclick: () => done(x) }, (x === L.grp ? '✓ ' : '📁 ') + x)),
      h('button', { class: 'btn primary', onclick: () => done('new') }, '+ Neue Sammelmappe …'),
      L.grp ? h('button', { class: 'btn', onclick: () => done('') }, '↩ Aus der Sammelmappe nehmen') : null),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen')),
  ]);
  if (g !== 'new') return g;
  return dialog((done) => {
    const inp = h('input', { type: 'text', placeholder: 'z. B. Auftritte 2026, Hochzeiten, Üben', onkeydown: (e) => e.key === 'Enter' && done(inp.value.trim() || null) });
    return [h('h3', {}, 'Neue Sammelmappe'), inp, h('div', { class: 'btns' },
      h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: () => done(inp.value.trim() || null) }, 'Anlegen'))];
  });
}

function renderNav() {
  const I = S.info;
  if (!I) return;
  const off = offlineLists();
  const nav = $('nav');
  const kids = [
    may(I.can_upload, () => h('button', { class: 'btn primary upload-btn', onclick: () => startUpload() }, '⬆ Noten hochladen')),
    navItem('🔍', 'Suche', null, { type: 'all' }),
    navItem('♥', 'Favoriten', I.stars || null, { type: 'stars' }),
    navItem('🕘', 'Zuletzt geöffnet', null, { type: 'recent' }),
    ...navSection('lists', 'Meine Mappen', h('button', { title: 'Neue Mappe', onclick: (e) => { e.stopPropagation(); newListDialog(); } }, '+'),
      I.lists.length ? listNavItems(I.lists, off)
        : [h('div', { class: 'nav-i off' }, h('span', { class: 'ic' }), h('span', { class: 'lbl' }, 'noch keine – mit + anlegen'))]),
    ...(I.others_lists?.length ? navSection('others', 'Mappen der anderen', null,
      othersNavItems(I.others_lists, off)) : []),
    ...navSection('folders', 'Ordner', may(I.can_upload && !isDemo(), () => h('button', { title: 'Neuer Ordner in der obersten Ebene – wird zugleich ein neuer Filter', onclick: (e) => { e.stopPropagation(); newSubfolder(''); } }, '+')),
      [h('div', { class: 'tree', id: 'tree' })], { type: 'folders' }),
    ...navSection('more', 'Weiteres', null, [
      navItem('🔗', 'Freigaben', null, { type: 'shares' }),
      may(I.admin && I.auth, () => h('button', { class: 'nav-i', onclick: () => { document.body.classList.remove('menu'); usersDialog(); } },
        h('span', { class: 'ic' }, '👥'), h('span', { class: 'lbl' }, 'Benutzer'))),
      I.uploads ? navItem('⬆', 'Neu hochgeladen', I.uploads, { type: 'uploads' }) : null,
      canOffline() ? navItem('📴', 'Offline gespeichert', packs().length || null, { type: 'offline' }) : null,
      I.trash ? navItem('🗑', 'Papierkorb', I.trash, { type: 'trash' }) : null,   // nur wenn etwas darin liegt
      h('button', { class: 'nav-i', onclick: () => { document.body.classList.remove('menu'); helpDialog(); } },
        h('span', { class: 'ic' }, '❓'), h('span', { class: 'lbl' }, 'Hilfe')),
      // Urheberangabe + Quellcode (AGPL-3.0, Zusatzbedingung 7(b) in NOTICE.md) – bei Weiterentwicklung erhalten
      h('button', { class: 'nav-i', onclick: () => { document.body.classList.remove('menu'); aboutDialog(); } },
        h('span', { class: 'ic' }, 'ⓘ'), h('span', { class: 'lbl' }, 'Über die Notenmappe')),
    ].filter(Boolean)),
    isInstalled() ? null : h('button', { class: 'nav-i', onclick: () => { document.body.classList.remove('menu'); installHelp(); } },
      h('span', { class: 'ic' }, '📲'), h('span', { class: 'lbl' }, 'Auf den Startbildschirm')),
  ];
  if (I.auth) kids.push(h('button', { class: 'nav-i', onclick: async () => { await api('logout'); location.reload(); } },
    h('span', { class: 'ic' }, '⎋'), h('span', { class: 'lbl' }, 'Abmelden')));
  nav.replaceChildren(...kids.filter(Boolean));
  renderTree();
}

/** Symbol eines Hauptordners (= Kategorie); eigene Hauptordner bekommen das Ordner-Symbol */
const STD_ICONS = { gs: '🪗', gsb: '🪗', noten: '𝄞', texte: '✎', gitarre: '🎸', videos: '▶', audio: '🎧' };
const keyIcon = (k) => S.info.folder_icons?.[k] || STD_ICONS[k] || '📁';   // selbst gewählt, sonst vorgegeben
const folderIcon = (f) => (f.parent ? '📁' : keyIcon(f.path));
// Symbole zur Auswahl für Hauptordner – dazu ein Feld für ein beliebiges eigenes
const ICON_CHOICES = ['📁', '🗂️', '🪗', '🎸', '𝄞', '🎼', '🎵', '🎶', '🎹', '🎻', '🎺', '🎷', '🥁', '🪕', '🪈', '📯', '🔔', '🎤', '🎧', '📻',
  '✎', '📝', '📖', '📚', '📜', '▶', '🎬', '📷', '🎄', '⭐', '❤️', '🎉', '🎂', '💒', '⛪', '🍺', '💃', '🕺', '👶', '🧒', '🏔️', '🌲', '☀️', '❄️', '🏠', '🚌', '📎', '🔒'];
/** Auswahl eines Symbols: Raster zum Antippen und ein Feld für ein eigenes Zeichen; .value liefert die Wahl */
function iconPicker(current) {
  const box = h('div', { class: 'icon-pick' });
  box.value = current || '📁';
  const mark = () => btns.forEach((b) => b.classList.toggle('on', b.textContent === box.value));
  const own = h('input', { type: 'text', maxlength: 8, placeholder: 'eigenes', title: 'Beliebiges Zeichen oder Emoji eintippen', value: ICON_CHOICES.includes(box.value) ? '' : box.value,
    oninput: () => { box.value = own.value.trim() || '📁'; mark(); } });
  const btns = ICON_CHOICES.map((ic) => h('button', { type: 'button', class: 'ip-i', onclick: () => { box.value = ic; own.value = ''; mark(); } }, ic));
  mark();
  box.append(...btns, own);
  setTimeout(() => { if (document.activeElement === own && !own.value) own.blur(); }, 80);   // am Handy nicht gleich die Tastatur öffnen
  return box;
}
async function folderIconDialog(key) {
  const pick = iconPicker(keyIcon(key));
  const ok = await dialog((done) => [h('h3', {}, `Symbol für „${srcLabel(key)}“`), pick,
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: () => done(true) }, 'Übernehmen'))]);
  if (!ok) return;
  try {
    await api('folder_icon', {}, { path: key, icon: pick.value === (STD_ICONS[key] || '📁') ? '' : pick.value });
    await loadInfo();
    refresh();
  } catch (e) { toast(e.message, 5000); }
}

async function renderTree() {
  if (!S.folders) {
    try { S.folders = await api('folders'); } catch { return; }
  }
  const byParent = {};
  for (const f of S.folders) (byParent[f.parent] ||= []).push(f);
  const tree = $('tree');
  if (!tree) return;
  const out = [];
  const walk = (parent, depth) => {
    for (const f of byParent[parent] || []) {
      const hasKids = !!byParent[f.path];
      const open = S.open.has(f.path);
      const on = S.view.type === 'folder' && S.view.id === f.path;
      const label = depth === 0 ? (S.info.sources.find((s) => s.key === f.src)?.label || f.name) : f.name;
      const el = h('div', { class: 'nav-i' + (on ? ' on' : ''), style: `padding-left:${6 + depth * 14}px`, role: 'button' },
        h('span', {
          class: 'tw', onclick: (e) => {
            e.stopPropagation();
            open ? S.open.delete(f.path) : S.open.add(f.path);
            localStorage.setItem('nm.open', JSON.stringify([...S.open]));
            renderTree();
          },
        }, hasKids ? (open ? '▾' : '▸') : ''),
        h('span', { class: 'lbl', title: f.path, onclick: () => {
          // nochmal auf den gewählten Ordner tippen: Unterordner auf-/zuklappen
          if (on && hasKids) {
            open ? S.open.delete(f.path) : S.open.add(f.path);
            localStorage.setItem('nm.open', JSON.stringify([...S.open]));
            return renderTree();
          }
          if (hasKids) { S.open.add(f.path); localStorage.setItem('nm.open', JSON.stringify([...S.open])); }
          setView({ type: 'folder', id: f.path });
        } }, depth === 0 ? h('span', { class: 'fic' }, folderIcon(f)) : null, label, f.private === 1 ? h('span', { class: 'lock', title: 'Privat – nur für dich' }, ' 🔒') : null),
        h('span', { class: 'n' }, f.n));
      dropTarget(el, f.path);
      out.push(el);
      if (hasKids && open) walk(f.path, depth + 1);
    }
  };
  walk('', 0);
  tree.replaceChildren(...out);
  tree.querySelector('.nav-i.on')?.scrollIntoView({ block: 'nearest' });
}

// --------------------------------------------------------------- Laden & Anzeigen
/** Suchangaben der aktuellen Ansicht (ohne Seitengröße) – auch für „Offline speichern“ */
function searchParams() {
  const v = S.view;
  const params = { q: S.q, in: S.scope };
  // beim Suchen ist „Beste Treffer zuerst“ vorbelegt
  params.sort = S.sort || 'rank';   // „Beste Treffer zuerst“ ist vorbelegt (ohne Suche: wie Titel A–Z)
  if (S.minr) params.minr = S.minr;
  // Filter-Knöpfe oben = Hauptordner (oberste Ebene der Ordner)
  if (S.f.src.size) params.top = [...S.f.src].join(',');
  if (v.type === 'src') params.src = v.id;   // frühere Kategorie-Ansicht (alte Lesezeichen, Offline-Pakete)
  if (S.f.dance.size) params.dance = [...S.f.dance].join(',');
  if (S.f.tag.size) params.tag = [...S.f.tag].join(',');
  if (S.f.kind.size) params.kind = [...S.f.kind].join(',');
  for (const k of ['author', 'psource', 'rights']) if (S.f[k].size) params[k] = [...S.f[k]][0];
  if (v.type === 'folder') params.folder = v.id;
  if (v.type === 'stars') params.special = 'stars';
  if (v.type === 'recent') { params.special = 'recent'; if (!S.sort) params.sort = 'opened'; }
  if (v.type === 'uploads') { params.special = 'uploads'; if (!S.sort) params.sort = 'new'; }
  return params;
}

/** Ordner wie im Datei-Explorer: ohne Suchtext nur die Stücke genau dieses Ordners, Unterordner als eigene Zeilen.
 *  Mit Suchtext wird der Ordner samt Unterordnern durchsucht. */
const flatFolder = () => S.view.type === 'folder' && !!S.view.id && !S.q;
const subFolders = () => S.view.type === 'folders' ? (S.folders || []).filter((f) => !f.parent)   // oberste Ebene: Reihenfolge wie links
  : !flatFolder() ? [] : (S.folders || []).filter((f) => f.parent === S.view.id)
    .sort((a, b) => a.name.localeCompare(b.name, 'de', { numeric: true }));
/** Zeichen „Ordner mit Pfeil nach oben“ vor „Ebene höher“ */
function upIcon() {
  const s = h('span', { class: 'up-ic' });
  s.innerHTML = '<svg viewBox="0 0 24 20" width="20" height="17" aria-hidden="true"><path d="M1 3.5A1.5 1.5 0 0 1 2.5 2h6l2 2.5h11A1.5 1.5 0 0 1 23 6v11.5a1.5 1.5 0 0 1-1.5 1.5h-19A1.5 1.5 0 0 1 1 17.5z" fill="#f5c84c" stroke="#c99a1e" stroke-width="1"/><path d="M17 15.5h-6.5V8.5M7.6 11.2l2.9-3.1 2.9 3.1" fill="none" stroke="#3a3a3a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  return s;
}
/** oberste Ebene der Ordner (Gitarre, Griffschrift …) – wie „Dieser PC“ im Datei-Explorer */
async function showFolderRoot() {
  if (!S.folders) { try { S.folders = await api('folders'); } catch (e) { return showError(e); } }
  S.items = [];
  S.total = 0;
  S.listData = null;
  S.offlineResult = false;
  renderHead();
  renderFilters();
  renderRows();
}

// ---------------------------------------------------------------- Suchvorschläge
// Unter dem Suchfeld: zuletzt gesuchte Begriffe (im Browser gemerkt) und passende Titel aus den Treffern
const RECENT_KEY = 'nm.recentSearch';
const recentSearches = () => { try { return JSON.parse(localStorage.getItem(RECENT_KEY)) || []; } catch { return []; } };
const foldText = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');

/** aktuellen Suchbegriff merken (beim Öffnen eines Treffers, Enter oder Auswahl) */
function rememberSearch(term = S.q) {
  term = String(term || '').trim();
  if (term.length < 2) return;
  const list = [term, ...recentSearches().filter((x) => foldText(x) !== foldText(term))].slice(0, 12);
  localStorage.setItem(RECENT_KEY, JSON.stringify(list));
}

function initSearchHints(q) {
  const box = h('div', { class: 'search-hints', hidden: true, role: 'listbox' });
  document.body.append(box);
  let sel = -1, opts = [];
  const close = () => { box.hidden = true; sel = -1; };
  const pick = (term) => {
    q.value = term;
    S.q = term;
    rememberSearch(term);
    close();
    q.dispatchEvent(new Event('input'));
    q.blur();
  };
  const draw = () => {
    const v = q.value.trim(), fv = foldText(v);
    const recent = recentSearches().filter((x) => !fv || (foldText(x).includes(fv) && foldText(x) !== fv)).slice(0, fv ? 4 : 8);
    // Titel aus den aktuellen Treffern, die den Begriff enthalten (gleichlautende nur einmal)
    const seen = new Set(recent.map(foldText));
    const titles = [];
    if (fv.length >= 2) for (const it of S.items || []) {
      const ft = foldText(it.title);
      if (!ft.includes(fv) || ft === fv || seen.has(ft)) continue;
      seen.add(ft);
      titles.push(it.title);
      if (titles.length >= 6) break;
    }
    opts = [...recent.map((t) => ({ t, recent: true })), ...titles.map((t) => ({ t }))];
    if (!opts.length || document.activeElement !== q) return close();
    sel = Math.min(sel, opts.length - 1);
    box.replaceChildren(
      ...(recent.length ? [h('div', { class: 'sh-h' }, 'Zuletzt gesucht',
        h('button', { class: 'linkish', onpointerdown: (e) => e.preventDefault(), onclick: () => { localStorage.removeItem(RECENT_KEY); draw(); } }, 'alle löschen'))] : []),
      ...opts.map((o, i) => [
        !o.recent && (i === 0 || opts[i - 1].recent) ? h('div', { class: 'sh-h' }, 'Passende Titel') : null,
        h('div', { class: 'sh-i' + (i === sel ? ' on' : ''), role: 'option', onpointerdown: (e) => e.preventDefault(), onclick: () => pick(o.t) },
          h('span', { class: 'ic' }, o.recent ? '🕘' : '♪'), h('span', { class: 'lbl' }, o.t),
          o.recent ? h('button', { class: 'sh-x', title: 'Aus der Liste nehmen', onclick: (e) => {
            e.stopPropagation();
            localStorage.setItem(RECENT_KEY, JSON.stringify(recentSearches().filter((x) => x !== o.t)));
            draw();
          } }, '×') : null),
      ]).flat().filter(Boolean),
    );
    const r = q.closest('.search').getBoundingClientRect();
    box.style.left = r.left + 'px';
    box.style.top = r.bottom + 4 + 'px';
    box.style.width = r.width + 'px';
    box.hidden = false;
  };
  draw.later = debounce(draw, 300);   // Titel kommen erst mit den neuen Treffern
  q.addEventListener('focus', () => { sel = -1; draw(); });
  q.addEventListener('blur', () => setTimeout(close, 150));
  q.addEventListener('input', () => { sel = -1; draw(); draw.later(); });
  q.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (box.hidden) return draw();
      e.preventDefault();
      const n = opts.length;
      sel = e.key === 'ArrowDown' ? (sel + 1 >= n ? -1 : sel + 1) : (sel <= -1 ? n - 1 : sel - 1);
      draw();
    } else if (e.key === 'Enter') {
      if (sel >= 0 && opts[sel]) { e.preventDefault(); pick(opts[sel].t); }
      else { rememberSearch(q.value); close(); q.blur(); }
    } else if (e.key === 'Escape') close();
  });
  addEventListener('resize', () => { if (!box.hidden) draw(); });
}

async function refresh(more = false) {
  const v = S.view;
  if (!more) S.limit = 200;
  closeDetailIfGone();
  if (v.type === 'list') return showList();
  if (v.type === 'shares') return showShares();
  if (v.type === 'tree') return showTreeView();
  if (v.type === 'folders') return showFolderRoot();
  if (v.type === 'offline') return showOffline();
  if (v.type === 'trash') return showTrash();
  const params = { ...searchParams(), limit: S.limit };
  if (flatFolder()) params.deep = '0';
  const seq = (refresh.seq = (refresh.seq || 0) + 1);
  let r;
  try { r = await api('search', params); } catch (e) {
    // ohne Netz: aus den offline gespeicherten Stücken suchen
    if (navigator.onLine || !packs().length) return showError(e);
    const items = filterOffline(await offlineItems(), params);
    r = { items: items.slice(0, S.limit), total: items.length, offline: true };
  }
  if (seq !== refresh.seq) return;
  S.offlineResult = !!r.offline;
  S.items = r.items;
  S.total = r.total;
  if (document.activeElement === $('q')) $('q').dispatchEvent(new Event('focus'));
  S.facetDances = r.dances || null;
  S.listData = null;
  renderHead();
  renderFilters();
  renderRows();
}

function showError(e) {
  $('results').replaceChildren(h('div', { class: 'empty' }, navigator.onLine ? 'Fehler: ' + e.message
    : 'Offline – diese Ansicht ist nicht gespeichert. Offline verfügbar ist, was du mit „⬇ Offline speichern“ gesichert hast (siehe „Offline gespeichert“ links).'));
}

function viewTitle() {
  const v = S.view;
  if (v.type === 'all') return 'Suche';
  if (v.type === 'stars') return 'Favoriten';
  if (v.type === 'recent') return 'Zuletzt geöffnet';
  if (v.type === 'uploads') return 'Neu hochgeladen (3 Tage)';
  if (v.type === 'src') return S.info.sources.find((s) => s.key === v.id)?.label || v.id;
  if (v.type === 'folder') return v.id.split('/').slice(1).join(' › ') || (S.info.sources.find((s) => s.key === v.id)?.label ?? v.id);
  if (v.type === 'shares') return 'Freigaben';
  if (v.type === 'tree') return 'Struktur';
  if (v.type === 'folders') return 'Ordner';
  if (v.type === 'offline') return 'Offline gespeichert';
  if (v.type === 'trash') return 'Papierkorb';
  if (v.type === 'list') return S.listData?.list.name || 'Mappe';
  return '';
}

function renderHead() {
  $('viewTitle').textContent = viewTitle();
  // „Alle“ + Anzahl über dem Filter ist überflüssig – dort ausblenden
  const vt = document.querySelector('.vh-title');
  vt.hidden = S.view.type === 'all';
  // eingeschränkte Ansicht (Mappe, Ordner, Favoriten …): daneben immer zurück zu „Alle“
  vt.querySelector('.to-all')?.remove();
  // Suchfeld zeigt, wo gesucht wird
  $('q').placeholder = S.view.type === 'folder' ? `In „${S.view.id.split('/').pop()}“ und Unterordnern suchen …`
    : ['all', 'folders'].includes(S.view.type) ? 'Suchen: Titel, Ordner, Text …' : `In „${viewTitle()}“ suchen …`;
  if (!vt.hidden) vt.append(h('button', { class: 'btn primary to-all', title: 'Zur Suche über alle Stücke (nicht nur in dieser Ansicht)', onclick: () => setView({ type: 'all' }, true) }, '🔍 Alles durchsuchen'));
  renderFolderBar();
  const n = S.view.type === 'list' ? filteredListItems().length : S.total;
  const nSub = subFolders().length;
  $('count').textContent = S.view.type === 'folders' ? `${nSub} Ordner` : (nSub ? `${nSub} Ordner · ` : '') + (n === 1 ? '1 Eintrag' : `${n} Einträge`);
  const acts = [];
  const items = currentItems();
  if (S.view.type === 'list') {
    const L = S.listData.list;
    const off = offlineLists().has(String(L.id)) || !!findPack('list:' + L.id);
    acts.push(
      h('button', { class: 'btn sm', onclick: () => makeOffline(L, S.listData.items) }, off ? '⬇ Offline aktualisieren' : '⬇ Offline speichern'));
    // Mappe eines anderen Benutzers: nur ansehen
    if ((L.user ?? '') !== (S.info.ukey ?? '')) {
      acts.push(h('span', { class: 'badge', title: 'Mappe eines anderen Benutzers – nur ansehen' }, '👤 nur ansehen'));
      // Stücke auswählen und in eine eigene Mappe übernehmen (Einträge ohne Noten gehen nicht mit)
      const can = items.filter((i) => !i.textonly);
      if (can.length) {
        acts.push(h('button', { class: 'btn sm' + (S.picking ? ' primary' : ''), onclick: () => { S.picking = !S.picking; S.picked.clear(); renderList(); } },
          S.picking ? `✓ ${S.picked.size} ausgewählt` : '☐ Auswählen'));
        if (S.picking) {
          const all = can.every((i) => S.picked.has(i.uid));
          acts.push(h('button', { class: 'btn sm', title: 'Alle Stücke dieser Mappe auswählen', onclick: () => {
            if (all) S.picked.clear(); else can.forEach((i) => S.picked.add(i.uid));
            renderList();
          } }, all ? '☐ Keine' : '☑ Alle'));
          if (S.picked.size) acts.push(h('button', { class: 'btn sm primary', title: 'Ausgewählte Stücke in eine eigene Mappe übernehmen', onclick: () => addToListDialog([...S.picked]) }, '+ In meine Mappe'));
        } else acts.push(h('button', { class: 'btn sm', title: 'Alle Stücke dieser Mappe in eine eigene Mappe übernehmen', onclick: () => addToListDialog(can.map((i) => i.uid)) }, '+ Alle in meine Mappe'));
      }
    } else acts.push(
      h('button', { class: 'btn sm' + (S.ordering ? ' primary' : ''), title: 'Spielfolge festlegen: Stücke mit ▲ ▼ verschieben (wird sofort gespeichert)', onclick: () => {
        if (!S.ordering && (S.q || S.f.dance.size || S.f.tag.size)) return toast('Zum Sortieren erst Suche/Filter leeren');
        S.ordering = !S.ordering; renderList();
      } }, S.ordering ? '✓ Reihenfolge fertig' : '↕ Reihenfolge'),
      h('button', { class: 'btn sm', title: 'Mitspieler sehen die Mappe über einen Link – ohne Konto', onclick: () => shareDialog(null, L) }, '🔗 Freigabe'),
      may(S.info.can_upload, () => h('button', { class: 'btn sm', title: 'Noten hochladen und gleich in diese Mappe legen', onclick: () => startUpload([], { listId: L.id }) }, '⬆ Hochladen')),
      h('button', { class: 'btn sm', title: 'Stück ohne Noten als Hinweis eintragen (z. B. auswendig gespielt)', onclick: () => textItemDialog(null, L) }, '📝 Ohne Noten'),
      h('button', { class: 'btn sm', onclick: () => listMenu(L) }, '⋯'),
    );
  } else if (S.view.type === 'offline') {
    // Verwaltung steht in der Liste selbst
  } else if (!['shares', 'tree', 'folders', 'trash'].includes(S.view.type)) {
    const flat = flatFolder();   // Ordner: offline immer samt Unterordnern
    if (canOffline() && !S.offlineResult && (S.total || nSub)) {
      const key = viewPackKey();
      acts.push(h('button', { class: 'btn sm quiet', title: flat ? 'Diesen Ordner samt Unterordnern auf diesem Gerät speichern – geht dann auch ohne Internet'
        : 'Alles, was diese Ansicht zeigt (samt Filter und Suche), auf diesem Gerät speichern – geht dann auch ohne Internet',
        onclick: () => savePack({ key, type: 'view', name: viewPackName(), params: searchParams() }) }, findPack(key) ? '⬇ Offline aktualisieren' : flat ? '⬇ Offline speichern' : `⬇ Offline speichern (${S.total})`));
    }
    acts.push(h('button', { class: 'btn sm' + (S.picking ? ' primary' : ' quiet'), onclick: () => { S.picking = !S.picking; S.picked.clear(); renderHead(); renderRows(); } },
      S.picking ? `✓ ${S.picked.size} ausgewählt` : '☐ Auswählen'));
    if (S.picking && items.length) {
      const all = items.every((i) => S.picked.has(i.uid));
      acts.push(h('button', { class: 'btn sm', title: 'Alle Einträge dieser Ansicht auswählen', onclick: async () => {
        // noch nicht alle geladen (z. B. großer Ordner): erst alle holen
        if (!all && S.total > S.items.length) { S.limit = Math.min(S.total, 2000); await refresh(true); }
        if (all) S.picked.clear(); else currentItems().forEach((i) => S.picked.add(i.uid));
        renderHead(); renderRows();
      } }, all ? '☐ Keine' : '☑ Alle'));
    }
    if (S.picking && S.picked.size) acts.push(h('button', { class: 'btn sm primary', onclick: () => addToListDialog([...S.picked]) }, '+ Zur Mappe'));
    const fsUids = items.filter((i) => S.picked.has(i.uid) && canFs(i)).map((i) => i.uid);
    if (S.picking && fsUids.length) acts.push(h('button', { class: 'btn sm', title: 'Ausgewählte Stücke in einen anderen Ordner legen (am PC auch: auf einen Ordner ziehen)', onclick: () => moveDialog(fsUids) }, `→ Verschieben (${fsUids.length})`));
    if (S.picking && S.picked.size) acts.push(h('button', { class: 'btn sm', title: 'Komponist, Quelle und Rechte für alle ausgewählten Stücke setzen', onclick: () => bulkInfoDialog([...S.picked]) }, `✎ Angaben (${S.picked.size})`));
    if (S.picking && fsUids.length) acts.push(h('button', { class: 'btn sm danger', title: 'Ausgewählte Stücke löschen', onclick: () => deleteItems(fsUids) }, `🗑 Löschen (${fsUids.length})`));
    if (!S.picking && items.length && S.view.type !== 'recent')
      acts.push(h('button', { class: 'btn sm quiet', title: 'Alle angezeigten Einträge in eine Mappe übernehmen', onclick: () => addToListDialog(items.map((i) => i.uid)) }, '+ Alle zur Mappe'));
  }
  $('viewActions').replaceChildren(...acts);
}

/** Ordner privat / für alle sichtbar (nur der Besitzer; gilt für alles darin, auch Unterordner) */
function folderPrivateBtn(path) {
  if (!S.info.owner || !S.info.auth) return null;
  const f = (S.folders || []).find((x) => x.path === path);
  if (f?.private === 2) return h('span', { class: 'hint', title: 'Ein übergeordneter Ordner ist privat' }, '🔒 liegt in privatem Ordner');
  const on = f?.private === 1;
  return h('button', { class: 'btn sm', title: on ? 'Wieder für alle Benutzer sichtbar machen'
    : 'Nur du siehst diesen Ordner samt Unterordnern – andere Benutzer nicht. Freigabe-Links gehen trotzdem.',
  onclick: async () => {
    await api('private_set', {}, { kind: 'folder', path, on: !on });
    toast(on ? 'Ordner ist wieder für alle sichtbar' : '🔒 Ordner ist jetzt privat – nur du siehst ihn');
    S.folders = await api('folders');
    renderTree(); renderFolderBar(); refresh();
  } }, on ? '🔓 Für alle sichtbar machen' : '🔒 Privat');
}

// Ordneransicht: Pfad zum Anklicken (Alle › Griffschrift › … ), eine Ebene höher, Unterordner
function renderFolderBar() {
  let bar = $('folderBar');
  if (!bar) {
    bar = h('div', { id: 'folderBar' });
    $('viewHead').after(bar);
  }
  const v = S.view;
  if (v.type === 'folders') {   // oberste Ebene: nur das Häuschen, keine „Ebene höher“
    bar.hidden = false;
    return bar.replaceChildren(...[
      h('div', { class: 'crumbs' }, h('button', { class: 'crumb on', disabled: true }, '🏠 Ordner')),
      may(S.info.can_upload && !isDemo(), () => h('div', { class: 'crumbs' }, h('button', { class: 'btn sm', title: 'Neuer Ordner in der obersten Ebene – wird zugleich ein neuer Filter', onclick: () => newSubfolder('') }, '+ Hauptordner'))),
    ].filter(Boolean));
  }
  if (v.type !== 'folder' || !v.id) { bar.hidden = true; return bar.replaceChildren(); }
  bar.hidden = false;
  const parts = v.id.split('/');
  const srcLabel = S.info.sources.find((s) => s.key === parts[0])?.label || parts[0];
  const crumbs = [h('button', { class: 'crumb', title: 'Oberste Ebene: alle Ordner', onclick: () => setView({ type: 'folders' }) }, '🏠 Ordner')];
  parts.forEach((name, i) => {
    const path = parts.slice(0, i + 1).join('/');
    const last = i === parts.length - 1;
    const cb = h('button', { class: 'crumb' + (last ? ' on' : ''), disabled: last, onclick: () => setView({ type: 'folder', id: path }) }, i === 0 ? srcLabel : name);
    if (!last) dropTarget(cb, path);
    crumbs.push(h('span', { class: 'csep' }, '›'), cb);
  });
  const me = (S.folders || []).find((f) => f.path === v.id);
  const sub = parts.length > 1;   // Hauptordner (Kategorien) bleiben fest
  const empty = me && me.n === 0 && !(S.folders || []).some((f) => f.parent === v.id);
  const pend = S.info.fs_pending;
  const up = parts.length > 1 ? { type: 'folder', id: parts.slice(0, -1).join('/') } : { type: 'folders' };
  bar.replaceChildren(...[
    h('div', { class: 'crumbs' }, h('button', { class: 'btn sm', title: 'Eine Ebene höher', onclick: () => setView(up) }, upIcon(), 'Ebene höher'), ...crumbs),
    h('div', { class: 'crumbs' },
      may(S.info.can_upload, () => h('button', { class: 'btn sm', title: 'Noten in diesen Ordner hochladen', onclick: () => startUpload([], { folder: v.id }) }, '⤒ Hier hochladen')),
      may(S.info.can_upload && !isDemo(), () => h('button', { class: 'btn sm', title: 'Neuen Unterordner anlegen', onclick: () => newSubfolder(v.id) }, '+ Unterordner')),
      h('button', { class: 'btn sm', title: 'Diesen Ordner samt Unterordnern per Link freigeben', onclick: () => shareDialog(null, null, v.id) }, '🔗 Freigabe'),
      (!sub) ? may(S.info.owner, () => h('button', { class: 'btn sm', title: 'Dem Hauptordner ein anderes Symbol geben', onclick: () => folderIconDialog(v.id) }, keyIcon(v.id) + ' Symbol ändern')) : null,
      (sub) ? may(S.info.owner, () => h('button', { class: 'btn sm', title: 'Diesem Ordner einen anderen Namen geben', onclick: () => renameFolder(v.id) }, '✎ Umbenennen')) : null,
      (sub) ? may(S.info.owner, () => h('button', { class: 'btn sm', title: 'Diesen Ordner samt Inhalt in einen anderen Ordner legen', onclick: () => moveFolder(v.id) }, '→ Verschieben')) : null,
      (sub && empty) ? may(S.info.can_upload && !isDemo(), () => h('button', { class: 'btn sm danger', title: 'Diesen leeren Ordner löschen', onclick: () => deleteFolder(v.id) }, '🗑 Ordner löschen')) : null,
      folderPrivateBtn(v.id),
      pend ? h('span', { class: 'hint', title: 'In der App gilt alles schon. Die Dateien in deiner Sammlung am PC werden beim nächsten „Alles aktualisieren“ genauso verschoben, umbenannt bzw. in den Ordner „_Papierkorb“ gelegt.' },
        `⏳ ${pend === 1 ? '1 Änderung wartet' : pend + ' Änderungen warten'} auf „Alles aktualisieren“ am PC`) : null),
  ].filter(Boolean));
  // Unterordner stehen als Zeilen über den Stücken (renderRows)
  if (!S.folders) api('folders').then((r) => { S.folders = r; if (S.view === v) { renderHead(); renderRows(); } }).catch(() => {});
}

// --------------------------------------------------------------- Ordnen wie im Datei-Explorer
// Stücke verschieben/löschen, Ordner umbenennen/verschieben/löschen. Hochgeladenes ändert sich sofort wirklich;
// bei Stücken aus der Sammlung am PC gilt es in der App sofort, der PC zieht bei „Alles aktualisieren“ nach.
const srcLabel = (k) => S.info.sources.find((s) => s.key === k)?.label || k;
const folderLabel = (path) => path.split('/').map((x, i) => (i ? x : srcLabel(x))).join(' › ');
const parentOf = (path) => path.slice(0, Math.max(0, path.lastIndexOf('/')));
/** darf verschoben/gelöscht werden: ganze Dateien (keine Stücke aus Heften) – der Besitzer alles, sonst nur eigene Uploads */
const canFs = (it) => !String(it.uid).includes('#') && !it.missing && !it.textonly && (S.info.owner || it.can_delete);
const pcNote = (pc) => (pc ? ' – am PC zieht „Alles aktualisieren“ nach' : '');

async function afterFs() {
  S.picking = false;
  S.picked.clear();
  try { S.folders = await api('folders'); } catch { S.folders = null; }
  await loadInfo();
  S.view.type === 'list' ? showList() : refresh();
}

/** Ordner auswählen (Baum mit Suchfeld); exclude = dieser Ordner samt Unterordnern steht nicht zur Wahl */
async function pickFolder(title, { exclude = null } = {}) {
  if (!S.folders) S.folders = await api('folders');
  return dialog((done) => {
    const byParent = {};
    for (const f of S.folders) (byParent[f.parent] ||= []).push(f);
    const list = h('div', { class: 'folder-pick' });
    const flt = h('input', { type: 'search', placeholder: 'Ordner suchen …', oninput: () => draw() });
    const draw = () => {
      const q = foldText(flt.value.trim());
      const out = [];
      const walk = (parent, depth) => {
        for (const f of byParent[parent] || []) {
          if (exclude && (f.path === exclude || f.path.startsWith(exclude + '/'))) continue;
          const label = depth === 0 ? srcLabel(f.src) || f.name : f.name;
          if (!q || foldText(label).includes(q)) {
            out.push(h('button', { class: 'fp-i', style: `padding-left:${10 + (q ? 0 : depth * 16)}px`, title: folderLabel(f.path), onclick: () => done(f.path) },
              '📁 ' + label, q && depth ? h('small', {}, folderLabel(parentOf(f.path))) : null));
          }
          walk(f.path, depth + 1);
        }
      };
      walk('', 0);
      list.replaceChildren(...(out.length ? out : [h('div', { class: 'hint' }, 'Kein Ordner gefunden')]));
    };
    draw();
    return [h('h3', {}, title), flt, list, h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'))];
  });
}

async function moveItems(uids, to) {
  if (!uids.length || !to) return;
  try {
    const r = await api('fs_move', {}, { uids, to, from: flatFolder() ? S.view.id : '' });
    toast((r.n ? `${r.n === 1 ? '1 Stück' : r.n + ' Stücke'} nach „${folderLabel(to).split(' › ').pop()}“ verschoben` : 'Nichts verschoben')
      + (r.skipped ? ` · ${r.skipped} nicht möglich (Stücke aus Heften oder fremde Dateien)` : '') + pcNote(r.pc), 5000);
    closeDetail();
    await afterFs();
  } catch (e) { toast(e.message, 5000); }
}

async function moveDialog(uids) {
  const to = await pickFolder(uids.length === 1 ? 'Stück verschieben nach …' : `${uids.length} Stücke verschieben nach …`);
  if (to) moveItems(uids, to);
}

async function deleteItems(uids) {
  const ups = uids.filter((u) => String(u).startsWith('up/')).length, pc = uids.length - ups;
  const ok = await dialog((done) => [h('h3', {}, uids.length === 1 ? 'Dieses Stück löschen?' : `${uids.length} Stücke löschen?`),
    ups ? h('p', {}, `${ups === 1 ? 'Eine hochgeladene Datei kommt' : ups + ' hochgeladene Dateien kommen'} in den Papierkorb (links unter „Weiteres“). Dort ${ups === 1 ? 'lässt sie' : 'lassen sie'} sich ${trashDays()} Tage lang zurückholen, danach ${ups === 1 ? 'wird sie' : 'werden sie'} endgültig gelöscht.`) : null,
    pc ? h('p', {}, `${pc === 1 ? 'Ein Stück stammt' : pc + ' Stücke stammen'} aus deiner Sammlung am PC: In der App ${pc === 1 ? 'ist es' : 'sind sie'} sofort weg und ${pc === 1 ? 'liegt' : 'liegen'} im Papierkorb (links unter „Weiteres“). Am PC ${pc === 1 ? 'kommt die Datei' : 'kommen die Dateien'} beim nächsten „Alles aktualisieren“ in den Ordner „_Papierkorb“ – endgültig gelöscht wird dort nichts.`) : null,
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
      h('button', { class: 'btn primary danger', onclick: () => done(true) }, 'Löschen'))].filter(Boolean));
  if (!ok) return;
  try {
    const r = await api('fs_delete', {}, { uids, from: flatFolder() ? S.view.id : '' });
    toast(`${r.n} in den Papierkorb gelegt` + (r.skipped ? ` · ${r.skipped} nicht möglich` : '') + pcNote(r.pc), 5000);
    closeDetail();
    await afterFs();
  } catch (e) { toast(e.message, 5000); }
}

// --------------------------------------------------------------- Papierkorb
const trashDays = () => S.info.trash_days || 30;

/** Ansicht „Papierkorb“: Gelöschtes zurückholen; Hochgeladenes lässt sich hier auch gleich endgültig löschen */
async function showTrash() {
  $('viewTitle').textContent = 'Papierkorb';
  $('filters').replaceChildren();
  $('viewActions').replaceChildren();
  let list;
  try { list = await api('trash'); } catch (e) { return showError(e); }
  $('count').textContent = list.length === 1 ? '1 Stück' : `${list.length} Stücke`;
  if (!list.length) return $('results').replaceChildren(h('div', { class: 'empty' }, 'Der Papierkorb ist leer.'));
  const day = (x) => new Date(x.replace(' ', 'T') + 'Z').toLocaleDateString('de-AT');
  const done = async (text) => { toast(text, 4000); await afterFs(); };
  const hasPc = list.some((t) => t.pc), hasUp = list.some((t) => !t.pc);
  $('results').replaceChildren(
    h('p', { class: 'hint', style: 'margin:0 0 8px' }, [
      hasUp ? `Hochgeladene Stücke bleiben ${trashDays()} Tage hier und werden danach endgültig gelöscht.` : null,
      hasPc ? 'Stücke aus deiner Sammlung am PC lassen sich zurückholen, bis am PC das nächste Mal „Alles aktualisieren“ läuft – danach liegen sie dort im Ordner „_Papierkorb“.' : null,
    ].filter(Boolean).join(' ')),
    ...list.map((t) => h('div', { class: 'row', style: 'cursor:default' },
      h('div', { class: 'thumb' }, t.kind === 'video' ? '▶' : t.kind === 'audio' ? '🎧' : '♫'),
      h('div', { class: 'r-main' },
        h('div', { class: 'r-title' }, t.title),
        h('div', { class: 'r-sub' },
          t.folder ? h('span', { class: 'badge' }, folderLabel(t.folder)) : null,
          h('span', {}, `gelöscht am ${day(t.at)}` + (t.by && t.by !== S.info.ukey ? ` von ${t.by}` : '')),
          h('span', {}, t.pc ? 'wartet auf „Alles aktualisieren“ am PC' : t.days_left === 1 ? 'wird morgen endgültig gelöscht' : `noch ${t.days_left} Tage`))),
      h('button', { class: 'btn sm', title: 'Wieder an den alten Platz legen – auch in den Mappen ist es dann wieder da',
        onclick: async () => {
          try { await api('trash_restore', {}, { ids: [t.id] }); await done(`„${t.title}“ ist wieder da`); } catch (e) { toast(e.message, 5000); }
        } }, '↩ Zurückholen'),
      t.pc ? null : h('button', { class: 'btn sm danger', title: 'Gleich endgültig löschen – lässt sich nicht rückgängig machen',
        onclick: async () => {
          const ok = await dialog((fin) => [h('h3', {}, `„${t.title}“ endgültig löschen?`),
            h('p', {}, 'Die Datei wird vom Server gelöscht und aus allen Mappen entfernt. Das lässt sich nicht rückgängig machen.'),
            h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => fin(false) }, 'Abbrechen'),
              h('button', { class: 'btn primary danger', onclick: () => fin(true) }, 'Endgültig löschen'))]);
          if (!ok) return;
          try { await api('trash_delete', {}, { ids: [t.id] }); await done('Endgültig gelöscht'); } catch (e) { toast(e.message, 5000); }
        } }, 'Endgültig löschen'))));
}

async function dirOp(path, to) {
  try {
    const r = await api('fs_dir', {}, { path, to });
    toast('Ordner geändert' + pcNote(r.pc), 4000);
    const v = S.view;
    if (v.type === 'folder' && v.id && (v.id === path || v.id.startsWith(path + '/'))) {
      // offene Ansicht geht mit dem Ordner mit
      try { S.folders = await api('folders'); } catch { S.folders = null; }
      await loadInfo();
      setView({ type: 'folder', id: r.path + v.id.slice(path.length) });
    } else await afterFs();
  } catch (e) { toast(e.message, 5000); }
}

async function renameFolder(path) {
  const cur = path.split('/').pop();
  const name = await dialog((done) => {
    const inp = h('input', { type: 'text', value: cur, onkeydown: (e) => e.key === 'Enter' && done(inp.value) });
    setTimeout(() => { inp.focus(); inp.select(); }, 50);
    return [h('h3', {}, `Ordner „${cur}“ umbenennen`), inp,
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done(inp.value) }, 'Umbenennen'))];
  });
  const clean = (name || '').replace(/[\/\\]+/g, ' ').trim();
  if (!clean || clean === cur) return;
  await dirOp(path, parentOf(path) + '/' + clean);
}

async function moveFolder(path, to = null) {
  const name = path.split('/').pop();
  to ??= await pickFolder(`Ordner „${name}“ verschieben nach …`, { exclude: path });
  if (!to || to === parentOf(path)) return;
  await dirOp(path, to + '/' + name);
}

async function deleteFolder(path) {
  try {
    await api('vfolder_delete', {}, { path });
    toast('Ordner gelöscht');
    try { S.folders = await api('folders'); } catch { S.folders = null; }
    await loadInfo();
    const up = parentOf(path);
    setView(up ? { type: 'folder', id: up } : { type: 'folders' });
  } catch (e) { toast(e.message, 5000); }
}

// Ziehen mit der Maus: Stücke (auch mehrere ausgewählte) und Ordner auf einen Ordner ziehen
function dragSource(el, what) {
  el.setAttribute('draggable', 'true');
  el.addEventListener('dragstart', (e) => {
    S.drag = what();
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', '');
    el.classList.add('dragging');
  });
  el.addEventListener('dragend', () => {
    S.drag = null;
    el.classList.remove('dragging');
    document.querySelectorAll('.drop').forEach((x) => x.classList.remove('drop'));
  });
}
function dropTarget(el, path) {
  const ok = () => {
    const d = S.drag;
    if (!d) return false;
    if (d.dir) return path !== d.dir && !path.startsWith(d.dir + '/') && parentOf(d.dir) !== path;
    return !(flatFolder() && S.view.id === path);
  };
  el.addEventListener('dragover', (e) => { if (!ok()) return; e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('drop'); });
  el.addEventListener('dragleave', (e) => { if (!el.contains(e.relatedTarget)) el.classList.remove('drop'); });
  el.addEventListener('drop', (e) => {
    if (!ok()) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('drop');
    const d = S.drag;
    S.drag = null;
    if (!d.dir) return moveItems(d.uids, path);
    // ganzer Ordner: lieber nachfragen (ein Ordner ist schnell versehentlich gezogen)
    dialog((done) => [h('h3', {}, `Ordner „${d.dir.split('/').pop()}“ verschieben?`),
      h('p', {}, `Der Ordner kommt samt Inhalt nach „${folderLabel(path)}“.`),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done(true) }, 'Verschieben'))]).then((ok) => ok && moveFolder(d.dir, path));
  });
}

async function newSubfolder(parent) {
  const pick = !parent && S.info.owner ? iconPicker('📁') : null;
  const name = await dialog((done) => {
    const inp = h('input', { type: 'text', placeholder: 'z. B. Weihnachtslieder', onkeydown: (e) => e.key === 'Enter' && done(inp.value) });
    setTimeout(() => inp.focus(), 50);
    const where = parent ? 'in ' + parent.split('/').map((x, i) => i ? x : (S.info.sources.find((s) => s.key === x)?.label || x)).join(' › ')
      : 'Oberste Ebene – der Hauptordner wird zugleich ein neuer Suchbegriff/Filter (wie Griffschrift, Noten …) und erscheint links und bei der Suche.';
    return [h('h3', {}, parent ? 'Neuer Unterordner' : 'Neuer Hauptordner'), h('p', { class: 'hint' }, where), inp,
      ...(pick ? [h('p', { class: 'hint', style: 'margin:10px 0 4px' }, 'Symbol:'), pick] : []),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done(inp.value) }, 'Anlegen'))];
  });
  if (!name?.trim()) return;
  try {
    const r = await api('vfolder_create', {}, { path: (parent ? parent + '/' : '') + name.trim() });
    if (pick && pick.value !== '📁') await api('folder_icon', {}, { path: r.path, icon: pick.value });
    S.folders = null;
    if (!parent) await loadInfo();   // neue Kategorie
    S.folders = await api('folders');
    setView({ type: 'folder', id: r.path });
  } catch (e) { toast(e.message); }
}

function renderFilters() {
  const I = S.info;
  const box = $('filters');
  if (['shares', 'tree', 'offline', 'folders', 'trash'].includes(S.view.type)) return box.replaceChildren();
  const chip = (set, key, label, n) => h('button', {
    class: 'chip' + (set.has(key) ? ' on' : ''),
    onclick: () => { set.has(key) ? set.delete(key) : set.add(key); S.view.type === 'list' ? renderList() : refresh(); },
  }, label, n ? h('small', {}, n) : null);
  const out = [];
  // Hauptordner als Filter (nicht innerhalb eines Ordners – dort ist man schon in einem)
  if (!['src', 'list', 'folder'].includes(S.view.type)) {
    if (!S.folders) api('folders').then((r) => { S.folders ??= r; renderFilters(); }).catch(() => {});
    for (const f of (S.folders || []).filter((x) => !x.parent && (x.n > 0 || S.f.src.has(x.path)))) {
      const c = chip(S.f.src, f.path, keyIcon(f.path) + ' ' + srcLabel(f.src));
      c.title = `Nur im Ordner „${srcLabel(f.src)}“ suchen (${f.n === 1 ? '1 Eintrag' : f.n + ' Einträge'})`;
      out.push(c);
    }    out.push(h('span', { class: 'fsep' }));
  }
  // nur Tanzarten anbieten, die es in der aktuellen Auswahl gibt (gewählte bleiben stehen)
  const have = S.view.type === 'list'
    ? new Set((S.listData?.items || []).map((x) => x.dance).filter(Boolean))
    : S.facetDances ? new Set(Object.keys(S.facetDances)) : null;
  const dances = Object.entries(I.dances).filter(([d]) => !have || have.has(d) || S.f.dance.has(d));
  for (const [d] of dances.slice(0, S.showAllDances ? 99 : 6)) out.push(chip(S.f.dance, d, d));
  if (dances.length > 6) out.push(h('button', { class: 'chip', onclick: () => { S.showAllDances = !S.showAllDances; renderFilters(); } }, S.showAllDances ? '‹ weniger' : '… mehr'));
  if (S.view.type !== 'list') {
    out.push(h('span', { class: 'fsep' }));
    const sel = h('select', { class: 'sortsel', onchange: (e) => { S.sort = e.target.value; refresh(); } },
      ...[['rank', 'Beste Treffer zuerst'], ['title', 'Titel A–Z'], ['rating', 'Beste Bewertung zuerst'], ['folder', 'Ordner'], ['dance', 'Tanzart'], ['new', 'Neueste zuerst']]
        .map(([v, l]) => h('option', { value: v, selected: (S.sort || 'rank') === v }, l)));
    out.push(sel);
    // Bewertung: nur Stücke mit mindestens so vielen Sternen (unbewertete fallen weg)
    out.push(h('select', { class: 'sortsel', title: 'Nur Stücke mit mindestens so vielen Sternen zeigen (unbewertete nicht)', onchange: (e) => { S.minr = e.target.value; localStorage.setItem('nm.minr', S.minr); refresh(); } },
      ...[['', 'Bewertung: alle'], ['2', 'ab ★★'], ['3', 'ab ★★★'], ['4', 'ab ★★★★'], ['5', 'nur ★★★★★'], ['rated', 'nur bewertete']]
        .map(([v, l]) => h('option', { value: v, selected: (S.minr || '') === v }, l))));
  }
  const any = S.f.src.size + S.f.dance.size + S.f.tag.size + S.f.author.size + S.f.psource.size + S.f.rights.size;
  if (any) out.push(h('button', { class: 'chip', onclick: () => { clearFilters(); S.view.type === 'list' ? renderList() : refresh(); } }, '✕ Filter löschen'));
  box.replaceChildren(...out);
}

function currentItems() {
  return S.view.type === 'list' ? filteredListItems().filter((i) => !i.missing) : S.items;
}

function snippetNode(s) {
  const out = [];
  s.split(/(«[^»]*»)/).forEach((p) => out.push(p.startsWith('«') ? h('mark', {}, p.slice(1, -1)) : p));
  return h('div', { class: 'r-snip' }, ...out);
}

function thumbNode(it) {
  const t = h('div', { class: 'thumb' });
  if (it.textonly) { t.textContent = '📝'; return t; }
  if (it.thumb) t.append(h('img', { src: it.thumb, loading: 'lazy', alt: '' }));
  else t.textContent = (it.ext || '').replace('.', '').toUpperCase() || '?';
  return t;
}

function rowNode(it, i, list) {
  const inList = !!list;
  const picked = S.picked.has(it.uid);
  const row = h('div', {
    class: 'row' + (S.sel === it.uid ? ' sel' : ''),
    'data-uid': it.uid, 'data-item': it.item || '',
    onclick: (e) => {
      if (S.picking) {
        if (it.missing || it.textonly) return;
        picked ? S.picked.delete(it.uid) : S.picked.add(it.uid);
        if (inList) renderList(); else { renderHead(); renderRows(); }
        return;
      }
      if (it.textonly) return textItemDialog(it);
      openDetail(it);
    },
    ondblclick: () => !it.missing && openViewer(list || S.items, i),
  });
  // in einen Ordner ziehen (links im Baum, Ordnerzeile oder Pfad oben); ausgewählte gehen gemeinsam mit
  if (!inList && canFs(it) && S.view.type !== 'offline') {
    dragSource(row, () => ({ uids: S.picking && S.picked.has(it.uid) ? S.items.filter((i) => S.picked.has(i.uid) && canFs(i)).map((i) => i.uid) : [it.uid] }));
  }
  if (inList) {
    // Reihenfolge (Spielfolge): Nummer, ziehen ⋮⋮ oder im Modus „Reihenfolge“ mit ▲ ▼
    const pos = S.listData ? S.listData.items.indexOf(it) : -1;
    if (S.ordering && pos >= 0) {
      const move = async (e, to) => {
        e.stopPropagation();
        const arr = S.listData.items;
        to = Math.max(0, Math.min(arr.length - 1, to));
        if (to === pos) return;
        arr.splice(to, 0, arr.splice(pos, 1)[0]);
        renderList();
        await api('list_reorder', {}, { id: S.listData.list.id, items: arr.map((x) => x.item) });
      };
      row.append(h('span', { class: 'ord' },
        h('button', { class: 'btn sm', title: 'An den Anfang', disabled: pos === 0, onclick: (e) => move(e, 0) }, '⤒'),
        h('button', { class: 'btn sm', title: 'Eins nach oben', disabled: pos === 0, onclick: (e) => move(e, pos - 1) }, '▲'),
        h('button', { class: 'btn sm', title: 'Eins nach unten', disabled: pos === S.listData.items.length - 1, onclick: (e) => move(e, pos + 1) }, '▼')));
    } else {
      row.append(h('span', { class: 'drag', title: 'Ziehen zum Sortieren', onpointerdown: (e) => startDrag(e, row) }, '⋮⋮'));
    }
    if (pos >= 0 && S.ordering) {
      // Position direkt eingeben: Stück wird dort eingereiht, alles neu nummeriert
      row.append(h('input', { class: 'posin', type: 'number', min: 1, max: S.listData.items.length, value: pos + 1, title: 'Neue Position eingeben (Enter)',
        onclick: (e) => e.stopPropagation(),
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
        onchange: async (e) => {
          const arr = S.listData.items;
          const to = Math.max(1, Math.min(arr.length, parseInt(e.target.value, 10) || pos + 1)) - 1;
          if (to === pos) { e.target.value = pos + 1; return; }
          arr.splice(to, 0, arr.splice(pos, 1)[0]);
          renderList();
          await api('list_reorder', {}, { id: S.listData.list.id, items: arr.map((x) => x.item) });
          toast(`Auf Platz ${to + 1} verschoben`, 1200);
        } }));
    } else if (pos >= 0) row.append(h('span', { class: 'posnr' }, pos + 1 + '.'));
  }
  if (S.picking) row.append(h('button', { class: 'chk' + (picked ? ' on' : '') }, picked ? '✓' : ''));
  const sub = [
    h('span', { class: 'badge k-' + (it.cat || it.src) }, it.label || ''),
    it.instrument && !CAT_INST_IMPLIED[it.cat]?.includes(it.instrument) ? h('span', { class: 'badge inst' }, it.instrument) : null,
    it.upload ? h('span', { class: 'badge up', title: 'Im Browser hochgeladen' }, '⬆') : null,
    it.private ? h('span', { class: 'badge', title: 'Privat – andere Benutzer sehen das nicht' }, '🔒') : null,
    it.rights === 'frei' ? h('span', { class: 'badge free', title: 'Frei von Rechten Dritter' }, '✓ frei') : null,
    it.dance ? h('span', { class: 'badge' }, it.dance) : null,
    it.rating ? h('span', { class: 'rating-mini', title: `Deine Bewertung: ${it.rating} von 5` }, '★'.repeat(it.rating)) : null,
    it.variants ? h('span', { class: 'badge', title: it.variants.map((v) => v.variant || 'ganzes Stück').join(', ') }, `${it.variants.length} Varianten`)
      : it.variant ? h('span', { class: 'badge' }, it.variant) : null,
    it.pages > 1 ? h('span', {}, it.pages + ' S.') : null,
    it.versions ? h('span', { title: 'Weitere Fassungen dieses Stücks (Griffschrift, Text, Noten …)' }, `+${it.versions} Fassung${it.versions > 1 ? 'en' : ''}`) : null,
    // Ordnerpfad nur zur Info (am Handy/Tablet ausgeblendet); in den Ordner springen geht im Eigenschaften-Fenster
    !it.folder ? null : h('span', { class: 'path' }, '📁 ' + it.folder),
    it.linked?.length ? h('span', { class: 'linkedinfo', title: 'Gelöschte Kopien lagen in: ' + it.linked.join(', ') }, '↪ auch: ' + it.linked.map((x) => x.split('/').pop()).join(', ')) : null,
    it.also?.length ? h('span', { title: 'Auch in: ' + it.also.join(', ') }, `· auch in ${it.also.length} weiteren Ordner${it.also.length > 1 ? 'n' : ''}`) : null,
    it.missing ? h('span', { class: 'badge' }, 'Datei fehlt') : null,
    it.textonly ? h('span', { class: 'badge textonly' }, '📝 ohne Noten') : null,
    it.hitpage ? h('button', { class: 'heftref pathlink', title: 'Im Heft auf dieser Seite öffnen', onclick: (e) => { e.stopPropagation(); openViewer([it], 0); } }, `🔎 gefunden auf S. ${it.hitpage} – öffnen`) : null,
    // Stück in einem Heft: direkt auf seiner Seite öffnen (ohne Umweg über das Eigenschaften-Fenster)
    it.heft ? h('button', { class: 'heftref pathlink', title: 'Direkt im Heft auf dieser Seite öffnen', onclick: (e) => { e.stopPropagation(); openViewer([it], 0); } },
      `📖 ${it.heft}, S. ${it.from}${it.to > it.from ? '–' + it.to : ''} ▶`) : null,
    !it.heft && it.nparts ? h('span', { class: 'heftref', title: 'Ganzes Heft mit mehreren Stücken' }, `📖 Heft · ${it.nparts} Stücke`) : null,
  ];
  row.append(
    thumbNode(it),
    h('div', { class: 'r-main' },
      h('div', { class: 'r-title' }, it.title),
      h('div', { class: 'r-sub' }, ...sub),
      it.note ? h('div', { class: 'r-snip' }, '✎ ' + it.note) : null,
      it.snippet ? snippetNode(it.snippet) : null),
    !it.missing ? h('button', {
      class: 'star-btn fav' + (it.star ? ' on' : ''), title: it.star ? 'Favorit – entfernen' : 'Zu den Favoriten',
      onclick: async (e) => {
        e.stopPropagation();
        it.star = !it.star;
        if (inList) await api('item_update', {}, { item: it.item, star: it.star });
        else await api('star', {}, { uid: it.uid, on: it.star });
        e.target.classList.toggle('on', it.star);
        e.target.textContent = it.star ? '♥' : '♡';
        if (!inList) loadInfo();
      },
    }, it.star ? '♥' : '♡') : null,
  );
  return row;
}

function renderRows() {
  const res = $('results');
  const items = S.items;
  // Ordneransicht: zuerst die Unterordner (antippen = eine Ebene tiefer), darunter die Stücke dieses Ordners
  const dirs = subFolders().map((f) => {
    const el = h('div', { class: 'row folder-row', title: 'Ordner öffnen', onclick: () => setView({ type: 'folder', id: f.path }) },
      h('div', { class: 'thumb' }, folderIcon(f)),
      h('div', { class: 'r-main' },
        h('div', { class: 'r-title' }, f.parent ? f.name : srcLabel(f.src) || f.name, f.private === 1 ? ' 🔒' : '')),
      h('span', { class: 'fn' }, f.n === 1 ? '1 Eintrag' : `${f.n} Einträge`),
      h('span', { class: 'go' }, '›'));
    dropTarget(el, f.path);
    if (S.info.owner && f.parent) dragSource(el, () => ({ dir: f.path }));
    return el;
  });
  if (!items.length && dirs.length) return res.replaceChildren(...dirs);
  if (!items.length) {
    const active = [...S.f.src].map((k) => S.info.sources.find((s) => s.key === k)?.label || k).concat([...S.f.dance], [...S.f.tag]);
    return res.replaceChildren(h('div', { class: 'empty' },
      S.q ? `Nichts gefunden für „${S.q}“` : 'Keine Einträge',
      active.length ? h('div', { style: 'margin-top:10px' }, `mit Filter: ${active.join(', ')} `,
        h('button', { class: 'btn sm', onclick: () => { clearFilters(); refresh(); } }, '✕ Filter löschen')) : null));
  }
  const rows = items.map((it, i) => rowNode(it, i, null));
  if (S.total > items.length) rows.push(h('button', { class: 'btn more', onclick: () => { S.limit += 400; refresh(true); } }, `Weitere ${S.total - items.length} laden`));
  if (S.offlineResult) rows.unshift(h('div', { class: 'off-note' }, '📴 Kein Internet – du siehst nur, was offline gespeichert ist.'));
  res.replaceChildren(...dirs, ...rows);
}

// --------------------------------------------------------------- Listen
async function showList() {
  try {
    S.listData = await api('list_items', { id: S.view.id });
  } catch (e) {
    return showError(e);
  }
  renderList();
}

function filteredListItems() {
  if (!S.listData) return [];
  const q = S.q.toLowerCase();
  return S.listData.items.filter((it) =>
    (!q || (it.title + ' ' + (it.folder || '') + ' ' + (it.note || '')).toLowerCase().includes(q))
    && (!S.f.dance.size || S.f.dance.has(it.dance))
    && (!S.f.tag.size || (it.tags || []).some((t) => S.f.tag.has(t))));
}

function renderList() {
  renderHead();
  renderFilters();
  const items = filteredListItems();
  const res = $('results');
  if (!items.length) {
    return res.replaceChildren(h('div', { class: 'empty' }, S.listData.items.length
      ? 'Keine Treffer in dieser Mappe.' : 'Diese Mappe ist leer. Füge Stücke über die Suche hinzu (Stück anklicken → „Zur Mappe“, oder „Auswählen“) – oder lade Noten direkt hierher hoch (⬆ Hochladen).'));
  }
  const playable = items.filter((i) => !i.missing);
  res.replaceChildren(...items.map((it) => rowNode(it, playable.indexOf(it), playable)));
}

function startDrag(e, row) {
  if (S.q || S.f.dance.size || S.f.tag.size) { toast('Zum Sortieren erst Suche/Filter leeren'); return; }
  e.preventDefault();
  e.stopPropagation();
  const box = $('results');
  row.classList.add('dragging');
  const move = (ev) => {
    const y = ev.clientY;
    const r = box.getBoundingClientRect();
    if (y < r.top + 40) box.scrollTop -= 12;
    if (y > r.bottom - 40) box.scrollTop += 12;
    const rows = [...box.querySelectorAll('.row')].filter((x) => x !== row);
    const after = rows.find((x) => { const b = x.getBoundingClientRect(); return y < b.top + b.height / 2; });
    after ? box.insertBefore(row, after) : box.append(row);
  };
  const up = async () => {
    removeEventListener('pointermove', move);
    removeEventListener('pointerup', up);
    row.classList.remove('dragging');
    const order = [...box.querySelectorAll('.row')].map((x) => +x.dataset.item);
    const byItem = Object.fromEntries(S.listData.items.map((i) => [i.item, i]));
    S.listData.items = order.map((id) => byItem[id]);
    await api('list_reorder', {}, { id: S.listData.list.id, items: order });
  };
  addEventListener('pointermove', move);
  addEventListener('pointerup', up);
}

function dialog(build, cls = '') {
  return new Promise((resolve) => {
    const d = $('dialog');
    const box = d.querySelector('.dlg');
    box.className = 'dlg ' + cls;
    const done = (v) => { d.hidden = true; d.onclick = null; resolve(v); };
    box.replaceChildren(...build(done));
    d.hidden = false;
    d.onclick = (e) => { if (e.target === d) done(null); };
    const f = box.querySelector('input,select,textarea');
    if (f) setTimeout(() => f.focus(), 30);
  });
}

async function newListDialog(uids = null) {
  const groups = groupsOf(S.info.lists);
  const cur = S.view.type === 'list' ? S.info.lists.find((l) => String(l.id) === String(S.view.id)) : null;
  let grp = '';
  const name = await dialog((done) => {
    const inp = h('input', { type: 'text', placeholder: 'z. B. Tanzlmusik 05.12.2026', onkeydown: (e) => e.key === 'Enter' && done(inp.value.trim()) });
    // Sammelmappe: vorhandene (vorbelegt mit der gerade offenen) oder gleich eine neue anlegen
    const neu = h('input', { type: 'text', hidden: true, placeholder: 'Name der Sammelmappe, z. B. Auftritte 2026',
      style: 'margin-top:6px', oninput: () => { grp = neu.value.trim(); }, onkeydown: (e) => e.key === 'Enter' && done(inp.value.trim()) });
    const sel = h('select', { onchange: () => {
      neu.hidden = sel.value !== '\u0000neu';
      if (neu.hidden) grp = sel.value; else { grp = neu.value.trim(); neu.focus(); }
    } },
      h('option', { value: '' }, '– keine –'),
      ...groups.map((g) => h('option', { value: g, selected: g === cur?.grp }, '📁 ' + g)),
      h('option', { value: '\u0000neu' }, '+ Neue Sammelmappe …'));
    grp = sel.value;
    return [h('h3', {}, 'Neue Mappe'), inp,
      h('label', { class: 'hint', style: 'display:block;margin-top:10px' }, 'In Sammelmappe legen: ', sel), neu,
      h('p', { class: 'hint', style: 'margin-top:4px' }, 'Eine Sammelmappe fasst mehrere Mappen zusammen und lässt sich links zuklappen.'),
      h('div', { class: 'btns' },
        h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done(inp.value.trim()) }, 'Anlegen'))];
  });
  if (!name) return null;
  if (grp) { grpOpen.add(grp); saveGrpOpen(); }
  const r = await api('list_create', {}, { name, grp, uids: Array.isArray(uids) ? uids : [] });
  S.info.lists = r.lists;
  renderNav();
  toast(`Mappe „${name}“ angelegt`);
  return r.id;
}

async function addToListDialog(uids) {
  // liegen die Einträge schon in einer Mappe? (✓ bei allen, sonst Anzahl)
  const has = uids.length <= 200 ? (await api('list_has', {}, { uids }).catch(() => null))?.has || {} : {};
  const lists = S.info.lists;
  // zuletzt benutzte Mappe: ihre Sammelmappe aufgeklappt, Knopf markiert und sichtbar
  const lastId = localStorage.getItem('nm.lastList');
  const last = lists.find((l) => String(l.id) === lastId);
  let lastBtn = null;
  const id = await dialog((done) => {
    const btn = (l) => {
      const n = has[l.id] || 0, all = n >= uids.length;
      const b = h('button', { class: 'btn' + (n && all ? ' on' : '') + (l === last ? ' last' : ''), onclick: () => done(l.id) }, '☰ ' + l.name,
        n ? h('small', { class: 'in-list' }, all ? '✓ schon drin' : `${n} schon drin`) : l === last ? h('small', { class: 'in-list' }, 'zuletzt') : null,
        h('small', { style: 'margin-left:auto;opacity:.6' }, l.n));
      if (l === last) lastBtn = b;
      return b;
    };
    setTimeout(() => { lastBtn?.scrollIntoView({ block: 'center' }); lastBtn?.focus(); }, 40);
    return [
      h('h3', {}, uids.length === 1 ? 'In eine Mappe legen' : `${uids.length} Einträge in eine Mappe legen`),
      h('div', { class: 'pick' },
        ...lists.filter((l) => !l.grp).map(btn),
        // Sammelmappen zugeklappt – außer ein Eintrag liegt schon darin oder die zuletzt benutzte Mappe
        ...groupsOf(lists).map((g) => {
          const inG = lists.filter((l) => l.grp === g);
          return h('details', { class: 'pick-grp', open: inG.some((l) => has[l.id] || l === last) },
            h('summary', {}, '📁 ' + g, h('small', { style: 'margin-left:auto;opacity:.6' }, inG.length)),
            h('div', { class: 'pick' }, ...inG.map(btn)));
        }),
        h('button', { class: 'btn primary', onclick: () => done('new') }, '+ Neue Mappe …')),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen')),
    ];
  });
  if (!id) return;
  if (id === 'new') {
    const nid = await newListDialog(uids);
    if (nid) localStorage.setItem('nm.lastList', String(nid));
    if (nid) { S.picking = false; S.picked.clear(); if (S.view.type === 'list') renderList(); else { renderHead(); renderRows(); } }
    return !!nid;
  }
  localStorage.setItem('nm.lastList', String(id));
  const r = await api('list_add', {}, { id, uids });
  S.info.lists = r.lists;
  renderNav();
  S.picking = false;
  S.picked.clear();
  if (S.view.type !== 'list') { renderHead(); renderRows(); }
  else if (String(S.view.id) !== String(id)) renderList();   // fremde Mappe: Auswahl-Häkchen wieder weg
  toast(r.added ? `${r.added} hinzugefügt` : 'War schon in der Mappe');
  return true;
}

/** Notizzettel schreiben (z. B. Schlagmuster, Kapo). Ergebnis: neuer Text ('' = gelöscht) oder null (abgebrochen) */
async function noteDialog(it, text = '') {
  const r = await dialog((done) => {
    const ta = h('textarea', { rows: 5, class: 'note-ta', placeholder: 'z. B.\nKapo 2\n↓  ↓↑  ↑↓↑\nIntro 2× G – C' }, text);
    // Zeichen an der Schreibstelle einfügen (Schlagmuster)
    const ins = (c) => {
      const a = ta.selectionStart ?? ta.value.length, b = ta.selectionEnd ?? a;
      ta.value = ta.value.slice(0, a) + c + ta.value.slice(b);
      ta.selectionStart = ta.selectionEnd = a + c.length;
      ta.focus();
    };
    return [
      h('h3', {}, '📝 Notiz zum Stück'),
      h('div', { class: 'hint', style: 'margin-bottom:6px' }, it.title),
      ta,
      h('div', { class: 'note-keys' }, ...[['↓', 'Abschlag'], ['↑', 'Aufschlag'], ['x', 'gedämpft'], ['·', 'Pause'], ['|', 'Taktstrich']]
        .map(([c, t]) => h('button', { class: 'btn sm', title: t, onclick: () => ins(c) }, c)),
        h('button', { class: 'btn sm', title: 'Leerzeichen', onclick: () => ins(' ') }, '␣')),
      h('p', { class: 'hint' }, 'Nur für dich sichtbar. Der Zettel liegt in der Anzeige über den Noten – die Datei bleibt unverändert.'),
      h('div', { class: 'btns' },
        text ? h('button', { class: 'btn danger', style: 'margin-right:auto', onclick: () => done('') }, '🗑 Löschen') : null,
        h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done(ta.value.trim()) }, 'Speichern')),
    ];
  });
  if (r === null) return null;
  if (r === (text || '')) return r;
  await api('note_set', {}, { uid: it.uid, h: it.key || it.sha1, text: r });
  toast(r ? '📝 Notiz gespeichert' : 'Notiz gelöscht');
  return r;
}

// Details nach „Zur Mappe“ schließen
const addFromDetail = async (uids) => { if (await addToListDialog(uids)) closeDetail(); };

/**
 * Urheberangabe – nach AGPL-3.0 §7(b) (siehe NOTICE.md) bei Weitergabe und Weiterentwicklung zu erhalten.
 * Wer eine veränderte Fassung betreibt, ergänzt unten den Link zum eigenen Quellcode.
 */
const ORIGIN_URL = 'https://github.com/Seitzruh/Notenmappe';
const KISIMPEL_URL = 'https://kisimpel.de/';   // Urheberangabe nach NOTICE.md (AGPL 7(b)) – erhalten
const SOURCE_URL = ORIGIN_URL;   // veränderte Fassung: hier den eigenen Quellcode eintragen
// Ideen und Fehler an das Ursprungsprojekt (Google-Formular, ohne Konto) – veränderte Fassung: eigenes Formular eintragen
const FEEDBACK_URL = 'https://docs.google.com/forms/d/e/1FAIpQLSdO3_UJC3hp2OEoyZqXlJ3u_i2mNfj5Z_JsMF9chBybWgAHaA/viewform';
/** Demo-Betrieb: Begrüßung mit Vorschlägen zum Ausprobieren (eigene Vorschläge: 'tipps' unter 'demo' in config.php) */
function demoHello() {
  const tips = S.info.demo_tips?.length ? S.info.demo_tips : [
    'Such nach einem Lied – oben im Suchfeld, „nur Titel“ oder „überall“.',
    'Öffne ein Stück und blättere im Vollbild; mit ♡ kommt es zu den Favoriten.',
    'Lege links unter „Meine Mappen“ mit + eine Mappe an und sammle Stücke darin.',
    'Gib ein Stück oder eine Mappe mit 🔗 frei und öffne den Link.',
  ];
  return dialog((done) => [
    h('h3', {}, 'Willkommen in der Demo der Notenmappe'),
    h('p', {}, 'Hier kannst du alles gefahrlos ausprobieren. Jede Nacht wird die Demo zurückgesetzt.'),
    h('ul', { class: 'demo-tips' }, ...tips.map((t) => h('li', {}, t))),
    h('h4', {}, 'Was in der Demo nicht geht – in der eigenen Notenmappe aber schon'),
    h('ul', { class: 'demo-tips' }, ...DEMO_OFF.map((t) => h('li', {}, t))),
    h('p', { class: 'hint' }, 'Solche Knöpfe sind in der Demo grau.'),
    h('div', { class: 'btns' },
      h('button', { class: 'btn', onclick: () => { done(null); helpDialog(); } }, '❓ Wie ist die Notenmappe aufgebaut?'),
      h('button', { class: 'btn primary', onclick: () => done(null) }, 'Los geht’s')),
  ]);
}

/** Was nur in der Demo abgeschaltet ist (siehe DEMO_ACTIONS in api.php) */
const DEMO_OFF = [
  'Ordner anlegen und umbenennen, Stücke verschieben, umbenennen und löschen',
  'Angaben zu einem Stück korrigieren: Titel, Komponist, Quelle, Rechte',
  'Inhaltsverzeichnis eines Hefts bearbeiten und Stimmen für verschiedene Instrumente zusammenfassen',
  'Stücke oder ganze Ordner „privat“ stellen, sodass nur du sie siehst',
  'Weitere Benutzer mit eigenem Passwort anlegen und ihnen Rechte geben',
  'Feste Empfänger-Gruppen für Freigaben anlegen (z. B. „Musikkapelle“ mit allen Namen)',
  'Gelöschtes aus dem Papierkorb zurückholen',
  'Am PC die ganze eigene Sammlung einlesen lassen – auch eingescannte Noten werden dabei durchsuchbar',
];

/** Hilfe: wie die Notenmappe aufgebaut ist (Ordner, Mappen, Hefte …) */
function helpDialog() {
  const item = (t, txt) => h('li', {}, h('b', {}, t), ' – ', txt);
  return dialog((done) => [
    h('h3', {}, 'So ist die Notenmappe aufgebaut'),
    h('ul', { class: 'demo-tips' },
      item('📁 Ordner', 'Hier liegen die Stücke wirklich, wie in Ordnern am PC. Jedes Stück liegt in genau einem Ordner. '
        + 'Die oberste Ebene (z. B. Noten, Griffschrift, Liedtext) dient zugleich als Filter bei der Suche.'),
      item('📚 Mappen', 'Nur eine Zusammenstellung, wie eine Spielliste für die Probe oder einen Auftritt. Ein Stück kann in beliebig '
        + 'vielen Mappen sein, ohne dass es kopiert wird. Nimmst du es aus einer Mappe heraus, bleibt es in seinem Ordner.'),
      item('📖 Hefte', 'Ein Heft oder Liederbuch mit vielen Stücken. Über das Inhaltsverzeichnis ist jedes Stück einzeln zu finden '
        + 'und lässt sich auch einzeln in eine Mappe legen.'),
      item('🎻 Stimmen', 'Dasselbe Stück für verschiedene Instrumente gehört zusammen. Beim Stück siehst du, welche Stimmen es noch gibt.'),
      item('🔍 Suche', 'Sucht im Titel oder überall, auch im Text der Noten.'),
      item('♥ Favoriten und 🕘 Zuletzt geöffnet', 'Damit findest du schnell wieder, was du oft brauchst.'),
      item('🔗 Freigaben', 'Ein Link für Mitspieler: Sie sehen ein Stück, eine Mappe oder einen Ordner, ohne sich anzumelden. '
        + 'Der Link läuft nach der eingestellten Zeit ab.'),
      item('📴 Offline', 'Mappen, einzelne Stücke oder alles lassen sich aufs Gerät laden und sind dann auch ohne Internet da, z. B. auf der Bühne.')),
    h('p', { class: 'hint' }, 'Die Notenmappe ist ein Projekt von ',
      h('a', { href: KISIMPEL_URL, target: '_blank', rel: 'noopener' }, 'KI simpel'),
      ' und komplett mit KI gebaut. Wie das ging, mit allen Eingaben zum Nachmachen: ',
      h('a', { href: KISIMPEL_URL + 'projekt.html', target: '_blank', rel: 'noopener' }, 'kisimpel.de/projekt.html'), '.'),
    h('p', { class: 'hint' }, 'Kostenlos für die eigene Sammlung – Programm, Anleitung und Quellcode auf GitHub: ',
      h('a', { href: ORIGIN_URL, target: '_blank', rel: 'noopener' }, ORIGIN_URL.replace('https://', '')), '.'),
    h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: () => done(null) }, 'Schließen')),
  ]);
}

function aboutDialog() {
  const link = (href, text) => h('a', { href, target: '_blank', rel: 'noopener' }, text);
  return dialog((done) => [
    h('h3', {}, 'Über die Notenmappe'),
    h('p', {}, 'Notenmappe – © Helmut Seitz und Mitwirkende'),
    h('p', {}, 'Freie Software unter der ', link('https://www.gnu.org/licenses/agpl-3.0.html', 'GNU AGPL 3.0'),
      '. Jeder darf sie verwenden, weitergeben und verändern. Veränderte Fassungen müssen frei bleiben und auf das Ursprungsprojekt verweisen.'),
    h('p', {}, 'Ein Projekt von ', link(KISIMPEL_URL, 'KI simpel'), ' – komplett mit KI gebaut. Wie das ging: ',
      link(KISIMPEL_URL + 'projekt.html', 'kisimpel.de/projekt.html')),
    h('p', {}, 'Ursprungsprojekt, Anleitung und Quellcode: ', link(ORIGIN_URL, ORIGIN_URL.replace('https://', ''))),
    SOURCE_URL !== ORIGIN_URL ? h('p', {}, 'Quellcode dieser Fassung: ', link(SOURCE_URL, SOURCE_URL.replace('https://', ''))) : null,
    h('p', {}, h('a', { class: 'btn', href: FEEDBACK_URL, target: '_blank', rel: 'noopener' }, '💡 Idee oder Fehler melden'),
      ' – in eigenen Worten, ohne Konto.'),
    h('p', { class: 'hint' }, 'Die Lizenz gilt für das Programm, nicht für die Noten – die gehören ihren Rechteinhabern. '
      + 'Für die gespeicherten Inhalte ist verantwortlich, wer diese Notenmappe betreibt – nicht die Urheber des Programms.'),
    h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: () => done(null) }, 'Schließen')),
  ]);
}

async function listMenu(L) {
  const act = await dialog((done) => [
    h('h3', {}, L.name),
    h('div', { class: 'pick' },
      h('button', { class: 'btn', onclick: () => done('rename') }, '✎ Umbenennen'),
      h('button', { class: 'btn', onclick: () => done('group') }, L.grp ? `📁 Sammelmappe „${L.grp}“ ändern` : '📁 In Sammelmappe legen'),
      h('button', { class: 'btn', onclick: () => done('sort') }, 'A–Z alphabetisch sortieren'),
      offlineLists().has(String(L.id)) ? h('button', { class: 'btn', onclick: () => done('unoffline') }, '⬇ Offline-Kopie entfernen') : null,
      h('button', { class: 'btn danger', onclick: () => done('delete') }, '🗑 Mappe löschen')),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Schließen')),
  ]);
  if (act === 'rename') {
    const name = await dialog((done) => {
      const inp = h('input', { type: 'text', value: L.name, onkeydown: (e) => e.key === 'Enter' && done(inp.value.trim()) });
      return [h('h3', {}, 'Mappe umbenennen'), inp, h('div', { class: 'btns' },
        h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'), h('button', { class: 'btn primary', onclick: () => done(inp.value.trim()) }, 'Speichern'))];
    });
    if (name) { S.info.lists = (await api('list_rename', {}, { id: L.id, name })).lists; renderNav(); showList(); }
  } else if (act === 'group') {
    const g = await pickGroupDialog(L);
    if (g === null || g === (L.grp || '')) return;
    S.info.lists = (await api('list_group', {}, { id: L.id, grp: g })).lists;
    renderNav();
    showList();
    toast(g ? `In Sammelmappe „${g}“ gelegt` : 'Aus der Sammelmappe genommen');
  } else if (act === 'sort') {
    const items = [...S.listData.items].sort((a, b) => a.title.localeCompare(b.title, 'de'));
    await api('list_reorder', {}, { id: L.id, items: items.map((i) => i.item) });
    showList();
  } else if (act === 'unoffline') {
    await dropOffline(L, S.listData.items);
  } else if (act === 'delete') {
    const ok = await dialog((done) => [h('h3', {}, `Mappe „${L.name}“ löschen?`),
      h('p', {}, 'Die Dateien selbst bleiben natürlich erhalten.'),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done(true) }, 'Löschen'))]);
    if (ok) { S.info.lists = (await api('list_delete', {}, { id: L.id })).lists; setView({ type: 'all' }); }
  }
}

// --------------------------------------------------------------- Offline
// Mappe offline: Dateien über offline.js, dazu der Mappeninhalt im Cache des Service Workers
async function makeOffline(L, items) {
  if (!await savePack({ key: 'list:' + L.id, type: 'list', name: L.name, listId: L.id, items })) return;
  await fetch('api.php?' + new URLSearchParams({ a: 'list_items', id: L.id })).catch(() => {});
  const set = offlineLists();
  set.add(String(L.id));
  localStorage.setItem('nm.offline', JSON.stringify([...set]));
  renderNav();
  renderHead();
}

function unmarkList(id) {
  const set = offlineLists();
  set.delete(String(id));
  localStorage.setItem('nm.offline', JSON.stringify([...set]));
}

async function dropOffline(L, items) {
  if (findPack('list:' + L.id)) await removePack('list:' + L.id);
  else {   // ältere Offline-Kopie (vor den Paketen)
    const cache = await caches.open(FILE_CACHE);
    for (const i of items) { if (i.url) await cache.delete(i.url); }
  }
  unmarkList(L.id);
  renderNav();
  renderHead();
  toast('Offline-Kopie entfernt');
}

/** Schlüssel und Name für „diese Ansicht offline speichern“ (Sortierung egal) */
function viewPackKey() {
  const p = searchParams();
  delete p.sort;
  return 'view:' + JSON.stringify(Object.entries(p).filter(([, v]) => v !== '' && v !== undefined).sort());
}
function viewPackName() {
  const p = searchParams();
  const lab = (k) => S.info.sources.find((s) => s.key === k)?.label || k;
  const parts = [S.view.type === 'all' ? ((p.top || p.src) ? (p.top || p.src).split(',').map(lab).join(' + ') : 'Alles') : viewTitle()];
  if (p.dance) parts.push(p.dance.replace(/,/g, ' + '));
  if (p.tag) parts.push(p.tag.replace(/,/g, ' + '));
  if (p.q) parts.push(`„${p.q}“`);
  return parts.join(' · ');
}

async function refreshPack(p) {
  if (p.type === 'list') {
    const d = await api('list_items', { id: p.listId }).catch((e) => toast(e.message));
    if (d) await makeOffline(d.list, d.items);
  } else {
    await savePack({ key: p.key, type: p.type, name: p.name, params: p.params });
  }
}

/** Ansicht „Offline gespeichert“: gespeicherte Pakete verwalten, darunter alle gespeicherten Stücke */
async function showOffline() {
  S.listData = null;
  S.offlineResult = false;
  const items = filterOffline(await offlineItems(), { q: S.q });
  S.items = items.slice(0, S.limit);
  S.total = items.length;
  renderHead();
  renderFilters();
  const ps = packs();
  const est = await navigator.storage?.estimate?.().catch(() => null);
  const icon = { file: '📄', list: '☰', view: '📁', all: '♫' };
  const box = h('div', { class: 'off-box' },
    h('div', { class: 'off-top' },
      h('b', {}, ps.length ? (ps.length === 1 ? '1 Speicherung' : `${ps.length} Speicherungen`) : 'Noch nichts offline gespeichert'),
      est?.usage ? h('span', { class: 'hint' }, `belegt ca. ${fmtBytes(est.usage)}` + (est.quota ? ` · frei ca. ${fmtBytes(est.quota - est.usage)}` : '')) : null,
      navigator.onLine ? h('button', { class: 'btn sm primary', title: 'Die ganze Sammlung auf diesem Gerät speichern (vorher kommt eine Größenangabe)',
        onclick: () => savePack({ key: 'all', type: 'all', name: 'Alles', params: { q: '', in: 'title' } }) }, findPack('all') ? '↻ Alles aktualisieren' : '⬇ Alles offline speichern') : null),
    ps.length ? null : h('p', { class: 'hint' }, 'So geht’s: eine Mappe oder einen Ordner öffnen (oder in der Suche filtern) und oben „⬇ Offline speichern“ tippen – oder bei einem einzelnen Stück in den Details. Dann ist es auch ohne Internet da.'),
    ...ps.map((p) => h('div', { class: 'off-pack' },
      h('span', { class: 'ic' }, icon[p.type] || '⬇'),
      h('div', { class: 'off-name' }, p.name,
        h('small', {}, `${p.n === 1 ? '1 Stück' : p.n + ' Stücke'} · ${fmtBytes(p.bytes)} · ${new Date(p.at).toLocaleDateString('de-AT')}` + (p.fail ? ` · ${p.fail} fehlgeschlagen` : ''))),
      navigator.onLine && p.type !== 'file' ? h('button', { class: 'btn sm', title: 'Aktualisieren – Neues dazuladen', onclick: () => refreshPack(p) }, '↻') : null,
      h('button', { class: 'btn sm', title: 'Offline-Kopie entfernen (am Server bleibt alles)', onclick: async () => {
        await removePack(p.key);
        if (p.type === 'list') unmarkList(p.listId);
        toast('Offline-Kopie entfernt');
      } }, '✕'))));
  const rows = S.items.map((it, i) => rowNode(it, i, null));
  if (S.total > S.items.length) rows.push(h('button', { class: 'btn more', onclick: () => { S.limit += 400; refresh(true); } }, `Weitere ${S.total - S.items.length} zeigen`));
  $('results').replaceChildren(box, ...(S.total ? [h('h4', { class: 'off-h' }, S.q ? `Gespeichert – Treffer für „${S.q}“` : 'Gespeicherte Stücke'), ...rows] : []));
}

// --------------------------------------------------------------- Details
function closeDetail() {
  // war die Detailansicht im Verlauf eingetragen, über „Zurück“ schließen
  if (!$('detail').hidden && history.state?.nmDetail && !history.state?.nmViewer) { history.back(); return; }
  hideDetail();
}

function hideDetail() {
  $('detail').hidden = true;
  document.body.classList.remove('detail-open', 'side-off');   // Menü links kommt von selbst zurück
  S.sel = null;
  document.querySelectorAll('.row.sel').forEach((r) => r.classList.remove('sel'));
}
function closeDetailIfGone() { if (!$('detail').hidden && !S.sel) hideDetail(); }

async function openDetail(it) {
  rememberSearch();
  S.sel = it.uid;
  S.detailItem = it;
  document.querySelectorAll('.row').forEach((r) => r.classList.toggle('sel', r.dataset.uid === it.uid));
  const d = $('detail');
  document.body.classList.add('detail-open');
  // schmaler Bildschirm (Tablet hochkant): die Eigenschaften liegen über der Liste – Menü links gleich ausblenden.
  // Nur beim Öffnen: wer es mit ☰ zurückholt, behält es beim Wechsel zum nächsten Stück.
  if (d.hidden && matchMedia('(min-width: 761px) and (max-width: 1100px) and (orientation: portrait)').matches) document.body.classList.add('side-off');
  if (d.hidden) history.pushState({ nmDetail: 1 }, '', location.href);
  d.hidden = false;
  d.replaceChildren(h('div', { class: 'empty' }, 'Lädt …'));
  let f;
  try { f = await api('file', { uid: it.uid, h: it.key || it.sha1 }); } catch (e) {
    f = { ...it, folders: [], versions: [], lists: [], meta: {}, offline: true };
  }
  if (S.sel !== it.uid) return;
  const queue = currentItems();
  const qi = queue.findIndex((x) => x.uid === it.uid);
  const open = () => qi >= 0 ? openViewer(queue, qi) : openViewer([f], 0);
  d.replaceChildren(...[
    h('div', { class: 'd-head' },
      // Titel direkt hier ändern (Enter oder Feld verlassen = speichern)
      f.kind === 'text' ? h('h2', {}, f.title) : h('input', { class: 'd-title-in', type: 'text', value: f.title, title: 'Titel ändern',
        onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = f.title; e.target.blur(); } },
        onchange: (e) => { const v = e.target.value.trim(); if (v && v !== f.title) { f.title = v; saveInline(f, it); } else e.target.value = f.title; } }),
      h('button', { class: 'icon-btn', title: 'Schließen', onclick: closeDetail }, '✕')),
    f.kind === 'text' ? null : h('div', { class: 'd-rate' }, h('span', { class: 'hint' }, 'Bewertung:'),
      ratingNode(f.rating || 0, (r) => rateItem(f, r, it))),
    h('div', { class: 'd-prev', onclick: open, title: 'Öffnen' },
      f.thumb ? h('img', { src: f.thumb, alt: '' }) : h('div', { class: 'empty' }, f.kind === 'video' ? '▶ Video' : (f.ext || '').toUpperCase())),
    h('div', { class: 'd-actions' },
      f.url ? h('button', { class: 'btn primary', onclick: open }, '▶ Öffnen') : h('span', { class: 'badge' }, 'Nicht auf diesem Server'),
      h('button', { class: 'btn', onclick: () => addFromDetail([f.uid]) }, '+ Zur Mappe'),
      f.offline || f.missing ? null : h('button', { class: 'btn', title: f.star ? 'Favorit – entfernen' : 'Zu den Favoriten', onclick: async (e) => {
        const b = e.currentTarget;
        f.star = !f.star;
        await api('star', {}, { uid: f.uid, h: f.key || f.sha1, on: f.star });
        b.textContent = f.star ? '♥ Favorit' : '♡ Favorit';
        b.title = f.star ? 'Favorit – entfernen' : 'Zu den Favoriten';
        toast(f.star ? '♥ Zu den Favoriten' : 'Aus den Favoriten entfernt');
        // Herz in der Trefferliste mitziehen (in einer Mappe gehört das Herz dort zum Mappen-Eintrag)
        if (S.view.type !== 'list') {
          it.star = f.star;
          const hb = [...document.querySelectorAll('.row')].find((r) => r.dataset.uid === it.uid)?.querySelector('.star-btn.fav');
          if (hb) { hb.classList.toggle('on', f.star); hb.textContent = f.star ? '♥' : '♡'; }
        }
        loadInfo();
      } }, f.star ? '♥ Favorit' : '♡ Favorit'),
      f.url ? h('button', { class: 'btn', title: 'Als Link freigeben oder die Datei direkt senden', onclick: () => shareDialog(f) }, '🔗 Freigabe') : null,
      f.url ? h('a', { class: 'btn', href: f.url + '&dl=1', download: f.name }, '⬇ Laden') : null,
      f.url && canOffline() ? (findPack('file:' + f.uid)
        ? h('button', { class: 'btn', title: 'Ist offline gespeichert – tippen zum Entfernen', onclick: async () => { await removePack('file:' + f.uid); toast('Offline-Kopie entfernt'); openDetail(it); } }, '📴 ✓ offline')
        : h('button', { class: 'btn', title: 'Dieses Stück auf dem Gerät speichern – geht dann auch ohne Internet', onclick: async () => {
          if (await savePack({ key: 'file:' + f.uid, type: 'file', name: f.title, items: [{ ...it, ...f }] })) openDetail(it);
        } }, '📴 Offline speichern')) : null,
      (isDemo() ? demoOff : (x) => x)(h('button', { class: 'btn', title: 'Angaben korrigieren', onclick: () => editDialog(f) }, '✎')),
      // in einer Mappe geöffnet: Eintrag aus dieser Mappe nehmen (die Noten selbst bleiben)
      S.view.type === 'list' && it.item ? h('button', { class: 'btn danger', title: 'Aus dieser Mappe entfernen – die Noten bleiben erhalten', onclick: async () => {
        await api('list_remove', {}, { item: it.item });
        toast(`Aus „${S.listData?.list.name || 'Mappe'}“ entfernt`);
        closeDetail();
        await loadInfo();
        showList();
      } }, '➖ Aus Mappe entfernen') : null,
      (S.info.owner || f.can_delete) && S.info.auth && f.kind !== 'text' ? h('button', { class: 'btn',
        title: f.private ? 'Wieder für alle Benutzer sichtbar machen' : 'Nur du (und der Besitzer) siehst dieses Stück – Freigabe-Links gehen trotzdem',
        onclick: async () => {
          await api('private_set', {}, { uid: f.uid, h: f.key || f.sha1, on: !f.private });
          toast(f.private ? 'Wieder für alle sichtbar' : '🔒 Jetzt privat');
          refresh(); openDetail(it);
        } }, f.private ? '🔓 Für alle sichtbar machen' : '🔒 Privat') : null,
      canFs(f) ? h('button', { class: 'btn', title: 'In einen anderen Ordner legen', onclick: () => moveDialog([f.uid]) }, '→ Verschieben') : null,
      f.can_delete ? h('button', { class: 'btn danger', title: 'Hochgeladene Datei vom Server löschen', onclick: () => deleteUpload(f) }, '🗑 Datei löschen') : null,
      (!f.upload && (isDemo() ? !String(f.uid).includes('#') : canFs(f))) ? may(S.info.owner, () => h('button', { class: 'btn danger', title: 'In der App sofort weg; am PC kommt die Datei in den Ordner „_Papierkorb“', onclick: () => deleteItems([f.uid]) }, '🗑 Löschen')) : null),
    // gleich unter den Knöpfen: in welchen eigenen Mappen das Stück schon liegt
    h('div', { class: 'card' }, h('h3', {}, 'In meinen Mappen'),
      f.lists?.length ? h('ul', { class: 'linklist' }, ...f.lists.map((l) => h('li', {},
        h('button', { class: 'linkish', onclick: () => setView({ type: 'list', id: String(l.id) }) }, '☰ ' + (l.grp ? l.grp + ' › ' : '') + l.name))))
        : h('div', { class: 'hint' }, 'Noch in keiner Mappe.')),
    // gleich darunter: in welchem Ordner (bei gleichen Kopien: in welchen Ordnern) das Stück liegt
    f.folders?.length ? h('div', { class: 'card' }, h('h3', {}, f.folders.length > 1 ? `In ${f.folders.length} Ordnern` : 'Im Ordner'),
      h('ul', { class: 'linklist' }, ...f.folders.map((x) => h('li', {}, h('button', { class: 'linkish', title: x.linked ? 'Frühere Kopie „' + x.name + '“ (gelöscht, hier verknüpft)' : 'Diesen Ordner öffnen', onclick: () => setView({ type: 'folder', id: x.folder }) }, (x.linked ? '↪ ' : '📁 ') + folderLabel(x.folder))))),
      // Dateiname gleich beim Ordner – so sieht man, wie die Datei am PC heißt
      f.name ? h('div', { style: 'font-size:12px;color:var(--muted);margin-top:6px;overflow-wrap:anywhere' }, 'Datei: ' + f.name) : null) : null,
    // Stimmen & Fassungen stehen vor den Angaben
    voicesCard(f),
    it.variants ? h('div', { class: 'card' }, h('h3', {}, `Varianten (${it.variants.length})`),
      h('ul', { class: 'linklist' }, ...it.variants.map((v, i) => h('li', {},
        h('button', { class: 'linkish', onclick: () => openViewer(it.variants, i) }, '▶ ' + (v.variant || 'ganzes Stück')),
        h('span', { style: 'margin-left:auto;color:var(--muted);font-size:12px' }, fmtSize(v.size))))),
      h('button', { class: 'btn sm', style: 'margin-top:6px', onclick: () => addFromDetail(it.variants.map((v) => v.uid)) }, '+ alle Varianten zur Mappe')) : null,
    f.heft_item ? h('div', { class: 'card' }, h('h3', {}, 'Aus dem Heft'),
      h('ul', { class: 'linklist' }, h('li', {},
        h('button', { class: 'linkish', onclick: () => openDetail(f.heft_item) }, '📖 ' + f.heft_item.title),
        h('span', { style: 'color:var(--muted)' }, `S. ${f.from}–${f.to}`),
        h('button', { class: 'btn sm', style: 'margin-left:auto', onclick: () => openViewer([f.heft_item], 0) }, 'ganzes Heft'))),
      h('div', { style: 'font-size:12px;color:var(--muted);margin-top:6px' },
        f.part_src === 'eigen' ? 'Aus deinem Inhaltsverzeichnis.' : f.part_src === 'lesezeichen' ? 'Aus den Lesezeichen der PDF.' : 'Automatisch erkannt – kann falsch sein.',
        ' ', h('button', { class: 'linkish', onclick: () => tocEditor(f.heft_item) }, 'Inhalt bearbeiten'))) : null,
    f.toc ? tocCard(f) : null,
    h('div', { class: 'card' }, h('h3', {}, 'Angaben', h('small', { class: 'hint', style: 'font-weight:400;margin-left:8px' }, 'direkt änderbar')), h('dl', { class: 'kv kv-edit' },
      ...inlineFields(f, it),
      ...(f.folders?.length ? [] : kv('Datei', f.name)), ...kv('Größe', f.size ? fmtSize(f.size) + (f.pages ? ` · ${f.pages} Seite${f.pages > 1 ? 'n' : ''}` : '') : ''),
      ...kv('Geändert', f.mtime ? fmtDate(f.mtime) : ''),
      ...Object.entries(f.meta || {}).flatMap(([k, v]) => kv(k, v)))),
    // Notizzettel (z. B. Schlagmuster) – erscheint auch in der Anzeige über den Noten
    f.kind !== 'text' ? h('div', { class: 'card' }, h('h3', {}, '📝 Meine Notiz'),
      f.mynote ? h('pre', { class: 'note-pre' }, f.mynote) : h('div', { class: 'hint' }, 'Noch keine Notiz – z. B. Schlagmuster, Kapo, Tonart.'),
      h('button', { class: 'btn sm', style: 'margin-top:6px', onclick: async () => {
        const t = await noteDialog(f, f.mynote || '');
        if (t !== null) openDetail(it);
      } }, f.mynote ? '✎ Notiz ändern' : '+ Notiz schreiben')) : null,
    f.text ? h('details', { class: 'card' }, h('summary', {}, f.text_source === 'ocr' ? 'Erkannter Text (OCR, ungenau)' : 'Text aus der Datei'),
      h('pre', { class: 'ocr' }, f.text)) : null,
  ].filter(Boolean));
}
const kv = (k, v) => v ? [h('dt', {}, k), h('dd', {}, v)] : [];

/** Angaben im Eigenschaften-Fenster direkt bearbeiten (speichert bei jeder Änderung) */
function inlineFields(f, it) {
  if (f.kind === 'text') return [];
  const save = () => saveInline(f, it);
  const ins = h('select', { onchange: (e) => { f.instrument = e.target.value; save(); } },
    h('option', { value: '', selected: !f.instrument }, 'alle / Melodie'),
    ...S.info.instruments.map((x) => h('option', { value: x, selected: x === f.instrument }, x)));
  const dances = ['Walzer', 'Polka', 'Boarischer', 'Landler', 'Marsch', 'Plattler', 'Schottisch', 'Mazurka', 'Zwiefacher', 'Jodler', ...Object.keys(S.info.dances)]
    .filter((v, i, a) => a.indexOf(v) === i);
  if (f.dance && !dances.includes(f.dance)) dances.unshift(f.dance);
  const dl = h('select', { onchange: (e) => { f.dance = e.target.value; save(); } },
    h('option', { value: '', selected: !f.dance }, '–'), ...dances.map((x) => h('option', { value: x, selected: x === f.dance }, x)));
  const tg = h('input', { type: 'text', value: (f.tags || []).join(', '), placeholder: 'z. B. Lied, Hochzeit',
    onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
    onchange: (e) => { f.tags = e.target.value.split(',').map((x) => x.trim()).filter(Boolean); save(); } });
  // Komponist/Autor, Quelle, Rechte – eigene Speicherung (pinfo)
  const savePi = async (k, v) => {
    f[k] = v;
    try {
      await api('pinfo', {}, { uid: f.uid, [k]: v });
      if (it) it[k] = v;
      toast('Gespeichert', 1000);
      loadInfo();   // Filterlisten (Komponisten, Quellen) auffrischen
      S.view.type === 'list' ? renderList() : renderRows();
    } catch (e) { toast(e.message); }
  };
  const txt = (k, ph, listId, opts) => h('dd', {},
    h('input', { type: 'text', value: f[k] || '', placeholder: ph, list: listId,
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); },
      onchange: (e) => savePi(k, e.target.value.trim()) }),
    h('datalist', { id: listId }, ...Object.keys(opts || {}).map((x) => h('option', { value: x }))));
  const rights = h('select', { onchange: (e) => savePi('rights', e.target.value) },
    ...[['', '? ungeklärt'], ['frei', '✓ frei von Rechten Dritter'], ['geschuetzt', '© geschützt (Rechte Dritter)']]
      .map(([v, l]) => h('option', { value: v, selected: (f.rights || '') === v }, l)));
  return [h('dt', {}, 'Instrument'), h('dd', {}, ins),
    h('dt', {}, 'Tanzart'), h('dd', {}, dl), h('dt', {}, 'Merkmale'), h('dd', {}, tg),
    h('dt', {}, 'Komponist / Autor'), txt('author', 'z. B. Carl Michael Ziehrer, trad.', 'dl-author', S.info.authors),
    h('dt', { title: 'Wer das Stück umgesetzt/bearbeitet hat oder woher es stammt (z. B. Lehrer, Verlag, ein Heft …)' }, 'Quelle'),
    txt('source', 'z. B. Lehrer, Verlag, Heft', 'dl-source', S.info.psources),
    h('dt', {}, 'Rechte'), h('dd', {}, rights)];
}

async function saveInline(f, it) {
  try {
    await api('override', {}, {
      uid: f.uid, title: f.title, cat: (f.cat || f.src) === f.src ? '' : f.cat,
      instrument: f.instrument || '-', dance: f.dance || '-', tags: (f.tags || []).join('|') || '-',
    });
    if (it) Object.assign(it, { title: f.title, dance: f.dance, tags: f.tags, instrument: f.instrument, cat: f.cat, label: f.label });
    toast('Gespeichert', 1000);
    S.view.type === 'list' ? renderList() : renderRows();
  } catch (e) { toast(e.message); }
}

// --------------------------------------------------------------- Hefte: Inhalt
function tocCard(f) {
  const toc = f.toc || [];
  return h('div', { class: 'card' },
    h('h3', {}, toc.length ? `Inhalt (${toc.length} Stücke)` : 'Inhalt'),
    toc.length ? h('ul', { class: 'linklist toc' }, ...toc.map((x, i) => h('li', {},
      h('span', { class: 'pg' }, x.from),
      h('button', { class: 'linkish', onclick: () => openDetail(x) }, x.title),
      x.dance ? h('span', { class: 'badge' }, x.dance) : null,
      h('button', { class: 'btn sm', style: 'margin-left:auto', title: 'Ab hier ansehen', onclick: () => openViewer(toc, i) }, '▶'))))
      : h('div', { style: 'font-size:13px;color:var(--muted)' }, 'Noch kein Inhaltsverzeichnis – einzelne Stücke sind nicht erfasst.'),
    h('div', { style: 'display:flex;gap:6px;margin-top:8px;flex-wrap:wrap;align-items:center' },
      h('button', { class: 'btn sm', onclick: () => tocEditor(f) }, '✎ Inhalt bearbeiten'),
      toc.length ? h('button', { class: 'btn sm', onclick: () => addFromDetail(toc.map((x) => x.uid)) }, '+ alle Stücke zur Mappe') : null,
      h('span', { style: 'font-size:12px;color:var(--muted)' },
        f.toc_user ? 'eigenes Verzeichnis' : toc[0]?.part_src === 'lesezeichen' ? 'aus PDF-Lesezeichen' : toc.length ? 'automatisch erkannt' : '')));
}

async function tocEditor(heft) {
  let data;
  try { data = await api('toc_get', { h: heft.sha1 }); } catch (e) { return toast(e.message); }
  let rows = data.entries.map((e) => ({ t: e.t, p: e.p }));
  const thumb = (p) => `file.php?thumb=${data.sha1}_p${p}`;
  const res = await dialog((done) => {
    const box = h('div', { class: 'toc-rows' });
    const info = h('div', { class: 'toc-info' });
    const draw = () => {
      rows.sort((a, b) => (a.p || 9999) - (b.p || 9999));
      box.replaceChildren(...rows.map((r, i) => {
        const img = h('img', { class: 'toc-th', src: r.p ? thumb(r.p) : null, alt: '', loading: 'lazy' });
        const pg = h('input', {
          type: 'number', min: 1, max: data.pages, value: r.p || '', class: 'toc-p',
          onchange: (e) => { r.p = parseInt(e.target.value, 10) || null; if (r.p) img.src = thumb(r.p); },
        });
        const tt = h('input', { type: 'text', value: r.t, class: 'toc-t', oninput: (e) => { r.t = e.target.value; } });
        return h('div', { class: 'toc-row' + (r.p ? '' : ' nop') }, img, pg, tt,
          h('button', { class: 'icon-btn', title: 'Entfernen', onclick: () => { rows.splice(i, 1); draw(); } }, '✕'));
      }));
      info.textContent = `${rows.length} Einträge · Heft hat ${data.pages} Seiten` + (rows.some((r) => !r.p) ? ' · rot = Seite fehlt' : '');
    };
    draw();
    const paste = h('textarea', { rows: 6, placeholder: 'Inhaltsverzeichnis hier einfügen, z. B. aus einem Webshop:\n\nAlmrauschwalzer ........ 4\nBergkameraden 12\n7. Rittner Walzer' });
    const off = h('input', { type: 'number', placeholder: 'auto', class: 'toc-off', title: 'PDF-Seite minus gedruckte Seite' });
    const parseBtn = h('button', {
      class: 'btn', onclick: async () => {
        if (!paste.value.trim()) return toast('Erst ein Inhaltsverzeichnis einfügen');
        try {
          const r = await api('toc_parse', {}, { h: data.sha1, text: paste.value, offset: off.value === '' ? null : off.value });
          rows = r.entries.map((e) => ({ t: e.t, p: e.p }));
          off.value = r.offset;
          draw();
          toast(`${rows.length} Titel übernommen` + (r.matched ? ` · Versatz ${r.offset >= 0 ? '+' : ''}${r.offset} (an ${r.matched} Titeln im Heft geprüft)` : ''), 5000);
        } catch (e) { toast(e.message); }
      },
    }, 'Übernehmen');
    const heads = Object.entries(data.heads || {}).filter(([, v]) => v);
    return [
      h('h3', {}, 'Inhalt: ' + data.title),
      h('p', { class: 'hint' }, 'Jede Zeile = ein Stück mit seiner Startseite in der PDF. Das Bild zeigt diese Seite zur Kontrolle.'),
      info, box,
      h('div', { style: 'display:flex;gap:6px;margin:6px 0 14px' },
        h('button', { class: 'btn sm', onclick: () => { rows.push({ t: '', p: null }); draw(); box.lastChild?.querySelector('.toc-p')?.focus(); } }, '+ Eintrag'),
        heads.length ? h('button', { class: 'btn sm', title: 'Titel, die auf den Seiten erkannt wurden', onclick: () => { rows = heads.map(([pg, t]) => ({ t, p: +pg })); draw(); } }, 'Erkannte Titel laden') : null),
      h('details', { class: 'card' }, h('summary', {}, '📋 Inhaltsverzeichnis einfügen (z. B. aus dem Internet)'),
        h('p', { class: 'hint' }, 'Gedruckte Seitenzahlen werden automatisch auf PDF-Seiten umgerechnet. Zeilen ohne Seitenzahl werden im Heft gesucht.'),
        paste,
        h('div', { style: 'display:flex;gap:8px;align-items:center;flex-wrap:wrap' },
          h('label', { class: 'hint' }, 'Versatz:'), off, parseBtn)),
      h('div', { class: 'btns' },
        data.user ? h('button', { class: 'btn', style: 'margin-right:auto', onclick: () => done('reset') }, 'Automatik wiederherstellen') : null,
        h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done('save') }, 'Speichern')),
    ];
  }, 'wide');
  if (!res) return;
  const entries = rows.filter((r) => r.t.trim() && r.p);
  await api('toc_save', {}, res === 'reset' ? { h: data.sha1, reset: true } : { h: data.sha1, entries });
  toast(res === 'reset' ? 'Automatische Erkennung wiederhergestellt' : `${entries.length} Stücke gespeichert`);
  openDetail(heft);
  if (S.q) refresh();
}

async function editDialog(f, { quiet = false } = {}) {
  const r = await dialog((done) => {
    const t = h('input', { type: 'text', value: f.title });
    const dl = h('select', {}, h('option', { value: '' }, '– automatisch –'), h('option', { value: '-' }, '(keine)'),
      ...Object.keys(S.info.dances).concat(['Walzer', 'Polka', 'Boarischer', 'Landler', 'Marsch', 'Plattler', 'Schottisch', 'Mazurka', 'Zwiefacher', 'Jodler'])
        .filter((v, i, a) => a.indexOf(v) === i).map((x) => h('option', { value: x, selected: x === f.dance }, x)));
    const tg = h('input', { type: 'text', value: (f.tags || []).join(', '), placeholder: 'z. B. Lied, Weihnachten, Hochzeit' });
    const ins = h('select', {}, h('option', { value: '' }, '– automatisch –'), h('option', { value: '-', selected: f.instrument === '' }, 'alle / Melodie'),
      ...S.info.instruments.map((x) => h('option', { value: x, selected: x === f.instrument }, x)));
    return [h('h3', {}, 'Angaben korrigieren'),
      h('label', {}, 'Titel'), t, h('label', {}, 'Instrument (Stimme)'), ins, h('label', {}, 'Tanzart'), dl, h('label', {}, 'Merkmale (mit Komma trennen)'), tg,
      h('p', { style: 'font-size:12px;color:var(--muted)' }, f.upload ? 'Ändert die Angaben der hochgeladenen Datei.' : 'Ändert nur die Anzeige in der App, nicht die Originaldatei am PC.'),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done({ title: t.value.trim(), cat: (f.cat || f.src) === f.src ? '' : f.cat, instrument: ins.value, dance: dl.value, tags: tg.value.split(',').map((x) => x.trim()).filter(Boolean).join('|') || '-' }) }, 'Speichern'))];
  });
  if (!r) return null;
  await api('override', {}, { uid: f.uid, ...r });
  toast('Gespeichert');
  await loadInfo();
  refresh();
  if (!quiet) openDetail(f);   // aus der Notenansicht: dort bleiben
  return r;
}

// --------------------------------------------------------------- Teilen
async function shareDialog(file, list = null, folder = null, group = null) {
  const canFile = file && navigator.canShare;
  const folderName = folder ? folder.split('/').map((x, i) => i ? x : (S.info.sources.find((s) => s.key === x)?.label || x)).join(' › ') : '';
  const noteInp = h('input', { type: 'text', maxlength: 200, placeholder: 'Bemerkung, z. B. „für die Probe am Freitag“ (nur für dich sichtbar)' });
  // Für wen ist der Link? Name (freiwillig) oder eine Empfänger-Gruppe – jede Person bzw. Gruppe bekommt ihren eigenen Link
  let groups = [], names = [];
  try {
    const [gs, sh] = await Promise.all([api('share_groups'), api('shares')]);
    groups = gs;
    names = [...new Set(sh.flatMap((x) => (x.rgroup ? [] : [x.holder, ...(x.recipients || []).map((r) => r.n)])).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de'));
  } catch { /* ohne Vorschläge weiter */ }
  const whoInp = h('input', { type: 'text', maxlength: 100, placeholder: 'Für wen? Name, z. B. Franz Huber (freiwillig)', list: 'dl-holder' });
  const whoGrp = groups.length ? h('select', { onchange: () => { whoInp.hidden = !!+whoGrp.value; } },
    h('option', { value: 0 }, 'Für eine einzelne Person'), ...groups.map((g) => h('option', { value: g.id }, `👥 Für die Gruppe: ${g.name}`))) : null;
  // Personalisieren: Name bzw. Gruppe, Bestellnummer, Datum und Uhrzeit kommen auf jede Seite (nicht bei „Datei direkt senden“)
  const persBox = h('input', { type: 'checkbox', onchange: () => { orderInp.hidden = persHint.hidden = !persBox.checked; } });
  const orderInp = h('input', { type: 'text', maxlength: 60, hidden: true, placeholder: 'Bestellnummer (freiwillig)' });
  const persHint = h('p', { class: 'hint', hidden: true }, 'Auf jeder Seite steht dann blass quer der Name (oder die Gruppe) und unten eine Zeile mit Name, Bestellnummer, Datum und Uhrzeit. Der Link liefert nur diese Fassung aus – dein Original bleibt, wie es ist. Videos und Tonaufnahmen bleiben unverändert.');
  // Mappe: von Haus aus geht nur hinaus, was in der Mappe liegt – die Stimmen für andere Instrumente nur auf Wunsch
  const voiceBox = list || group ? h('input', { type: 'checkbox' }) : null;
  const voiceTxt = h('span', {}, ' Auch die Stimmen für andere Instrumente mitgeben');
  if (voiceBox) api('share_extra', {}, group ? { kind: 'group', ref: group } : { kind: 'list', ref: String(list.id) }).then((x) => {
    voiceTxt.textContent = x.extra > 0 ? ` Auch die Stimmen für andere Instrumente mitgeben (${x.extra === 1 ? '1 Datei' : x.extra + ' Dateien'} mehr)`
      : ' Auch die Stimmen für andere Instrumente mitgeben (derzeit gibt es keine weiteren)';
  }).catch(() => {});
  const act = await dialog((done0) => { const done = (v) => {
    if (typeof v === 'number' && persBox.checked && !(whoGrp && +whoGrp.value) && !whoInp.value.trim() && !orderInp.value.trim()) {
      return toast('Zum Personalisieren bitte einen Namen, eine Gruppe oder eine Bestellnummer angeben');
    }
    if (v === 'file' && persBox.checked) return toast('Personalisiert geht nur als Link – bitte unten einen Link erstellen');
    done0(v);
  }; return [
    h('h3', {}, group ? `Sammelmappe „${group}“ für Mitspieler freigeben` : folder ? `Ordner „${folderName}“ freigeben` : list ? `Mappe „${list.name}“ für Mitspieler freigeben` : `„${file.title}“ freigeben`),
    whoGrp,
    whoInp,
    h('datalist', { id: 'dl-holder' }, ...names.map((n) => h('option', { value: n }))),
    noteInp,
    voiceBox ? h('label', { class: 'up-opt', title: 'Alles, was in deiner Notenmappe zum selben Stück gehört – z. B. die Geigenstimme oder dasselbe Lied aus einem Heft' }, voiceBox, voiceTxt) : null,
    h('label', { class: 'up-opt' }, persBox, ' Noten personalisieren (Name auf jeder Seite)'),
    orderInp,
    persHint,
    h('div', { class: 'pick' },
      canFile ? h('button', { class: 'btn primary', onclick: () => done('file') }, '📎 Datei direkt senden (WhatsApp, Mail …)') : null,
      h('button', { class: 'btn', onclick: () => done(1) }, '🔗 Link erstellen – 1 Tag gültig (z. B. eine Probe)'),
      h('button', { class: 'btn', onclick: () => done(2) }, '🔗 Link erstellen – 2 Tage gültig'),
      h('button', { class: 'btn', onclick: () => done(7) }, '🔗 Link erstellen – 7 Tage gültig'),
      h('button', { class: 'btn', onclick: () => done(30) }, '🔗 Link erstellen – 30 Tage gültig'),
      h('button', { class: 'btn', onclick: () => done(0) }, '🔗 Link erstellen – unbegrenzt')),
    h('p', { style: 'font-size:12px;color:var(--muted)' }, group
      ? 'Wer den Link hat, wählt eine Mappe dieser Sammelmappe und sieht die Stücke in deiner Reihenfolge – ohne Konto, auch Mappen, die später dazukommen. Bitte nur für die eigene Gruppe (Urheberrecht).'
      : folder
      ? 'Wer den Link hat, sieht alle Dateien dieses Ordners samt Unterordnern ohne Anmeldung – auch was später dazukommt. Bitte nur für die eigene Gruppe (Urheberrecht).'
      : list
      ?'Mitspieler öffnen den Link (z. B. per WhatsApp), sehen die Mappe in deiner Reihenfolge und können darin suchen – ohne Konto. Bitte nur für die eigene Gruppe (Urheberrecht).'
      : 'Wer den Link hat, kann diese Datei ohne Anmeldung ansehen und laden.'),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen')),
  ].filter(Boolean); });
  if (act === null) return;
  if (act === 'file') {
    try {
      const blob = await (await fetch(file.url)).blob();
      const fl = new File([blob], file.name, { type: blob.type });
      if (navigator.canShare({ files: [fl] })) await navigator.share({ files: [fl], title: file.title });
      else location.href = file.url + '&dl=1';
    } catch (e) { if (e.name !== 'AbortError') toast('Senden nicht möglich: ' + e.message); }
    return;
  }
  const gid = whoGrp ? +whoGrp.value : 0;
  const who = { note: noteInp.value.trim(), group: gid, holder: gid ? '' : whoInp.value.trim(), pers: persBox.checked, orderno: persBox.checked ? orderInp.value.trim() : '', voices: !!voiceBox?.checked };
  let r;
  try {
    r = await api('share_create', {}, group ? { kind: 'group', ref: group, days: act, ...who } : folder ? { kind: 'folder', ref: folder, days: act, ...who }
      : list ? { kind: 'list', ref: String(list.id), days: act, ...who } : { kind: 'file', ref: file.key || file.sha1, days: act, ...who });
  } catch (e) { return toast(e.message); }
  const title = group || (folder ? folderName : list ? list.name : file.title);
  if (r.pers && !(await personalizeShare({ token: r.token, title }))) {
    if (!r.existing) await api('share_delete', {}, { token: r.token }).catch(() => {});
    return toast('Nichts freigegeben');
  }
  await linkDialog({ token: r.token, kind: group ? 'group' : folder ? 'folder' : list ? 'list' : 'file', title, expires: r.expires, recipients: r.recipients || [], rgroup: r.rgroup, holder: r.holder || '', voices: r.voices }, r.existing);
}

/** Personalisierte Freigabe: alle Dateien stempeln, die noch keine Kopie haben (auch später Dazugekommenes) */
async function personalizeShare(s) {
  let close = () => {};
  const st = h('p', {}, 'Wird vorbereitet …');
  const dlg = dialog((done) => { close = done; return [h('h3', {}, `„${s.title}“ wird personalisiert`), st,
    h('p', { class: 'hint' }, 'Bitte die Notenmappe so lange offen lassen. Jede Datei wird hier bei dir beschriftet und dann hochgeladen.')]; });
  let res = null, err = null;
  try {
    const plan = await api('share_stamp_list', {}, { token: s.token });
    // viel auf einmal? Vorher zeigen, was hinausgeht (ganze Hefte, viele Dateien, große Datenmenge)
    const todo = plan.files.filter((f) => !f.done);
    const part = (f) => (f.pages && f.npages ? f.pages.length / f.npages : 1);
    const mb = Math.round(todo.reduce((a, f) => a + f.size * part(f), 0) / 1e6);
    const books = todo.filter((f) => !f.pages && f.npages >= 30);
    if (todo.length > 25 || mb > 60 || books.length) {
      close();
      await dlg;
      const ok = await dialog((done) => [h('h3', {}, 'Das ist viel – wirklich alles freigeben?'),
        h('p', {}, `„${s.title}“ umfasst ${todo.length === 1 ? '1 Datei' : todo.length + ' Dateien'} mit etwa ${Math.max(1, mb)} MB. Für jede wird eine eigene Fassung mit dem Namen erstellt und am Server gespeichert.`),
        books.length ? h('p', { class: 'warn' }, (books.length === 1 ? 'Darunter ist ein ganzes Heft: ' : `Darunter sind ${books.length} ganze Hefte: `)
          + books.slice(0, 6).map((f) => `${f.name} (${f.npages} Seiten)`).join(', ') + (books.length > 6 ? ' …' : '') + '.') : null,
        todo.some((f) => f.pages) ? h('p', { class: 'hint' }, 'Von Stücken aus einem Heft gehen nur die Seiten des Stücks hinaus, nicht das ganze Heft.') : null,
        plan.voices ? h('p', { class: 'hint' }, 'Zu jedem Stück gehen auch die Stimmen für andere Instrumente mit (so hast du es bei der Freigabe gewählt).') : null,
        h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
          h('button', { class: 'btn primary', onclick: () => done(true) }, 'Ja, personalisieren'))].filter(Boolean));
      if (!ok) return false;
      return personalizeRun(s, plan);
    }
    const { personalize } = await import('./stempel.js');
    res = await personalize(plan, (i, n, name) => { st.textContent = `Datei ${i} von ${n}: ${name}`; });
  } catch (e) { err = e; }
  close();
  await dlg;
  return personalizeDone(res, err);
}

/** nach der Rückfrage: stempeln mit Fortschrittsanzeige */
async function personalizeRun(s, plan) {
  let close = () => {};
  const st = h('p', {}, 'Wird vorbereitet …');
  const dlg = dialog((done) => { close = done; return [h('h3', {}, `„${s.title}“ wird personalisiert`), st,
    h('p', { class: 'hint' }, 'Bitte die Notenmappe so lange offen lassen. Jede Datei wird hier bei dir beschriftet und dann hochgeladen.')]; });
  let res = null, err = null;
  try {
    const { personalize } = await import('./stempel.js');
    res = await personalize(plan, (i, n, name) => { st.textContent = `Datei ${i} von ${n}: ${name}`; });
  } catch (e) { err = e; }
  close();
  await dlg;
  return personalizeDone(res, err);
}

async function personalizeDone(res, err) {
  if (err) { toast('Personalisieren nicht möglich: ' + err.message, 6000); return true; }
  if (res.failed.length) {
    await dialog((done) => [h('h3', {}, 'Nicht alles konnte personalisiert werden'),
      h('p', {}, `${res.failed.length === 1 ? 'Diese Datei ist' : 'Diese Dateien sind'} über den Link gesperrt, damit kein Original ohne Namen hinausgeht:`),
      h('ul', {}, ...res.failed.map((f) => h('li', {}, `${f.name} – ${f.why}`))),
      h('p', { class: 'hint' }, 'Später noch einmal versuchen: unter „Freigaben“ bei diesem Link „🖋 Personalisieren“ antippen.'),
      h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: () => done() }, 'Verstanden'))]);
  } else toast(res.done ? (res.done === 1 ? '1 Datei personalisiert' : `${res.done} Dateien personalisiert`) : res.total ? 'Alles ist schon personalisiert' : 'Hier gibt es nichts zu personalisieren (nur Videos oder Ton)', 4000);
  return true;
}

async function showShares() {
  $('viewTitle').textContent = 'Freigaben';
  $('filters').replaceChildren();
  $('viewActions').replaceChildren(h('button', { class: 'btn sm', title: 'Feste Gruppe von Empfängern anlegen, z. B. deinen Chor – dann siehst du auf einen Blick, was die Gruppe bekommen hat',
    onclick: () => groupDialog(null) }, '+ Gruppe'));
  let list, groups;
  try { [list, groups] = await Promise.all([api('shares'), api('share_groups')]); } catch (e) { return showError(e); }
  $('count').textContent = `${list.length} Links`;
  if (!list.length && !groups.length) return $('results').replaceChildren(h('div', { class: 'empty' }, 'Noch keine Freigabe-Links. Über „🔗 Freigabe“ bei einem Stück, einer Mappe oder einem Ordner erstellen. Eine ganze Sammelmappe: links aufklappen, „Sammelmappe freigeben“.'));
  const left = (s) => (s.expires ? Math.ceil((new Date(s.expires.replace(' ', 'T') + 'Z') - Date.now()) / 86400000) : null);
  // hinter dem Titel: für wen (Name) und Bemerkung
  const forWho = (s) => [s.holder && !s.rgroup ? 'für ' + s.holder : '', s.note].filter(Boolean).join(' · ');
  const row = (s) => {
    const url = shareUrl(s.token);
    const d = left(s), expired = d !== null && d <= 0;
    // Titel antippen: das Freigegebene in der App öffnen (Mappe, Ordner, Stück; Sammelmappe: ihre erste Mappe)
    const open = s.gone ? null : () => {
      if (s.kind === 'list') setView({ type: 'list', id: String(s.ref) });
      else if (s.kind === 'folder') setView({ type: 'folder', id: s.ref });
      else if (s.kind === 'group') { grpOpen.add(s.ref); saveGrpOpen(); setView({ type: 'list', id: String(s.lists[0]) }); }
      else if (s.item) openDetail(s.item);
    };
    return h('div', { class: 'row', style: 'cursor:default' },
      h('div', { class: 'thumb' }, s.kind === 'list' ? '☰' : s.kind === 'group' ? '📂' : s.kind === 'folder' ? '📁' : '♫'),
      h('div', { class: 'r-main' },
        h('div', { class: 'r-title' },
          open ? h('a', { class: 'sh-open', href: '#', title: 'Ansehen, was freigegeben ist', onclick: (e) => { e.preventDefault(); open(); } }, s.title) : s.title,
          forWho(s) ? h('span', { class: 'muted', style: 'font-weight:normal' }, ' – ' + forWho(s)) : null),
        s.what ? h('div', { class: 'r-sub' + (s.gone ? ' sh-soon' : ''), title: s.what }, (s.kind === 'file' && !s.gone ? '📁 ' : '') + s.what) : null,
        h('div', { class: 'r-sub' }, h('span', { class: 'badge' }, s.kind === 'list' ? 'Mappe' : s.kind === 'group' ? 'Sammelmappe' : s.kind === 'folder' ? 'Ordner' : 'Datei'),
          h('span', { class: expired || (d !== null && d <= 7) ? 'sh-soon' : '' },
            expired ? 'abgelaufen' : d === null ? 'unbegrenzt' : d <= 7 ? (d === 1 ? 'läuft morgen ab' : `läuft in ${d} Tagen ab`) : 'gültig bis ' + fmtShareDate(s.expires)),
          h('span', {}, `${s.hits}× geöffnet`),
          s.voices && (s.kind === 'list' || s.kind === 'group') ? h('span', { class: 'badge', title: 'Zu jedem Stück gehen auch die Stimmen für andere Instrumente mit' }, '🎻 mit Stimmen') : null,
          s.pers ? h('span', { class: 'badge', title: 'Name, Bestellnummer und Zeitpunkt stehen auf jeder Seite' }, '🖋 personalisiert') : null,
          s.pers && s.orderno ? h('span', {}, 'Bestellung ' + s.orderno) : null,
          s.pers && s.pcode ? h('span', { title: 'Prüfcode dieser Freigabe – steht auch in den Noten' }, s.pcode) : null)),
      h('button', { class: 'btn sm', onclick: async () => { await navigator.clipboard.writeText(url); toast('Link kopiert'); } }, 'Kopieren'),
      h('button', { class: 'btn sm', title: 'Länger gültig machen – der Link bleibt derselbe, niemand braucht einen neuen', onclick: () => extendShare(s) }, expired ? '⏳ Wieder gültig machen' : '⏳ Verlängern'),
      expired ? null : h('button', { class: 'btn sm', title: 'Per E-Mail senden, Empfänger oder Gruppe eintragen', onclick: async () => { await recipientsDialog(s); showShares(); } },
        s.recipients?.length ? `✉ ${s.recipients.length}` : '✉ E-Mail'),
      h('button', { class: 'btn sm', title: 'Neuen Link erstellen – der bisherige funktioniert dann nicht mehr (z. B. wenn jemand die Gruppe verlassen hat)',
        onclick: async () => { await renewShare(s); showShares(); } }, '🔄 Neuer Link'),
      h('button', { class: 'btn sm', title: 'Ändern, für wen der Link ist, und die Bemerkung dazu', onclick: () => editShareNote(s) }, '✎ Für wen'),
      s.pers && !s.gone ? h('button', { class: 'btn sm', title: 'Neu dazugekommene Stücke ebenfalls personalisieren', onclick: async () => { await personalizeShare(s); showShares(); } }, '🖋 Personalisieren') : null,
      h('button', { class: 'btn sm danger', onclick: async () => { await api('share_delete', {}, { token: s.token }); showShares(); } }, 'Löschen'));
  };
  const out = [];
  // 1. Gruppen (z. B. der Chor)
  for (const g of groups) {
    const mine = list.filter((s) => s.rgroup === g.id);
    const active = mine.filter((s) => !(left(s) !== null && left(s) <= 0));
    out.push(h('div', { class: 'sh-head' },
      h('span', {}, `👥 ${g.name}`),
      h('span', { class: 'muted', title: g.members.map((r) => (r.n ? `${r.n} <${r.e}>` : r.e)).join('\n') }, g.members.length === 1 ? '1 Mitglied' : `${g.members.length} Mitglieder`),
      h('span', { class: 'sp' }),
      h('button', { class: 'btn sm', title: 'Mitglieder eintragen oder entfernen, Gruppe umbenennen', onclick: () => groupDialog(g, mine) }, '✎ Mitglieder'),
      active.length && g.members.length ? h('button', { class: 'btn sm', title: 'Eine E-Mail mit allen gültigen Links dieser Gruppe', onclick: () => openGroupMail(g, active, g.members) }, '✉ Alle Links senden') : null));
    if (mine.length) out.push(...mine.map(row));
    else out.push(h('p', { class: 'hint', style: 'margin:0 0 6px' }, 'Noch nichts für diese Gruppe freigegeben. Bei einer Freigabe „✉ E-Mail“ antippen und dort die Gruppe wählen.'));
  }
  // 2. einzelne Personen (eine Freigabe an mehrere steht bei jeder)
  const people = new Map();
  for (const s of list) if (!s.rgroup) for (const r of s.recipients || []) {
    const k = r.e.toLowerCase();
    if (!people.has(k)) people.set(k, { ...r, shares: [] });
    people.get(k).shares.push(s);
  }
  // nur ein Name eingetragen (ohne E-Mail): steht ebenfalls bei der Person
  for (const s of list) if (!s.rgroup && !(s.recipients || []).length && s.holder) {
    const k = [...people.keys()].find((x) => (people.get(x).n || '').toLowerCase() === s.holder.toLowerCase()) || 'n:' + s.holder.toLowerCase();
    if (!people.has(k)) people.set(k, { n: s.holder, e: '', shares: [] });
    people.get(k).shares.push(s);
  }
  for (const pr of [...people.values()].sort((x, y) => (x.n || x.e).localeCompare(y.n || y.e, 'de'))) {
    out.push(h('div', { class: 'sh-head' }, h('span', {}, `👤 ${pr.n || pr.e}`), pr.n && pr.e ? h('span', { class: 'muted' }, pr.e) : null));
    out.push(...pr.shares.map(row));
  }
  // 3. Links, bei denen niemand eingetragen ist
  const rest = list.filter((s) => !s.rgroup && !(s.recipients || []).length && !s.holder);
  if (rest.length) {
    if (out.length) out.push(h('div', { class: 'sh-head' }, h('span', {}, 'Ohne eingetragene Empfänger')));
    out.push(...rest.map(row));
  }
  $('results').replaceChildren(...out);
}

/** Freigabe länger gültig machen: der Link bleibt derselbe */
async function extendShare(s) {
  const days = await dialog((done) => [h('h3', {}, `„${s.title}“ verlängern`),
    h('p', { class: 'hint' }, (s.expires ? `Bisher gültig bis ${fmtShareDate(s.expires)}.` : 'Bisher unbegrenzt gültig.') + ' Der Link bleibt derselbe – niemand braucht einen neuen.'),
    h('div', { class: 'pick' },
      ...[[1, '1 Tag'], [2, '2 Tage'], [7, '7 Tage'], [30, '30 Tage'], [365, '1 Jahr']].map(([n, l]) => h('button', { class: 'btn', onclick: () => done(n) }, `Ab heute noch ${l}`)),
      h('button', { class: 'btn', onclick: () => done(0) }, 'Unbegrenzt')),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'))]);
  if (days === null || days === undefined) return;
  try {
    const r = await api('share_extend', {}, { token: s.token, days });
    toast(r.expires ? `Gültig bis ${fmtShareDate(r.expires)}` : 'Jetzt unbegrenzt gültig');
    showShares();
  } catch (e) { toast(e.message); }
}

// --------------------------------------------------------------- Empfänger-Gruppen (z. B. der Chor)
// Eine Gruppe hat feste Mitglieder (Name, E-Mail). Freigaben an die Gruppe stehen in der Übersicht zusammen.
// Verlässt jemand die Gruppe, werden alle Links der Gruppe erneuert und an die Verbleibenden geschickt.

/** Eingabezeilen Name + E-Mail (für Gruppen); liefert { el, rows, valid } */
function memberRows(start) {
  const rows = start.map((r) => ({ ...r }));
  if (!rows.length) rows.push({ n: '', e: '' });
  const box = h('div', { class: 'rcp-rows' });
  const valid = (r) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((r.e || '').trim());
  const draw = () => {
    box.replaceChildren(...rows.map((r, i) => h('div', { class: 'rcp-row' },
      h('input', { type: 'text', value: r.n || '', placeholder: 'Name', oninput: (e) => { r.n = e.target.value; } }),
      h('input', { type: 'email', value: r.e || '', placeholder: 'E-Mail-Adresse', oninput: (e) => { r.e = e.target.value; } }),
      h('button', { class: 'icon-btn', title: 'Entfernen', onclick: () => { rows.splice(i, 1); draw(); } }, '✕'))));
  };
  draw();
  const add = h('button', { class: 'btn sm', onclick: () => { rows.push({ n: '', e: '' }); draw(); box.lastChild?.querySelector('input')?.focus(); } }, '+ weitere Person');
  return { el: [box, add], rows, valid };
}

/** Gruppe anlegen oder ändern. shares: Freigaben der Gruppe (für „neue Links“, wenn jemand ausscheidet) */
async function groupDialog(g, shares = []) {
  const before = g ? g.members : [];
  const res = await dialog((done) => {
    const name = h('input', { type: 'text', maxlength: 60, value: g?.name || '', placeholder: 'Name der Gruppe, z. B. Kirchenchor' });
    const m = memberRows(before);
    const save = () => {
      if (!name.value.trim()) { name.focus(); return toast('Bitte einen Namen für die Gruppe angeben'); }
      done({ name: name.value.trim(), members: m.rows.filter(m.valid).map(({ n, e }) => ({ n: (n || '').trim(), e: e.trim() })) });
    };
    if (!g) setTimeout(() => name.focus(), 50);
    return [h('h3', {}, g ? `Gruppe „${g.name}“` : 'Neue Gruppe'),
      h('p', { class: 'hint' }, 'Wer gehört dazu? Die Adressen siehst nur du. Freigaben an die Gruppe gehen an alle, die hier stehen.'),
      name, ...m.el,
      h('div', { class: 'btns rcp-acts' },
        g ? h('button', { class: 'btn danger', style: 'margin-right:auto', onclick: () => done('delete') }, 'Gruppe löschen') : null,
        h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: save }, 'Speichern'))];
  });
  if (!res) return null;
  try {
    if (res === 'delete') {
      const ok = await dialog((done) => [h('h3', {}, `Gruppe „${g.name}“ löschen?`),
        h('p', {}, 'Die Freigaben und ihre Links bleiben bestehen. Die bisherigen Mitglieder bleiben bei jeder Freigabe als Empfänger eingetragen.'),
        h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
          h('button', { class: 'btn primary danger', onclick: () => done(true) }, 'Löschen'))]);
      if (!ok) return null;
      await api('share_group_delete', {}, { id: g.id });
      toast('Gruppe gelöscht');
      if (S.view.type === 'shares') showShares();
      return null;
    }
    const saved = await api('share_group_save', {}, { id: g?.id || 0, ...res });
    toast('Gruppe gespeichert');
    await groupFollowUp(saved, before, shares);
    if (S.view.type === 'shares') showShares();
    return saved;
  } catch (e) { toast(e.message, 5000); return null; }
}

/** Nach dem Ändern der Mitglieder: Ausgeschiedene aussperren (neue Links an alle) bzw. Neuen die Links schicken */
async function groupFollowUp(g, before, shares) {
  const has = (lst, r) => lst.some((x) => x.e.toLowerCase() === r.e.toLowerCase());
  const removed = before.filter((r) => !has(g.members, r));
  const fresh = g.members.filter((r) => !has(before, r));
  const active = shares.filter((s) => !s.expires || new Date(s.expires.replace(' ', 'T') + 'Z') > new Date());
  if (!active.length || (!removed.length && !fresh.length)) return;
  const nL = active.length === 1 ? 'die eine Freigabe' : `alle ${active.length} Freigaben`;
  const act = await dialog((done) => [h('h3', {}, removed.length ? 'Ausgeschieden – Links sperren?' : 'Neue Mitglieder'),
    removed.length ? h('p', {}, `Entfernt: ${removed.map((r) => r.n || r.e).join(', ')}. Die bisherigen Links funktionieren bei ihnen weiter, bis du sie erneuerst. Mit „Neue Links“ werden für ${nL} dieser Gruppe neue Links erstellt, die alten gesperrt und die neuen an alle Verbleibenden geschickt.`)
      : h('p', {}, `Neu dabei: ${fresh.map((r) => r.n || r.e).join(', ')}. Soll ${fresh.length === 1 ? 'die Person' : 'jede dieser Personen'} eine E-Mail mit den Links für ${nL} dieser Gruppe bekommen?`),
    h('div', { class: 'btns rcp-acts' },
      h('button', { class: 'btn', onclick: () => done(null) }, 'Später'),
      removed.length ? h('button', { class: 'btn primary', onclick: () => done('renew') }, `🔄 Neue Links an alle (${g.members.length})`)
        : h('button', { class: 'btn primary', onclick: () => done('fresh') }, `✉ An die Neuen senden (${fresh.length})`))]);
  if (act === 'renew') {
    const renewed = await api('share_group_renew', {}, { id: g.id });
    toast('Alte Links gesperrt, neue erstellt');
    if (g.members.length && renewed.length) openGroupMail(g, renewed, g.members);
  } else if (act === 'fresh') openGroupMail(g, active, fresh);
}

/** Eine E-Mail mit allen Links der Gruppe */
function openGroupMail(g, shares, recips) {
  const body = ['Servus,', '', `hier sind die Noten für „${g.name}“ aus meiner Notenmappe:`, '',
    ...shares.flatMap((s) => [s.title + (s.expires ? ` (gültig bis ${fmtShareDate(s.expires)})` : ''), shareUrl(s.token), '']),
    'Du brauchst dafür kein Konto und musst nichts installieren.', '', 'Viele Grüße'].join('\n');
  openMail(recips, 'Noten: ' + g.name, body);
}

/** Bemerkung einer Freigabe ändern (z. B. „für Franz“) */
async function editShareNote(s) {
  const res = await dialog((done) => {
    const ok = () => done({ note: inp.value.trim(), ...(who ? { holder: who.value.trim() } : {}) });
    // Freigabe an eine Gruppe: „für wen“ ist die Gruppe (ändern über „✉“)
    const who = s.rgroup || s.pers ? null : h('input', { type: 'text', maxlength: 100, value: s.holder || '', placeholder: 'Für wen? Name, z. B. Franz Huber', onkeydown: (e) => e.key === 'Enter' && ok() });
    const inp = h('input', { type: 'text', maxlength: 200, value: s.note || '', placeholder: 'Bemerkung, z. B. für die Probe am Freitag', onkeydown: (e) => e.key === 'Enter' && ok() });
    return [h('h3', {}, 'Für wen ist die Freigabe?'), h('p', { class: 'hint' }, s.title + ' – nur für dich sichtbar'), who, inp,
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: ok }, 'Speichern'))].filter(Boolean);
  });
  if (!res) return;
  try { await api('share_note', {}, { token: s.token, ...res }); showShares(); } catch (e) { toast(e.message); }
}

// --------------------------------------------------------------- Freigabe per E-Mail, Empfänger merken
// Die Mail schreibt dein eigenes Mailprogramm (mailto:), die App verschickt nichts selbst.
// Empfänger je Link werden gemerkt: wer die Gruppe verlässt, wird entfernt, und alle anderen bekommen einen neuen Link.
const shareUrl = (token) => new URL('share.html?t=' + token, location.href).href;
const fmtShareDate = (x) => new Date(x.replace(' ', 'T') + 'Z').toLocaleDateString('de-AT');

function shareMailText(s, url) {
  const what = s.kind === 'list' ? `die Mappe „${s.title}“` : s.kind === 'group' ? `die Sammelmappe „${s.title}“` : s.kind === 'folder' ? `der Ordner „${s.title}“` : `„${s.title}“`;
  return [
    'Servus,', '',
    `hier ist ${what} aus meiner Notenmappe:`, url, '',
    (s.kind === 'list' || s.kind === 'group') && s.voices ? 'Beim ersten Öffnen wählst du dein Instrument, dann siehst du jedes Stück mit deiner Stimme.' : null,
    'Du brauchst dafür kein Konto und musst nichts installieren.',
    s.expires ? `Der Link ist gültig bis ${fmtShareDate(s.expires)}.` : null,
    '', 'Viele Grüße',
  ].filter((x) => x !== null).join('\n');
}

/** Mailprogramm mit fertigem Text öffnen; mehrere Empfänger im BCC (keiner sieht die Adressen der anderen) */
function openShareMail(recips, s, url) {
  openMail(recips, 'Noten: ' + s.title, shareMailText(s, url));
}

function openMail(recips, subject, body) {
  // Trennzeichen: Outlook unter Windows will „;“, die meisten anderen Mailprogramme (iPhone, Android) „,“
  const sep = /Windows/i.test(navigator.userAgent) ? ';' : ',';
  const adr = recips.map((r) => encodeURIComponent(r.e)).join(sep);
  const q = [recips.length > 1 ? 'bcc=' + adr : '', 'subject=' + encodeURIComponent(subject),
    'body=' + encodeURIComponent(body)].filter(Boolean).join('&');
  location.href = 'mailto:' + (recips.length === 1 ? adr : '') + '?' + q;
  toast(recips.length ? 'Dein Mailprogramm öffnet sich – dort nur noch auf „Senden“ tippen.'
    : 'Dein Mailprogramm öffnet sich – dort Empfänger eintragen und senden.', 5000);
}

/** Empfänger eines Links verwalten und per E-Mail senden. s: { token, kind, title, expires, recipients } */
async function recipientsDialog(s) {
  let groups = [];
  try { groups = await api('share_groups'); } catch { /* ohne Gruppen weiter */ }
  let gid = s.rgroup || 0;                       // gewählte Gruppe (0 = einzelne Personen)
  const grp = () => groups.find((g) => g.id === gid);
  const before = s.rgroup ? [] : (s.recipients || []).map((r) => ({ ...r }));
  let rows = before.map((r) => ({ ...r, old: true }));
  let known = [];
  try {   // frühere Empfänger aus allen Freigaben als Vorschläge
    const m = new Map();
    for (const x of await api('shares')) for (const r of x.recipients || []) m.set(r.e.toLowerCase(), r);
    known = [...m.values()];
  } catch { /* nur Vorschläge */ }
  const res = await dialog((done) => {
    const box = h('div', { class: 'rcp-rows' });
    const acts = h('div', { class: 'btns rcp-acts' });
    const valid = (r) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test((r.e || '').trim());
    const draw = () => {
      box.replaceChildren(...rows.map((r, i) => h('div', { class: 'rcp-row' },
        h('input', { type: 'text', value: r.n || '', placeholder: 'Name', oninput: (e) => { r.n = e.target.value; } }),
        h('input', { type: 'email', value: r.e || '', placeholder: 'E-Mail-Adresse', list: 'dl-rcp',
          oninput: (e) => {
            r.e = e.target.value;
            const k = known.find((x) => x.e.toLowerCase() === r.e.trim().toLowerCase());
            if (k && !r.n) { r.n = k.n; e.target.previousSibling.value = k.n; }
            drawActs();
          } }),
        h('button', { class: 'icon-btn', title: r.old ? 'Hat den Link nicht mehr nötig (z. B. aus der Gruppe ausgetreten)' : 'Entfernen',
          onclick: () => { rows.splice(i, 1); draw(); } }, '✕'))));
      drawActs();
    };
    const drawActs = () => {
      const g = grp();
      single.hidden = !!g;
      gInfo.hidden = !g;
      if (g) {   // an eine Gruppe: Empfänger sind ihre Mitglieder
        gInfo.textContent = g.members.length ? `${g.members.length === 1 ? '1 Mitglied' : g.members.length + ' Mitglieder'}: ${g.members.map((r) => r.n || r.e).join(', ')}`
          : 'Diese Gruppe hat noch keine Mitglieder – unter „Freigaben“ bei der Gruppe „✎ Mitglieder“ antippen.';
        warn.hidden = true;
        return acts.replaceChildren(...[
          h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
          h('button', { class: 'btn', onclick: () => done({ how: 'gsave', g }) }, 'Nur speichern'),
          g.members.length ? h('button', { class: 'btn primary', onclick: () => done({ how: 'gall', g }) }, `✉ An die Gruppe senden (${g.members.length})`) : null,
        ].filter(Boolean));
      }
      const ok = rows.filter(valid);
      const fresh = ok.filter((r) => !r.old);
      const removed = before.filter((b) => !rows.some((r) => r.old && r.e === b.e));
      acts.replaceChildren(...[
        h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        before.length || ok.length ? h('button', { class: 'btn', onclick: () => done({ how: 'save', ok }) }, 'Nur speichern') : null,
        removed.length ? h('button', { class: 'btn primary', title: 'Der bisherige Link funktioniert dann nicht mehr',
          onclick: () => done({ how: 'renew', ok }) }, ok.length ? `🔄 Neuer Link an alle (${ok.length})` : '🔄 Neuer Link') : null,
        !removed.length && fresh.length && fresh.length < ok.length ? h('button', { class: 'btn', onclick: () => done({ how: 'new', ok, to: fresh }) }, `✉ Nur an neue (${fresh.length})`) : null,
        !removed.length && ok.length ? h('button', { class: 'btn primary', onclick: () => done({ how: 'all', ok, to: ok }) }, `✉ An alle senden (${ok.length})`) : null,
        !removed.length && !ok.length ? h('button', { class: 'btn primary', title: 'Empfänger wählst du dann im Mailprogramm', onclick: () => done({ how: 'blank', ok }) }, '✉ E-Mail schreiben') : null,
      ].filter(Boolean));
      warn.hidden = !removed.length;
      warn.textContent = `Entfernt: ${removed.map((r) => r.n || r.e).join(', ')}. Damit der Link bei ihnen nicht mehr geht, bekommen alle anderen einen neuen Link – der alte wird gesperrt.`;
    };
    const warn = h('p', { class: 'warn', hidden: true });
    if (!rows.length) rows.push({ n: s.holder || '', e: '' });
    const pick = h('select', { onchange: () => { gid = +pick.value; drawActs(); } },
      h('option', { value: 0 }, 'Einzelne Personen'), ...groups.map((g) => h('option', { value: g.id }, `👥 Gruppe: ${g.name}`)));
    pick.value = String(gid);
    const gInfo = h('p', { class: 'hint', hidden: true });
    const single = h('div', {});
    single.append(
      h('p', { class: 'hint' }, 'Freiwillig: Trägst du hier ein, wer den Link bekommt, merkt sich die App das. Verlässt jemand die Gruppe, entfernst du ihn mit ✕ und schickst allen anderen einen neuen Link. Ohne Eintrag wählst du die Empfänger einfach im Mailprogramm.'),
      box,
      h('datalist', { id: 'dl-rcp' }, ...known.map((k) => h('option', { value: k.e }, k.n))),
      h('button', { class: 'btn sm', onclick: () => { rows.push({ n: '', e: '' }); draw(); box.lastChild?.querySelector('input')?.focus(); } }, '+ weitere Person'));
    draw();
    return [
      h('h3', {}, `„${s.title}“ per E-Mail senden`),
      groups.length ? h('label', {}, 'Für wen?') : null,
      groups.length ? pick : null,
      gInfo,
      single,
      warn,
      h('p', { class: 'hint' }, 'Die Mail schreibt dein eigenes Mailprogramm. Bei mehreren Empfängern stehen sie im BCC und sehen die Adressen der anderen nicht.'),
      acts,
    ].filter(Boolean);
  });
  if (!res) return null;
  if (res.how === 'gsave' || res.how === 'gall') {
    try {
      Object.assign(s, await api('share_set_group', {}, { token: s.token, group: res.g.id }));
      if (res.how === 'gsave') toast(`Freigabe gehört jetzt zur Gruppe „${res.g.name}“`);
      else openShareMail(s.recipients, s, shareUrl(s.token));
    } catch (e) { toast(e.message); }
    return s;
  }
  const list = res.ok.map(({ n, e }) => ({ n: (n || '').trim(), e: e.trim() }));
  try {
    if (res.how === 'renew') {
      const r = await api('share_renew', {}, { token: s.token });
      Object.assign(s, { token: r.token, expires: r.expires });
      toast('Alter Link gesperrt, neuer Link erstellt');
    }
    if (res.how === 'blank') { openShareMail([], s, shareUrl(s.token)); return s; }
    const r = await api('share_recipients', {}, { token: s.token, recipients: list });
    s.recipients = r.recipients;
    s.rgroup = null;
    if (res.how === 'save') { toast('Empfänger gespeichert'); return s; }
    if (res.how === 'renew' && !r.recipients.length) { await linkDialog(s); return s; }   // niemand eingetragen: Link zum Weitergeben zeigen
    openShareMail(res.how === 'renew' ? r.recipients : res.to, s, shareUrl(s.token));
  } catch (e) { toast(e.message); }
  return s;
}

/** Link ohne Änderung der Empfänger erneuern (z. B. wenn er weitergegeben wurde) */
async function renewShare(s) {
  const n = (s.recipients || []).length;
  const ok = await dialog((done) => [h('h3', {}, 'Neuen Link erstellen?'),
    h('p', {}, `Der bisherige Link für „${s.title}“ funktioniert danach nicht mehr.` + (n ? ` Die ${n === 1 ? 'eingetragene Person bekommt' : n + ' eingetragenen Personen bekommen'} den neuen Link per E-Mail.` : '')),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
      h('button', { class: 'btn primary', onclick: () => done(true) }, n ? '🔄 Erneuern und senden' : '🔄 Erneuern'))].filter(Boolean));
  if (!ok) return;
  try {
    const r = await api('share_renew', {}, { token: s.token });
    toast('Alter Link gesperrt, neuer Link erstellt');
    const ns = { ...s, token: r.token, expires: r.expires, recipients: r.recipients };
    if (r.recipients.length) openShareMail(r.recipients, ns, shareUrl(r.token));
    else await linkDialog(ns);
  } catch (e) { toast(e.message); }
}

/** fertiger Link: kopieren, teilen (WhatsApp …) oder per E-Mail – Empfänger eintragen ist freiwillig */
async function linkDialog(s, existing = false) {
  const url = shareUrl(s.token);
  const n = (s.recipients || []).length;
  await dialog((done) => {
    const inp = h('input', { type: 'text', value: url, readonly: true, onclick: (e) => e.target.select() });
    return [h('h3', {}, 'Link zum Teilen'),
      existing ? h('p', { class: 'muted' }, 'Diesen Link gibt es schon – er wurde nicht neu erzeugt.') : null,
      inp,
      s.expires ? h('p', { class: 'hint' }, `Gültig bis ${fmtShareDate(s.expires)}.`) : h('p', { class: 'hint' }, 'Unbegrenzt gültig.'),
      h('div', { class: 'pick' },
        h('button', { class: 'btn primary', onclick: async () => { done(); await recipientsDialog(s); } }, n ? `✉ Per E-Mail senden (${n} eingetragen)` : '✉ Per E-Mail senden'),
        navigator.share ? h('button', { class: 'btn', onclick: async () => { try { await navigator.share({ title: s.title, url }); done(); } catch { /* abgebrochen */ } } }, '⤴ Teilen (WhatsApp, Signal …)') : null,
        h('button', { class: 'btn', onclick: async () => { await navigator.clipboard.writeText(url).catch(() => inp.select()); toast('Link kopiert'); done(); } }, '📋 Link kopieren')),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done() }, 'Schließen'))].filter(Boolean);
  });
}

// --------------------------------------------------------------- Hochladen
// Instrumente, die schon aus der Kategorie folgen (dann kein eigenes Abzeichen in der Zeile)
const CAT_INST_IMPLIED = { gs: ['Steirische'], gitarre: ['Gitarre'], texte: ['Gesang'], videos: ['Steirische'] };

async function startUpload(files = [], opts = {}) {
  if (!S.info?.can_upload) return toast('Du hast keine Berechtigung zum Hochladen – bitte den Verwalter fragen.');
  // in einer eigenen Mappe: dorthin vorbelegen
  if (opts.listId === undefined && S.view.type === 'list' && S.info.lists.some((l) => String(l.id) === String(S.view.id))) opts = { ...opts, listId: S.view.id };
  if (isDemo()) opts = { ...opts, note: 'Demo: Was du hochlädst, siehst nur du (und wem du es freigibst). Bis zu 30 MB, jede Nacht wird alles gelöscht. Bitte nur eigene oder freie Noten.' };
  const r = await uploadDialog(files, opts);
  if (!r) return;
  S.folders = null;
  await loadInfo();
  if (opts.after) return opts.after(r);
  if (r.listId) setView({ type: 'list', id: String(r.listId) });
  else if (r.folder) setView({ type: 'folder', id: r.folder });
  else if (S.view.type === 'uploads') refresh();
  else setView({ type: 'uploads' });
  if (r.items?.length === 1) openDetail(r.items[0]);
}

/** Komponist, Quelle, Rechte für viele Stücke auf einmal setzen (leer/„unverändert“ = nicht ändern) */
async function bulkInfoDialog(uids) {
  const I = S.info;
  const r = await dialog((done) => {
    const au = h('input', { type: 'text', placeholder: 'leer = nicht ändern', list: 'bk-author' });
    const so = h('input', { type: 'text', placeholder: 'leer = nicht ändern', list: 'bk-source' });
    const ri = h('select', {}, ...[['*', '– nicht ändern –'], ['frei', '✓ frei von Rechten Dritter'], ['geschuetzt', '© geschützt'], ['', '? ungeklärt']]
      .map(([v, l]) => h('option', { value: v }, l)));
    const clr = h('input', { type: 'checkbox' });
    return [h('h3', {}, `Angaben für ${uids.length} Stück${uids.length > 1 ? 'e' : ''}`),
      h('label', {}, 'Komponist / Autor'), au, h('datalist', { id: 'bk-author' }, ...Object.keys(I.authors || {}).map((x) => h('option', { value: x }))),
      h('label', {}, 'Quelle (z. B. Lehrer, Verlag)'), so, h('datalist', { id: 'bk-source' }, ...Object.keys(I.psources || {}).map((x) => h('option', { value: x }))),
      h('label', {}, 'Rechte Dritter'), ri,
      h('label', { class: 'up-opt' }, clr, ' leere Felder bei allen löschen (statt unverändert lassen)'),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => {
          const v = {};
          if (au.value.trim() || clr.checked) v.author = au.value.trim();
          if (so.value.trim() || clr.checked) v.source = so.value.trim();
          if (ri.value !== '*') v.rights = ri.value;
          done(v);
        } }, 'Für alle speichern'))];
  });
  if (!r || !Object.keys(r).length) return;
  try {
    const res = await api('pinfo_bulk', {}, { uids, ...r });
    toast(`${res.n} Stücke geändert`);
    S.picking = false;
    S.picked.clear();
    await loadInfo();
    S.view.type === 'list' ? showList() : refresh();
  } catch (e) { toast(e.message); }
}

async function deleteUpload(f) {
  const ok = await dialog((done) => [h('h3', {}, `„${f.title}“ löschen?`),
    h('p', {}, `Die Datei kommt in den Papierkorb (links unter „Weiteres“). Dort lässt sie sich ${trashDays()} Tage lang zurückholen, danach wird sie endgültig gelöscht.`),
    h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(false) }, 'Abbrechen'),
      h('button', { class: 'btn primary danger', onclick: () => done(true) }, 'Löschen'))]);
  if (!ok) return;
  await api('upload_delete', {}, { uid: f.uid });
  toast('In den Papierkorb gelegt');
  hideDetail();
  await loadInfo();
  refresh();
}

// --------------------------------------------------------------- Benutzer verwalten
function suggestPassword() {
  const w = ['Ziach', 'Walzer', 'Polka', 'Landler', 'Boarischer', 'Harmonika', 'Bassl', 'Griff', 'Steirer', 'Musikant', 'Zither',
    'Jodler', 'Almrausch', 'Wirtshaus', 'Tanzl', 'Geign', 'Klarinett', 'Dreier', 'Marsch', 'Schottisch'];
  const r = new Uint32Array(3);
  crypto.getRandomValues(r);
  return `${w[r[0] % w.length]}-${w[r[1] % w.length]}-${100 + (r[2] % 900)}`;
}

async function usersDialog() {
  let users;
  try { users = await api('users'); } catch (e) { return toast(e.message); }
  const rights = (u) => [u.owner ? 'Besitzer' : null, u.admin && !u.owner ? 'verwaltet Benutzer' : null,
    u.see_all && !u.owner ? 'sieht alle Mappen' : null, u.upload && !u.owner ? 'darf hochladen' : null].filter(Boolean).join(' · ') || 'normaler Zugang';
  const act = await dialog((done) => [
    h('h3', {}, '👥 Benutzer'),
    h('p', { class: 'hint' }, 'Alle Benutzer sehen und bearbeiten dieselbe Notensammlung. Favoriten, Bewertungen, Zuletzt geöffnet, Mappen und Freigaben hat jeder für sich.'),
    h('div', { class: 'pick' }, ...users.map((u) => h('button', { class: 'btn', disabled: u.owner, onclick: () => done(u) },
      (u.me ? '🙂 ' : '👤 ') + u.name, h('small', { style: 'margin-left:auto;opacity:.65' }, rights(u))))),
    h('div', { class: 'btns' },
      h('button', { class: 'btn', onclick: () => done(null) }, 'Schließen'),
      h('button', { class: 'btn primary', onclick: () => done('new') }, '+ Neuer Benutzer')),
  ]);
  if (!act) return;
  await userEditDialog(act === 'new' ? null : act);
  usersDialog();
}

async function userEditDialog(u) {
  const pw = u ? '' : suggestPassword();
  const r = await dialog((done) => {
    const name = h('input', { type: 'text', value: u?.name || '', placeholder: 'z. B. Anna.Huber', disabled: !!u, autocomplete: 'off' });
    const pass = h('input', { type: 'text', value: pw, placeholder: u ? 'leer lassen = Passwort bleibt' : '', autocomplete: 'off' });
    const admin = h('input', { type: 'checkbox', checked: !!u?.admin });
    const all = h('input', { type: 'checkbox', checked: !!u?.see_all });
    const upl = h('input', { type: 'checkbox', checked: !!u?.upload });
    return [
      h('h3', {}, u ? `Benutzer „${u.name}“` : 'Neuer Benutzer'),
      h('label', {}, 'Benutzername (zum Anmelden)'), name,
      h('label', {}, u ? 'Neues Passwort (optional)' : 'Passwort (Vorschlag – kannst du ändern)'),
      h('div', { class: 'up-nfrow' }, pass, h('button', { class: 'btn sm', onclick: () => { pass.value = suggestPassword(); } }, '🎲 neu')),
      h('label', { class: 'up-opt' }, admin, ' darf Benutzer anlegen und Rechte vergeben'),
      h('label', { class: 'up-opt' }, all, ' darf die Mappen der anderen sehen (nur ansehen)'),
      h('label', { class: 'up-opt' }, upl, ' darf Noten hochladen (und hochgeladene löschen)'),
      h('p', { class: 'hint' }, 'Benutzername und Passwort gibst du der Person selbst weiter (persönlich oder per Nachricht).'),
      h('div', { class: 'btns' },
        u && u.source === 'app' && !u.me ? h('button', { class: 'btn danger', style: 'margin-right:auto', onclick: () => done({ remove: true }) }, '🗑 Löschen') : null,
        h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => done({ name: name.value.trim(), password: pass.value.trim(), admin: admin.checked, see_all: all.checked, upload: upl.checked }) }, 'Speichern')),
    ].filter(Boolean);
  });
  if (!r) return;
  try {
    if (r.remove) {
      await api('user_delete', {}, { name: u.name });
      toast(`„${u.name}“ gelöscht`);
      return;
    }
    await api('user_save', {}, r);
    if (r.password) {
      await dialog((done) => [h('h3', {}, '✓ Gespeichert'),
        h('p', {}, 'Bitte weitergeben:'),
        h('pre', { class: 'creds' }, `Adresse:  ${location.origin}${location.pathname}\nBenutzer: ${r.name}\nPasswort: ${r.password}`),
        h('div', { class: 'btns' },
          navigator.clipboard ? h('button', { class: 'btn', onclick: () => navigator.clipboard.writeText(`${location.origin}${location.pathname}\nBenutzer: ${r.name}\nPasswort: ${r.password}`).then(() => toast('Kopiert')) }, '📋 Kopieren') : null,
          h('button', { class: 'btn primary', onclick: () => done(true) }, 'OK'))].filter(Boolean));
    } else toast('Gespeichert');
  } catch (e) { toast(e.message); }
}

/** Eintrag ohne Noten anlegen (it = null) oder bearbeiten/entfernen */
async function textItemDialog(it, L = S.listData?.list) {
  const r = await dialog((done) => {
    const t = h('input', { type: 'text', value: it?.title || '', placeholder: 'Titel, z. B. Kufsteinlied' });
    const n = h('textarea', { rows: 3, placeholder: 'Hinweis, z. B. „auswendig, in G-Dur, 2× Refrain“' }, it?.note || '');
    const save = () => t.value.trim() ? done({ title: t.value.trim(), note: n.value.trim() }) : t.focus();
    t.onkeydown = (e) => { if (e.key === 'Enter') save(); };
    return [h('h3', {}, it ? 'Eintrag ohne Noten' : 'Stück ohne Noten eintragen'),
      h('p', { class: 'hint' }, 'Für Stücke, zu denen es keine Noten gibt – erscheint in der Mappe und beim Durchblättern als Hinweis.'),
      h('label', {}, 'Titel'), t, h('label', {}, 'Hinweis (optional)'), n,
      h('div', { class: 'btns' },
        it ? h('button', { class: 'btn danger', style: 'margin-right:auto', onclick: () => done({ remove: true }) }, '🗑 Entfernen') : null,
        h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: save }, it ? 'Speichern' : 'Eintragen'))];
  });
  if (!r) return;
  if (r.remove) await api('list_remove', {}, { item: it.item });
  else if (it) await api('item_update', {}, { item: it.item, title: r.title, note: r.note });
  else await api('list_text_add', {}, { id: L.id, title: r.title, note: r.note });
  if (it && !r.remove) { it.title = r.title; it.note = r.note; }
  await loadInfo();
  if (S.view.type === 'list') showList();
  return r.remove ? null : r;
}

// --------------------------------------------------------------- Hefte: Stück auf der sichtbaren Seite
const headsCache = new Map();
function pageHeads(sha) {
  if (!headsCache.has(sha)) headsCache.set(sha, api('toc_get', { h: sha }).then((r) => r.heads || {}).catch(() => ({})));
  return headsCache.get(sha);
}
const partsCache = new Map();
const parentUid = (it) => String(it.parent || it.uid).split('#')[0];
function heftPartsOf(it) {
  const k = parentUid(it);
  if (!partsCache.has(k)) partsCache.set(k, api('parts', { uid: k }).catch(() => []));
  return partsCache.get(k);
}
const isHeft = (it) => it && it.kind === 'pdf' && (!!it.from || (it.pages || 1) > 3);

/** je sichtbarer Seite das Stück (Teil des Hefts); ohne Heft: das Stück selbst */
async function targetsFor(it, pages) {
  if (!isHeft(it)) return [{ page: pages[0], part: it }];
  const parts = await heftPartsOf(it);
  // mehrseitige Datei ohne Inhaltsverzeichnis: als Ganzes behandeln (Stücke können eingetragen werden)
  if (!parts.length && !it.from) return [{ page: pages[0], part: it, whole: true }];
  const out = [];
  for (const p of pages) {
    const part = parts.find((x) => x.from <= p && p <= (x.to || x.from)) || null;
    if (part && out.some((o) => o.part?.uid === part.uid)) continue;
    out.push({ page: p, part });
  }
  return out;
}

async function fillRateBar(bar, it, pages) {
  // Eintrag ohne Noten: nur bearbeiten
  if (it.kind === 'text') {
    bar.replaceChildren(h('div', { class: 'rb-row' }, h('span', { class: 'rb-t' }, it.title),
      h('button', { class: 'rb-add', onclick: async () => { const r = await textItemDialog(it); if (r) { $('vwTitle').textContent = it.title; fillRateBar(bar, it, pages); } } }, '✎ bearbeiten')),
      h('button', { class: 'rs-close', onclick: () => { bar.hidden = true; } }, '✕'));
    return;
  }
  const tg = await targetsFor(it, pages);
  // je sichtbarem Stück eine Maske: Titel, Bewertung, Kategorie, Instrument, Tanzart, Merkmale
  const rows = tg.map(({ page, part, whole }) => {
    if (!part) {
      return h('div', { class: 'rb-card' }, h('div', { class: 'rb-t' }, `Seite ${page}: noch kein Stück eingetragen`),
        h('button', { class: 'rb-add', onclick: async () => { await createPartDialog(it, page); fillRateBar(bar, it, pagesNow()); } }, '+ Stück eintragen'));
    }
    const onTitle = (v) => {
      part.title = v;
      if (part.uid === it.uid) { it.title = v; $('vwTitle').textContent = v; }
      partsCache.delete(parentUid(it));
      saveInline(part, part.uid === it.uid ? it : null);
    };
    const title = h('input', { class: 'rb-title', type: 'text', value: part.title, title: 'Titel ändern',
      onkeydown: (e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { e.target.value = part.title; e.target.blur(); } },
      onchange: (e) => { const v = e.target.value.trim(); if (v && v !== part.title) onTitle(v); else e.target.value = part.title; } });
    // Seite mitten in einem Stück (z. B. Inhaltsverzeichnis unvollständig): Stück hier teilen
    const sp = isHeft(it) && !whole && part.from ? pages.find((q) => q > part.from && q <= (part.to || part.from)) : null;
    const split = sp
      ? h('button', { class: 'rb-add', title: `„${part.title}“ endet dann auf Seite ${sp - 1}`,
        onclick: async () => { await createPartDialog(it, sp); fillRateBar(bar, it, pagesNow()); } }, `+ Ab Seite ${sp} beginnt ein anderes Stück`)
      : null;
    return h('div', { class: 'rb-card' },
      isHeft(it) && !whole ? h('div', { class: 'rb-page' }, `Seite ${part.from || page}${part.to > part.from ? '–' + part.to : ''}`) : null,
      title,
      h('div', { class: 'rb-rate' }, h('span', {}, 'Bewertung'), ratingNode(part.rating || 0, async (r) => {
        await rateItem(part, r, part.uid === it.uid ? it : null);
        if (part.uid === it.uid) it.rating = r;
      })),
      h('dl', { class: 'kv kv-edit rb-kv' }, ...inlineFields(part, part.uid === it.uid ? it : null)),
      split);
  });
  if (tg.length === 1 && tg[0].whole) rows.push(h('div', { class: 'rb-card' }, h('div', { class: 'rb-t' }, 'Mehrere Stücke in dieser Datei?'),
    h('button', { class: 'rb-add', onclick: async () => { await createPartDialog(it, pages[0]); fillRateBar(bar, it, pagesNow()); } }, `+ Stück ab Seite ${pages[0]} eintragen`)));
  bar.replaceChildren(h('div', { class: 'rb-head' }, h('b', {}, 'Bewerten & Angaben'), h('button', { class: 'rs-close', onclick: () => { bar.hidden = true; } }, '✕')),
    h('div', { class: 'rb-cards' + (rows.length > 1 ? ' two' : '') }, ...rows));
}

/** ✎ in der Notenansicht: im Heft das Stück der sichtbaren Seite bearbeiten (bzw. erst eintragen) */
async function editInViewer(it, pages) {
  const tg = await targetsFor(it, pages);
  let t = tg[0];
  if (tg.length > 1) {
    const pick = await dialog((done) => [h('h3', {}, 'Welches Stück bearbeiten?'),
      h('div', { class: 'pick' }, ...tg.map((x) => h('button', { class: 'btn', onclick: () => done(x) },
        `Seite ${x.page}: ` + (x.part ? x.part.title : '(noch kein Stück eingetragen)')))),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'))]);
    if (!pick) return null;
    t = pick;
  }
  if (!t.part) { await createPartDialog(it, t.page); return { part: true }; }
  const sp = !t.whole && t.part.from ? pages.find((q) => q > t.part.from && q <= (t.part.to || t.part.from)) : null;
  if (sp) {
    const how = await dialog((done) => [h('h3', {}, 'Was bearbeiten?'),
      h('div', { class: 'pick' },
        h('button', { class: 'btn', onclick: () => done('edit') }, `✎ Angaben von „${t.part.title}“`),
        h('button', { class: 'btn', onclick: () => done('split') }, `+ Ab Seite ${sp} beginnt ein anderes Stück`)),
      h('p', { class: 'hint' }, `„${t.part.title}“ geht laut Inhalt von Seite ${t.part.from} bis ${t.part.to}. Stimmt das nicht, hier das nächste Stück eintragen – „${t.part.title}“ endet dann auf Seite ${sp - 1}.`),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'))]);
    if (!how) return null;
    if (how === 'split') { await createPartDialog(it, sp); return { part: true }; }
  }
  if (t.whole) {
    const how = await dialog((done) => [h('h3', {}, 'Was bearbeiten?'),
      h('div', { class: 'pick' },
        h('button', { class: 'btn', onclick: () => done('file') }, '✎ Angaben der ganzen Datei'),
        h('button', { class: 'btn', onclick: () => done('part') }, `+ Einzelnes Stück ab Seite ${t.page} eintragen (Heft)`)),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'))]);
    if (!how) return null;
    if (how === 'part') { await createPartDialog(it, t.page); return { part: true }; }
  }
  const r = await editDialog(t.part, { quiet: true });
  partsCache.delete(parentUid(it));
  return r && (t.part.uid === it.uid ? r : { ...r, part: true });
}

/** neues Stück im Heft ab Seite `page` eintragen (eigenes Inhaltsverzeichnis wird ergänzt) */
async function createPartDialog(it, page) {
  const sha = it.sha1;
  let toc;
  try { toc = await api('toc_get', { h: sha }); } catch (e) { return toast(e.message); }
  const r = await dialog((done) => {
    const t = h('input', { type: 'text', value: (toc.heads?.[page] || '').slice(0, 80), placeholder: 'Titel des Stücks auf dieser Seite' });
    const p = h('input', { type: 'number', min: 1, max: toc.pages, value: page, style: 'width:90px' });
    const e = h('input', { type: 'number', min: 1, max: toc.pages, placeholder: 'optional', style: 'width:90px' });
    const dl = h('select', {}, h('option', { value: '' }, '– automatisch –'),
      ...['Walzer', 'Polka', 'Boarischer', 'Landler', 'Marsch', 'Plattler', 'Schottisch', 'Mazurka', 'Zwiefacher', 'Jodler', ...Object.keys(S.info.dances)]
        .filter((v, i, a) => a.indexOf(v) === i).map((x) => h('option', { value: x }, x)));
    return [h('h3', {}, `Stück im Heft „${toc.title}“ eintragen`),
      h('p', { class: 'hint' }, 'Danach kannst du es einzeln bewerten, korrigieren und in Mappen legen.'),
      h('label', {}, 'Titel'), t,
      h('div', { style: 'display:flex;gap:12px;flex-wrap:wrap' },
        h('div', {}, h('label', {}, 'ab Seite'), p), h('div', {}, h('label', {}, 'bis Seite'), e), h('div', { style: 'flex:1;min-width:140px' }, h('label', {}, 'Tanzart'), dl)),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'),
        h('button', { class: 'btn primary', onclick: () => t.value.trim() ? done({ t: t.value.trim(), p: +p.value, e: +e.value || 0, dance: dl.value }) : t.focus() }, 'Eintragen'))];
  });
  if (!r) return;
  const entries = (toc.entries || []).map((x) => ({ t: x.t, p: x.p, ...(x.e ? { e: x.e } : {}) }));
  entries.push({ t: r.t, p: r.p, ...(r.e > r.p ? { e: r.e } : {}) });
  try {
    await api('toc_save', {}, { h: sha, entries });
    partsCache.delete(parentUid(it));
    if (r.dance) {
      const parts = await heftPartsOf(it);
      const np = parts.find((x) => x.from === r.p && x.title === r.t);
      if (np) await api('override', {}, { uid: np.uid, title: r.t, dance: r.dance, tags: '' });
      partsCache.delete(parentUid(it));
    }
    toast(`„${r.t}“ eingetragen`);
  } catch (e) { toast(e.message); }
}

// --------------------------------------------------------------- Bewerten (1–5 Sterne)
/** Sterne zum Antippen; nochmal auf die gleiche Zahl = Bewertung löschen */
function ratingNode(value, onSet) {
  const box = h('span', { class: 'rating', role: 'group', title: 'Bewerten: 1 = schwach … 5 = beste Fassung' });
  const draw = (v) => box.replaceChildren(...[1, 2, 3, 4, 5].map((n) => h('button', {
    class: 'rs' + (n <= v ? ' on' : ''), 'aria-label': n + ' Sterne',
    onclick: async (e) => { e.stopPropagation(); const nv = n === v ? 0 : n; draw(nv); value = nv; await onSet(nv); },
  }, n <= v ? '★' : '☆')));
  draw(value);
  return box;
}

async function rateItem(f, r, also) {
  try {
    await api('rate', {}, { uid: f.uid, h: f.key || f.sha1, r });
    f.rating = r;
    if (also) also.rating = r;
    for (const x of S.items || []) if ((x.key || x.sha1) === (f.key || f.sha1)) x.rating = r;
    toast(r ? `Bewertet: ${'★'.repeat(r)}` : 'Bewertung gelöscht', 1200);
    if (!$('detail').hidden && S.detailItem) setTimeout(() => S.detailItem && !$('detail').hidden && openDetail(S.detailItem), 50);
    if (!$('viewer').hidden) return;
    S.view.type === 'list' ? renderList() : renderRows();
  } catch (e) { toast(e.message); }
}

// --------------------------------------------------------------- Stimmen eines Stücks
function voicesCard(f) {
  // Fassungen derselben Art (z. B. Griffschrift) zuerst; andere Arten (Noten, Text …) erst auf Klick
  const all = f.versions || [];
  const myCat = f.cat || f.src;
  // welche Arten zeigen? wie der Filter oben (Griffschrift, Liedtext, Noten …); ohne Filter: die Art dieses Stücks
  const cats = S.f.src.size ? new Set(S.f.src) : S.view.type === 'src' ? new Set([S.view.id]) : new Set([myCat]);
  const same = all.filter((v) => cats.has(v.cat || v.src));
  const other = all.filter((v) => !cats.has(v.cat || v.src));
  const showOther = S.showOtherVoices === f.uid;
  const vs = showOther ? [...same, ...other] : same;
  const byInst = {};
  for (const v of vs) (byInst[v.instrument || ''] ||= []).push(v);
  const has = [...new Set([f.instrument, ...vs.map((v) => v.instrument)])].filter(Boolean);
  return h('div', { class: 'card' },
    h('h3', {}, all.length ? `Stimmen & Fassungen (${vs.length + 1}${vs.length < all.length ? ` von ${all.length + 1}` : ''})` : 'Stimmen & Fassungen'),
    // alle (angezeigten) Fassungen in der Notenansicht durchblättern, vergleichen und bewerten
    f.url || vs.length ? h('button', { class: 'btn sm primary', style: 'margin:0 6px 6px 0', title: 'Mit ⏭ / ⏮ zwischen den Fassungen wechseln, mit ✎ ☆ bewerten', onclick: () => {
      const q = [f, ...vs].filter((x) => x.url).map((x) => ({ ...x, cmp: true }));   // cmp: Dateiname in der Infozeile zeigen
      openViewer(q, 0);
    } }, vs.length ? `📄 Fassungen vergleichen (${vs.length + 1})` : '📄 Ansehen & bewerten') : null,
    other.length ? h('button', { class: 'chip' + (showOther ? ' on' : ''), style: 'margin-bottom:6px', onclick: () => {
      S.showOtherVoices = showOther ? null : f.uid;
      openDetail(f);
    } }, showOther ? '✓ alle Arten anzeigen' : `auch als ${[...new Set(other.map((v) => v.label))].join(', ')} (${other.length}) anzeigen`) : null,
    h('div', { class: 'hint' }, 'Dieses Stück gibt es für: ', h('b', {}, has.join(', ') || f.label),
      vs.length ? '' : ' – noch keine weiteren Stimmen.'),
    vs.length ? h('ul', { class: 'linklist voices' },
      // dieses Stück selbst – mit seiner Bewertung, damit alle Fassungen vergleichbar untereinander stehen
      h('li', { class: 'v-self' },
        h('span', { class: 'badge k-' + (f.cat || f.src) }, f.instrument || f.label),
        h('span', { class: 'linkish', title: f.folder }, f.title + (f.heft ? ` (in ${f.heft}, S. ${f.from})` : '') + ' (dieses)'),
        h('span', { class: 'v-acts' }, ratingNode(f.rating || 0, (r) => rateItem(f, r, S.detailItem)))),
      ...vs.map((v) => h('li', {},
      h('span', { class: 'badge k-' + (v.cat || v.src) }, v.instrument || v.label),
      h('button', { class: 'linkish', onclick: () => openDetail(v), title: v.folder }, v.title + (v.heft ? ` (in ${v.heft}, S. ${v.from})` : '') + (v.variant ? ` · ${v.variant}` : '')),
      h('span', { class: 'v-acts' },
        ratingNode(v.rating || 0, (r) => rateItem(v, r)),
        v.url ? h('button', { class: 'btn sm', title: 'Öffnen', onclick: () => openViewer([v], 0) }, '▶') : null,
        h('button', { class: 'btn sm', title: 'Gehört nicht zu diesem Stück – trennen', onclick: async () => {
          await api('piece_unlink', {}, { uid: v.uid });
          toast('Getrennt');
          openDetail(f);
        } }, '✂'))))) : null,
    h('div', { style: 'display:flex;gap:6px;margin-top:8px;flex-wrap:wrap' },
      !S.info.can_upload ? null : h('button', { class: 'btn sm', title: 'Weitere Stimme (z. B. Gitarre, Geige) hochladen', onclick: () => startUpload([], {
        pieceUid: f.uid, heading: `Stimme zu „${f.title}“ hochladen`, cat: 'noten', instrument: '',
        after: () => openDetail(f),
      }) }, '⬆ Stimme hochladen'),
      h('button', { class: 'btn sm', title: 'Eine vorhandene Datei als Stimme dieses Stücks zuordnen', onclick: () => linkVoiceDialog(f) }, '🔗 Vorhandene zuordnen')));
}

/** Vorhandene Datei suchen und als Stimme zum Stück f legen */
async function linkVoiceDialog(f) {
  const pick = await dialog((done) => {
    const res = h('div', { class: 'pick link-pick' });
    const q = h('input', { type: 'search', value: f.title, placeholder: 'Titel suchen …' });
    const run = debounce(async () => {
      if (q.value.trim().length < 2) return res.replaceChildren();
      try {
        const r = await api('search', { q: q.value.trim(), limit: 40 });
        res.replaceChildren(...r.items.filter((x) => x.piece !== f.piece).map((x) => h('button', { class: 'btn', onclick: () => done(x) },
          h('span', { class: 'badge k-' + (x.cat || x.src) }, x.instrument || x.label), ' ', x.title,
          h('small', { style: 'margin-left:auto;opacity:.6;overflow:hidden;text-overflow:ellipsis' }, x.heft ? `📖 ${x.heft}` : x.folder))));
        if (!res.children.length) res.append(h('div', { class: 'hint' }, 'Nichts (Neues) gefunden.'));
      } catch (e) { res.replaceChildren(h('div', { class: 'hint' }, e.message)); }
    }, 250);
    q.addEventListener('input', run);
    setTimeout(run, 0);
    return [h('h3', {}, `Stimme zu „${f.title}“ zuordnen`),
      h('p', { class: 'hint' }, 'Z. B. die Gitarrengriffe oder den Text zu diesem Stück, wenn sie anders heißen und darum nicht automatisch verknüpft sind.'),
      q, res, h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Abbrechen'))];
  }, 'wide');
  if (!pick) return;
  await api('piece_link', {}, { uid: pick.uid, to: f.uid });
  toast(`„${pick.title}“ zugeordnet`);
  openDetail(f);
}


// --------------------------------------------------------------- Anmeldung
let loginPromise = null;
function loginDialog() {
  if (loginPromise) return loginPromise;
  loginPromise = (async () => {
    for (;;) {
      const cred = await dialog((done) => {
        const u = h('input', { type: 'text', placeholder: 'Benutzer', autocomplete: 'username' });
        const p = h('input', { type: 'password', placeholder: 'Passwort', autocomplete: 'current-password', onkeydown: (e) => e.key === 'Enter' && done([u.value, p.value]) });
        return [h('h3', {}, 'Anmelden'), u, p, h('div', { class: 'btns' }, h('button', { class: 'btn primary', onclick: () => done([u.value, p.value]) }, 'Anmelden'))];
      });
      if (!cred) continue;
      const r = await fetch('api.php?a=login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ user: cred[0], pass: cred[1] }) });
      if (r.ok) break;
      toast('Benutzer oder Passwort falsch');
    }
    loginPromise = null;
  })();
  return loginPromise;
}

boot().catch((e) => { console.error(e); showError(e); });


// --------------------------------------------------------------- Struktur-Ansicht (Baum nach Ordnern)
S.treeOpen = new Set(JSON.parse(localStorage.getItem('nm.treeOpen') || '[]'));
S.treeCache = {};
const saveTreeOpen = () => localStorage.setItem('nm.treeOpen', JSON.stringify([...S.treeOpen]));
const kindIcon = (it) => it.nparts ? '📖' : it.kind === 'video' ? '▶' : it.kind === 'audio' ? '♪' : it.kind === 'image' ? '🖼' : '🎼';

async function showTreeView() {
  if (!S.folders) { try { S.folders = await api('folders'); } catch (e) { return showError(e); } }
  $('viewTitle').textContent = 'Struktur';
  $('count').textContent = 'Ordner, Dateien und Stücke in Heften';
  $('filters').replaceChildren();
  $('viewActions').replaceChildren(
    h('button', { class: 'btn sm', onclick: () => { S.treeOpen.clear(); saveTreeOpen(); showTreeView(); } }, '⊟ Alles zuklappen'));
  const order = S.info.sources.map((s) => s.key);
  const roots = S.folders.filter((f) => f.depth === 0).sort((a, b) => order.indexOf(a.src) - order.indexOf(b.src));
  $('results').replaceChildren(h('div', { class: 'tree-view' }, ...roots.map((f) => folderNode(f, 0))));
}

function twisty(open, onToggle, show = true) {
  return h('button', { class: 'tw', 'aria-label': open ? 'zuklappen' : 'aufklappen', onclick: (e) => { e.stopPropagation(); onToggle(); } },
    show ? (open ? '▾' : '▸') : '');
}

function folderNode(f, depth) {
  const key = 'f:' + f.path;
  const node = h('div', { class: 'tnode' });
  const kids = h('div', { class: 'tkids' });
  const label = depth === 0 ? (S.info.sources.find((s) => s.key === f.src)?.label || f.name) : f.name;
  const toggle = () => {
    S.treeOpen.has(key) ? S.treeOpen.delete(key) : S.treeOpen.add(key);
    saveTreeOpen();
    draw();
  };
  const draw = async () => {
    const open = S.treeOpen.has(key);
    node.replaceChildren(
      h('div', { class: 'trow folder', style: `padding-left:${depth * 18 + 4}px`, onclick: toggle },
        twisty(open, toggle), h('span', { class: 'ti' }, depth === 0 ? keyIcon(f.src) : '📁'),
        h('span', { class: 'tt' }, label), h('span', { class: 'tn' }, f.n)),
      kids);
    kids.hidden = !open;
    if (!open) return;
    if (!S.treeCache[key]) {
      kids.replaceChildren(h('div', { class: 'trow muted', style: `padding-left:${depth * 18 + 40}px` }, 'Lädt …'));
      try { S.treeCache[key] = await api('folder_files', { folder: f.path }); } catch (e) { kids.replaceChildren(h('div', { class: 'trow muted' }, e.message)); return; }
    }
    const subs = S.folders.filter((x) => x.parent === f.path);
    kids.replaceChildren(...subs.map((x) => folderNode(x, depth + 1)), ...S.treeCache[key].map((it) => fileNode(it, depth + 1)));
  };
  draw();
  return node;
}

function fileNode(it, depth) {
  const key = 'h:' + it.uid;
  const node = h('div', { class: 'tnode' });
  const kids = h('div', { class: 'tkids' });
  const toggle = () => {
    if (!it.nparts) return;
    S.treeOpen.has(key) ? S.treeOpen.delete(key) : S.treeOpen.add(key);
    saveTreeOpen();
    draw();
  };
  const draw = async () => {
    const open = it.nparts && S.treeOpen.has(key);
    node.replaceChildren(
      h('div', { class: 'trow file' + (S.sel === it.uid ? ' sel' : ''), style: `padding-left:${depth * 18 + 4}px`, onclick: () => openDetail(it) },
        twisty(open, toggle, !!it.nparts), h('span', { class: 'ti' }, kindIcon(it)),
        h('span', { class: 'tt', title: it.linkedhere ? 'Liegt eigentlich in ' + it.folder : '' }, (it.linkedhere ? '↪ ' : '') + it.title),
        it.dance ? h('span', { class: 'badge' }, it.dance) : null,
        h('span', { class: 'tn' }, it.nparts ? `${it.nparts} Stücke` : it.pages > 1 ? `${it.pages} S.` : ''),
        it.url ? h('button', { class: 'btn sm tplay', title: 'Öffnen', onclick: (e) => { e.stopPropagation(); openViewer([it], 0); } }, '▶') : null),
      kids);
    kids.hidden = !open;
    if (!open) return;
    if (!S.treeCache[key]) {
      try { S.treeCache[key] = await api('parts', { uid: it.uid }); } catch (e) { kids.replaceChildren(h('div', { class: 'trow muted' }, e.message)); return; }
    }
    const parts = S.treeCache[key];
    kids.replaceChildren(...parts.map((p, i) => h('div', { class: 'trow part', style: `padding-left:${(depth + 1) * 18 + 22}px`, onclick: () => openDetail(p) },
      h('span', { class: 'pg' }, 'S. ' + p.from),
      h('span', { class: 'tt' }, p.title),
      p.dance ? h('span', { class: 'badge' }, p.dance) : null,
      h('button', { class: 'btn sm tplay', title: 'Ab hier ansehen', onclick: (e) => { e.stopPropagation(); openViewer(parts, i); } }, '▶'))));
  };
  draw();
  return node;
}
