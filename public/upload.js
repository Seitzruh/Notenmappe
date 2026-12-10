// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Notenmappe – Hochladen im Browser: Foto(s) oder PDF, Erkennung im Browser, Zuordnen zu Stück und Mappe.
// Alles läuft lokal im Browser (pdf.js) – keine Kosten, keine fremden Dienste.
import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.mjs', import.meta.url).href;

const DANCES = [
  ['Walzer', /walzer|waltz/], ['Polka', /polka/], ['Boarischer', /boarisch|bairisch/], ['Landler', /landler|ländler/],
  ['Marsch', /marsch/], ['Plattler', /plattler/], ['Schottisch', /schottisch/], ['Mazurka', /mazurka/],
  ['Galopp', /galopp/], ['Zwiefacher', /zwiefach/], ['Rheinländer', /rheinl(a|ä)nder/], ['Jodler', /jodler/],
];
const CAT_INSTRUMENT = { gs: 'Steirische', gitarre: 'Gitarre', texte: 'Gesang' };
const IMG_MAX = 2400;          // längste Seite der Fotos in Pixel
const THUMB_W = 360;
const VIDEO_MAX = 1280;          // längste Seite der Videos beim Verkleinern (720p)
const VIDEO_BITRATE = 2_000_000; // Bild-Datenrate der verkleinerten Videos (Bit/s)
const canShrink = typeof VideoEncoder !== 'undefined';   // Browser kann Videos verkleinern

let D = null;   // { api, dialog, h, toast, info, onDone }
export function initUpload(deps) { D = deps; }

const low = (s) => (s || '').toLowerCase();
const findDance = (s) => (DANCES.find(([, rx]) => rx.test(low(s))) || [''])[0];

/** Dateiname → lesbarer Titel ("0713 S Grueass_di_Gott (Polka).pdf" → "Grueass di Gott (Polka)") */
function titleFromName(name) {
  let t = name.replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ');
  t = t.replace(/^(img|dsc|pxl|photo|image|foto|scan|bild|screenshot|bildschirmfoto|whatsapp image)[\s_-]*[\d\s_.-]*(at)?[\d\s_.-]*$/i, '');
  t = t.replace(/^\d{2,5}\s+[A-Z]?\s+/, '').replace(/\s+/g, ' ').trim();
  return t;
}

// --------------------------------------------------------------- Bilder

/** Foto laden, verkleinern, optional „Scan-Look“ (Graustufen, Papier weiß) → { blob, w, h } */
async function prepareImage(file, scanLook) {
  const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
  const s = Math.min(1, IMG_MAX / Math.max(bmp.width, bmp.height));
  const w = Math.round(bmp.width * s), hh = Math.round(bmp.height * s);
  const c = OffscreenCanvasOr(w, hh);
  const ctx = c.getContext('2d');
  ctx.drawImage(bmp, 0, 0, w, hh);
  bmp.close?.();
  if (scanLook) {
    const img = ctx.getImageData(0, 0, w, hh);
    const d = img.data;
    // Helligkeitsverteilung → Weißpunkt (Papier) und Schwarzpunkt (Noten) bestimmen
    const hist = new Uint32Array(256);
    for (let i = 0; i < d.length; i += 16) hist[(d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0]++;
    const total = hist.reduce((a, b) => a + b, 0);
    const pct = (p) => { let acc = 0; for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= total * p) return v; } return 255; };
    const black = pct(0.02), white = Math.max(black + 30, pct(0.6));
    const lut = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, ((v - black) / (white - black)) ** 1.2 * 255));
    for (let i = 0; i < d.length; i += 4) {
      const y = lut[(d[i] * 299 + d[i + 1] * 587 + d[i + 2] * 114) / 1000 | 0];
      d[i] = d[i + 1] = d[i + 2] = y;
    }
    ctx.putImageData(img, 0, 0);
  }
  const blob = await canvasBlob(c, 'image/jpeg', 0.85);
  return { blob, w, h: hh, canvas: c };
}

function OffscreenCanvasOr(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}
const canvasBlob = (c, type, q) => new Promise((res) => c.toBlob(res, type, q));

async function thumbFromCanvas(src) {
  const s = THUMB_W / src.width;
  const c = OffscreenCanvasOr(THUMB_W, Math.round(src.height * s));
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, c.width, c.height);
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return canvasBlob(c, 'image/jpeg', 0.8);
}

/** Mehrere JPEGs → eine PDF (eine Seite je Foto, A4-Breite). Ohne Bibliothek. */
export async function jpegsToPdf(images) {
  const enc = new TextEncoder();
  const parts = [];
  const offsets = [];
  let pos = 0;
  const push = (x) => { const b = typeof x === 'string' ? enc.encode(x) : x; parts.push(b); pos += b.length; };
  const obj = (n, body) => { offsets[n] = pos; push(`${n} 0 obj\n`); body(); push('\nendobj\n'); };
  push('%PDF-1.4\n%\xC3\xA4\xC3\xB6\n');
  const n = images.length;
  const kids = images.map((_, i) => `${3 + i * 3} 0 R`).join(' ');
  obj(1, () => push('<< /Type /Catalog /Pages 2 0 R >>'));
  obj(2, () => push(`<< /Type /Pages /Kids [${kids}] /Count ${n} >>`));
  for (let i = 0; i < n; i++) {
    const im = images[i];
    const W = 595.28, H = +(W * im.h / im.w).toFixed(2);
    const pg = 3 + i * 3, ct = pg + 1, xo = pg + 2;
    const content = `q ${W} 0 0 ${H} 0 0 cm /Im0 Do Q`;
    const data = new Uint8Array(await im.blob.arrayBuffer());
    obj(pg, () => push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /XObject << /Im0 ${xo} 0 R >> >> /Contents ${ct} 0 R >>`));
    obj(ct, () => { push(`<< /Length ${content.length} >>\nstream\n${content}\nendstream`); });
    obj(xo, () => {
      push(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${data.length} >>\nstream\n`);
      push(data);
      push('\nendstream');
    });
  }
  const xref = pos;
  const count = 3 + n * 3;
  let x = `xref\n0 ${count}\n0000000000 65535 f \n`;
  for (let i = 1; i < count; i++) x += String(offsets[i]).padStart(10, '0') + ' 00000 n \n';
  push(x + `trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  return new Blob(parts, { type: 'application/pdf' });
}

// --------------------------------------------------------------- PDF auslesen

/** PDF: Seitenzahl, Text (erste Seiten), Titel-Vorschlag (größte Schrift oben), Vorschaubild */
async function analyzePdf(blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const task = pdfjsLib.getDocument({ data, isEvalSupported: false, enableScripting: false });
  const doc = await task.promise;
  const out = { pages: doc.numPages, text: '', title: '', thumb: null };
  try {
    const md = await doc.getMetadata();
    const t = (md?.info?.Title || '').replace(/^Microsoft (Word|PowerPoint) - /, '').replace(/\.(docx?|pdf|sib|mscz|musx?)$/i, '').trim();
    if (t && !/^(untitled|unbenannt|dokument\d*|document\d*|scan.*|img.*)$/i.test(t) && t.length < 80) out.title = t;
  } catch { /* ohne Metadaten */ }
  const texts = [];
  for (let i = 1; i <= Math.min(3, doc.numPages); i++) {
    const page = await doc.getPage(i);
    const tc = await page.getTextContent();
    const lines = new Map();
    for (const it of tc.items) {
      if (!it.str?.trim()) continue;
      const y = Math.round(it.transform[5]);
      const size = Math.abs(it.transform[3]);
      const l = lines.get(y) || { y, size: 0, s: '' };
      l.s += (l.s && !l.s.endsWith(' ') ? ' ' : '') + it.str;
      l.size = Math.max(l.size, size);
      lines.set(y, l);
    }
    const sorted = [...lines.values()].sort((a, b) => b.y - a.y);
    texts.push(sorted.map((l) => l.s).join('\n'));
    if (i === 1 && !out.title) {
      // größte Schrift in der oberen Seitenhälfte, die nach einem Titel aussieht
      const vp = page.getViewport({ scale: 1 });
      const cand = sorted.filter((l) => l.y > vp.height * 0.45 && /\p{L}{3}/u.test(l.s) && l.s.length <= 60
        && !/(©|copyright|seite|page|www\.|http|musik:|text:|satz:|arr\.|bearb)/i.test(l.s));
      cand.sort((a, b) => b.size - a.size);
      if (cand[0] && cand[0].size >= 13) out.title = cand[0].s.replace(/\s+/g, ' ').trim();
    }
    if (i === 1) {
      const vp = page.getViewport({ scale: THUMB_W / page.getViewport({ scale: 1 }).width });
      const c = OffscreenCanvasOr(Math.floor(vp.width), Math.floor(vp.height));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
      out.thumb = await canvasBlob(c, 'image/jpeg', 0.8);
      out.thumbUrl = URL.createObjectURL(out.thumb);
    }
  }
  out.text = texts.join('\n\n').slice(0, 20000);
  task.destroy();   // pdf.js v6: nur die Lade-Aufgabe hat destroy()
  return out;
}

/** Art (Kategorie) und Instrument aus Name/Text raten */
function guessKind(name, text) {
  const s = low(name + ' ' + text.slice(0, 3000));
  if (/griffschrift|steirisch|harmonika|ziach|diatonisch/.test(s)) return { cat: 'gs', instrument: 'Steirische' };
  if (/gitarre|guitar|akkorde|chords|capo|kapo|\btab\b/.test(s)) return { cat: 'gitarre', instrument: 'Gitarre' };
  for (const i of ['Geige', 'Violine', 'Klarinette', 'Trompete', 'Flügelhorn', 'Posaune', 'Tenorhorn', 'Tuba', 'Bass', 'Akkordeon', 'Hackbrett', 'Harfe', 'Zither', 'Klavier', 'Flöte', 'Saxophon']) {
    if (s.includes(low(i))) return { cat: 'noten', instrument: i === 'Violine' ? 'Geige' : i };
  }
  // viel Fließtext, wenige Akkord-/Notenzeichen → Liedtext
  const words = text.split(/\s+/).filter((w) => /^\p{L}{3,}$/u.test(w)).length;
  if (words > 80 && /\n.*\n.*\n/.test(text)) return { cat: 'texte', instrument: 'Gesang' };
  return null;
}

// --------------------------------------------------------------- Texterkennung (OCR) im Browser
// Tesseract.js liegt in vendor/tesseract (kostenlos, läuft offline, nichts verlässt das Gerät).
let ocrWorker = null;
let ocrQueue = Promise.resolve();
async function getOcr() {
  if (!ocrWorker) {
    ocrWorker = (async () => {
      const base = new URL('./vendor/tesseract/', import.meta.url).href;
      const T = await import('./vendor/tesseract/tesseract.esm.min.js');
      const createWorker = T.createWorker || T.default?.createWorker;
      return createWorker('deu', 1, {
        workerPath: base + 'worker.min.js', corePath: base, langPath: base + 'lang', gzip: false,
        cacheMethod: 'none', workerBlobURL: false,
      });
    })();
  }
  return ocrWorker;
}
/** Text und Titel-Vorschlag (größte Zeile im oberen Teil) aus einem Bild/Canvas – eins nach dem anderen */
function ocrImage(canvas) {
  const job = ocrQueue.then(async () => {
    const w = await getOcr();
    const { data } = await w.recognize(canvas, {}, { text: true, blocks: true });
    const lines = [];
    for (const b of data.blocks || []) for (const p of b.paragraphs || []) for (const l of p.lines || []) lines.push(l);
    const H = canvas.height;
    const cand = lines.filter((l) => l.bbox.y0 < H * 0.4 && l.confidence > 55 && /\p{L}{3}/u.test(l.text)
      && l.text.trim().length <= 60 && !/(©|copyright|www\.|http|musik:|text:|satz:|arr\.|bearb)/i.test(l.text))
      .sort((a, b) => (b.bbox.y1 - b.bbox.y0) - (a.bbox.y1 - a.bbox.y0));
    let title = cand[0] ? cand[0].text.replace(/[|_~«»"]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
    title = title.replace(/(\s+[^\s]{1,2})+$/u, '').replace(/^([^\s]{1,2}\s+)+/u, '').trim();   // Erkennungsreste am Rand
    return { text: (data.text || '').trim(), title };
  });
  ocrQueue = job.catch(() => {});
  return job;
}
/** erste PDF-Seite als Bild (für Scans ohne Text) */
async function pdfPageCanvas(blob, width = 1600) {
  const task = pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const vp = page.getViewport({ scale: width / page.getViewport({ scale: 1 }).width });
    const c = OffscreenCanvasOr(Math.floor(vp.width), Math.floor(vp.height));
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    await page.render({ canvas: c, canvasContext: ctx, viewport: vp }).promise;
    return c;
  } finally { task.destroy(); }
}

const TAG_RULES = [
  ['Weihnachten', /weihnacht|advent|christkind|krippe|stille nacht|hirten|herberg|bethlehem|tannenbaum|nikolaus|heilige nacht/],
  ['Hochzeit', /hochzeit|braut/],
  ['Böhmisch', /böhm|bohm|egerl[aä]nd|moldau/],
  ['Kirche', /messe|marienlied|halleluja|ave maria|kirche/],
  ['Jodler', /jodler|jodl/],
];
/** automatische Suchbegriffe aus Titel, Text und Ordner */
function autoTags(title, text, folder) {
  const s = low(title + ' ' + folder + ' ' + (text || '').slice(0, 4000));
  const out = TAG_RULES.filter(([, rx]) => rx.test(s)).map(([t]) => t);
  const words = (text || '').split(/\s+/).filter((w) => /^\p{L}{3,}$/u.test(w)).length;
  if (words > 60) out.push('Lied');
  const m = (text || '').match(/(?:musik|melodie|komponist|komp\.|weise)\s*[:\-]\s*([A-ZÄÖÜ][\p{L}.\- ]{2,30})/u);
  if (m) out.push(m[1].trim());
  return [...new Set(out)];
}
const genericTitle = (t) => !t || t.length < 3 || /^[\d\s_.-]+$/.test(t);

// --------------------------------------------------------------- Dialog

/**
 * Hochladen-Dialog. files: optional schon gewählte Dateien (Ziehen & Ablegen, Teilen).
 * opts.listId: Mappe vorbelegen; opts.pieceUid: als weitere Stimme zu diesem Stück
 */
export async function uploadDialog(files = [], opts = {}) {
  const { h, api, toast } = D;
  const info = D.info();
  const cats = (info.upload_cats || info.sources.filter((s) => !s.alias)).map((s) => ({ ...s }));
  const videoCat = cats.find((c) => c.key === 'videos')?.key;
  const last = JSON.parse(localStorage.getItem('nm.up.last') || '{}');
  const state = {
    entries: [],          // { files:[File], kind, title, cat, instrument, dance, tags, pieceUid, cands, status, analysis }
    // Mappe nur vorbelegen, wenn gerade eine offen ist – nicht die vom letzten Hochladen (sonst landet alles dort)
    listId: opts.listId ?? '',
    // gilt für alle Dateien: Kategorie, Ordner darunter, Tanzart, Suchbegriffe
    cat: (opts.folder || '').split('/')[0] || opts.cat || last.cat || 'gs',
    // Ordner vom letzten Mal nur, wenn es dieselbe Kategorie ist
    folder: opts.folder ? opts.folder.split('/').slice(1).join('/')
      : (opts.listId || (opts.cat && opts.cat !== last.cat) ? '' : (last.folder ?? '')),
    dance: '',
    tags: '',
    author: '', source: last.source ?? '', rights: last.rights ?? '',   // Komponist, Quelle, Rechte Dritter
    groupPhotos: last.groupPhotos ?? false,
    private: last.private ?? false,    // 🔒 nur für mich (und den Besitzer)
    scanLook: last.scanLook ?? true,
    busy: false,
  };

  return D.dialog((done) => {
    const box = h('div', { class: 'up-entries' });
    const drop = h('div', { class: 'up-drop' });
    const status = h('div', { class: 'up-status' });
    const pickFiles = h('input', { type: 'file', multiple: true, accept: 'application/pdf,image/*,audio/*,video/*', hidden: true, onchange: (e) => addFiles([...e.target.files]) });
    const takePhoto = h('input', { type: 'file', accept: 'image/*', capture: 'environment', multiple: true, hidden: true, onchange: (e) => addFiles([...e.target.files]) });
    const listSel = h('select', {},
      h('option', { value: '' }, '– keine Mappe –'),
      ...info.lists.filter((l) => !l.grp).map((l) => h('option', { value: l.id, selected: String(l.id) === String(state.listId) }, '☰ ' + l.name)),
      // Mappen in Sammelmappen gruppiert
      ...[...new Set(info.lists.map((l) => l.grp).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'de')).map((g) =>
        h('optgroup', { label: '📁 ' + g }, ...info.lists.filter((l) => l.grp === g)
          .map((l) => h('option', { value: l.id, selected: String(l.id) === String(state.listId) }, '☰ ' + l.name)))),
      h('option', { value: 'new' }, '+ neue Mappe …'));
    listSel.onchange = async () => {
      if (listSel.value === 'new') {
        const name = prompt('Name der neuen Mappe (z. B. Tanzlmusik 05.12.)');
        if (name?.trim()) {
          const r = await api('list_create', {}, { name: name.trim() });
          info.lists = r.lists;
          listSel.insertBefore(h('option', { value: r.id }, '☰ ' + name.trim()), listSel.lastChild);
          listSel.value = String(r.id);
        } else listSel.value = '';
      }
      state.listId = listSel.value;
    };
    const go = h('button', { class: 'btn primary', onclick: () => startUpload() }, 'Hochladen');

    // --- Vorgaben für alle Dateien
    // Ordner: aus vorhandenen wählen (eingerückt nach Ebene), daneben „+ Unterordner“ im gewählten Ordner
    let allFolders = [];
    const catLabel = () => cats.find((c) => c.key === state.cat)?.label || state.cat;
    const gPath = h('div', { class: 'up-path' });
    const showPath = () => { gPath.textContent = '→ ' + [catLabel(), ...(state.folder ? state.folder.split('/') : [])].join(' › '); };
    const gFolder = h('select', { onchange: (ev) => { state.folder = ev.target.value; showPath(); refreshAuto(); } });
    const fillFolders = () => {
      const subs = allFolders.filter((f) => f.path.startsWith(state.cat + '/')).map((f) => f.path.slice(state.cat.length + 1));
      if (state.folder && !subs.includes(state.folder)) subs.push(state.folder);
      subs.sort((a, b) => a.localeCompare(b, 'de', { sensitivity: 'base' }));
      gFolder.replaceChildren(
        h('option', { value: '', selected: !state.folder }, `(direkt in ${catLabel()})`),
        ...subs.map((sp) => {
          const segs = sp.split('/');
          return h('option', { value: sp, selected: sp === state.folder }, '\u00a0\u00a0\u00a0'.repeat(segs.length - 1) + '📁 ' + segs[segs.length - 1]);
        }));
      showPath();
    };
    api('folders').then((r) => { allFolders = r; fillFolders(); }).catch(() => fillFolders());
    const newName = h('input', { type: 'text', placeholder: 'Name des neuen Ordners', onkeydown: (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); makeFolder(); } } });
    const newWhere = h('span', { class: 'hint' });
    const newRow = h('div', { class: 'up-newfolder', hidden: true },
      newWhere, h('div', { class: 'up-nfrow' }, newName,
        h('button', { class: 'btn sm primary', onclick: () => makeFolder() }, 'Anlegen'),
        h('button', { class: 'btn sm', onclick: () => { newRow.hidden = true; } }, 'Abbrechen')));
    // dieselbe Eingabezeile für „+ Unterordner“ und „+ neuer Hauptordner“ (oberste Ebene = Kategorie/Filter)
    let newTop = false;
    const openNew = (top) => {
      newTop = top;
      newWhere.textContent = top
        ? 'Neuer Hauptordner (oberste Ebene). Achtung: Ein Hauptordner wird zugleich ein neuer Suchbegriff/Filter – er erscheint links und bei der Suche neben Griffschrift, Noten … Für Lieder einer Art (z. B. Walzer) besser einen Unterordner anlegen.'
        : 'Neuer Unterordner in: ' + [catLabel(), ...(state.folder ? state.folder.split('/') : [])].join(' › ');
      newName.placeholder = top ? 'Name des Hauptordners, z. B. Bläser' : 'Name des neuen Ordners';
      newRow.hidden = false;
      newName.value = '';
      newName.focus();
    };
    const newBtn = h('button', { class: 'btn sm', title: 'Neuen Unterordner im gewählten Ordner anlegen', onclick: () => openNew(false) }, '+ Unterordner');
    async function makeFolder() {
      const name = newName.value.replace(/\//g, ' ').trim();
      if (!name) return newName.focus();
      try {
        if (newTop) {
          const r = await api('vfolder_create', {}, { path: name });
          if (!cats.some((c) => c.key === r.path)) {
            cats.push({ key: r.path, label: r.path });
            gCat.insertBefore(h('option', { value: r.path }, r.path), gCat.lastChild);
          }
          state.cat = r.path; state.folder = '';
          gCat.value = r.path;
          toast(`Hauptordner „${r.path}“ angelegt – neuer Suchbegriff/Filter`);
        } else {
          const sub = clean((state.folder ? state.folder + '/' : '') + name);
          const r = await api('vfolder_create', {}, { path: state.cat + '/' + sub });
          if (!allFolders.some((f) => f.path === r.path)) allFolders.push({ path: r.path });
          state.folder = r.path.slice(state.cat.length + 1);
        }
      } catch (err) {
        toast(err.message);
        return;
      }
      newRow.hidden = true;
      fillFolders();
      if (newTop) draw(); else refreshAuto();
    }
    const gCat = h('select', { onchange: (ev) => {
      if (ev.target.value === '+new') { ev.target.value = state.cat; openNew(true); return; }
      state.cat = ev.target.value; state.folder = ''; newRow.hidden = true; fillFolders();
      for (const e of state.entries) if (!e.touched.inst && CAT_INSTRUMENT[state.cat]) e.instrument = CAT_INSTRUMENT[state.cat];
      draw();
    } }, ...cats.map((c) => h('option', { value: c.key, selected: c.key === state.cat }, c.label)),
      h('option', { value: '+new' }, '+ neuer Hauptordner …'));
    const allDances = [...new Set(Object.keys(info.dances).concat(DANCES.map(([d]) => d)))];
    const gDance = h('select', { onchange: (ev) => { state.dance = ev.target.value; draw(); } },
      h('option', { value: '' }, 'automatisch erkennen'), ...allDances.map((d) => h('option', { value: d }, d)));
    const gTags = h('input', { type: 'text', placeholder: 'z. B. Frühschoppen, Hochzeit', oninput: (ev) => { state.tags = ev.target.value; } });
    const globalBox = h('div', { class: 'up-global' },
      h('div', { class: 'up-gtitle' }, 'Gilt für alle Dateien'),
      h('div', { class: 'hint up-group' }, 'Bitte gruppiert hochladen: Alle Dateien eines Durchgangs landen im selben Hauptordner und Ordner, mit denselben Angaben. Griffschrift und Noten also nicht gleichzeitig, sondern nacheinander hochladen – je Durchgang nur Dateien, die zusammengehören (z. B. alle Griffschrift-Walzer).'),
      h('div', { class: 'up-grid' },
        h('label', {}, 'Hauptordner', gCat),
        h('label', {}, 'Ordner', h('div', { class: 'up-frow' }, gFolder, newBtn)),
        h('label', {}, 'Tanzart', gDance),
        h('label', {}, 'Suchbegriffe', gTags),
        h('label', {}, 'Komponist / Autor', h('input', { type: 'text', placeholder: 'z. B. trad., C. M. Ziehrer', oninput: (ev) => { state.author = ev.target.value; } })),
        h('label', { title: 'Wer die Stücke umgesetzt/bearbeitet hat oder woher sie stammen' }, 'Quelle',
          h('input', { type: 'text', value: state.source, placeholder: 'z. B. Lehrer, Verlag, Heft', oninput: (ev) => { state.source = ev.target.value; } })),
        h('label', {}, 'Rechte Dritter', h('select', { onchange: (ev) => { state.rights = ev.target.value; } },
          ...[['', '? ungeklärt'], ['frei', '✓ frei von Rechten Dritter'], ['geschuetzt', '© geschützt']]
            .map(([v, l]) => h('option', { value: v, selected: v === state.rights }, l))))),
      info.auth ? h('label', { class: 'up-opt up-private', title: 'Andere Benutzer (z. B. Freunde mit eigenem Zugang) sehen diese Stücke nicht. Freigabe-Links gehen trotzdem.' },
        h('input', { type: 'checkbox', checked: state.private, onchange: (ev) => { state.private = ev.target.checked; } }),
        info.owner ? ' 🔒 Privat – nur ich sehe diese Stücke' : ' 🔒 Privat – nur ich und der Besitzer sehen diese Stücke') : null,
      gPath,
      newRow);
    const help = h('details', { class: 'up-help' },
      h('summary', {}, 'ⓘ So funktioniert das Hochladen'),
      h('ol', {},
        h('li', {}, 'Oben Hauptordner und Ordner wählen, z. B. Griffschrift › Walzer. Fehlt der Ordner, mit „+ Unterordner“ im gewählten Ordner anlegen. Ein neuer Hauptordner („+ neuer Hauptordner …“ im Feld Hauptordner) wird zugleich ein neuer Suchbegriff/Filter.'),
        h('li', {}, 'Dateien wählen oder Fotos aufnehmen – gern viele auf einmal (PDF, JPG, PNG), aber nur solche, die zusammengehören. Griffschrift und Noten nacheinander in getrennten Durchgängen hochladen.'),
        h('li', {}, 'Die App liest selbst aus, was geht: Titel, Text (bei Fotos und Scans per Texterkennung), Tanzart, Suchbegriffe wie „Weihnachten“ oder „Lied“. Das läuft nur auf deinem Gerät.'),
        h('li', {}, 'Kurz die Titel prüfen. Tanzart und Suchbegriffe oben gelten für alle, je Stück kannst du ergänzen.'),
        h('li', {}, 'Gibt es das Stück schon (z. B. als Gitarrenstimme), wird es angezeigt – dann als weitere Stimme dazulegen.')),
      h('div', { class: 'hint' }, 'Tipp: Mehrere Fotos von einem Stück → „mehrere Fotos = ein Stück“ anhaken. Videos werden vor dem Hochladen auf 720p verkleinert – dabei die Seite offen lassen.'));
    function refreshAuto() {
      for (const e of state.entries) if (e.analysis && !e.analysis.busy && !e.touched.tags) e.tags = autoTags(e.title, e.text, state.folder).join(', ');
      draw(true);
    }
    const groupBox = h('label', { class: 'up-opt' }, h('input', { type: 'checkbox', checked: state.groupPhotos, onchange: (e) => { state.groupPhotos = e.target.checked; regroup(); } }), ' mehrere Fotos = ein Stück (Seiten)');
    const scanBox = h('label', { class: 'up-opt' }, h('input', { type: 'checkbox', checked: state.scanLook, onchange: (e) => { state.scanLook = e.target.checked; } }), ' Fotos aufhellen (Scan-Look)');

    let pending = [];   // alle gewählten Dateien in Reihenfolge
    async function addFiles(fs) {
      const max = info.upload_total_max || 500 * 1048576;
      const tooBig = fs.filter((f) => f.size > max && !(isVideo(f) && canShrink));   // Videos werden erst verkleinert
      if (tooBig.length) {
        toast(`Zu groß (höchstens ${Math.round(max / 1048576)} MB): ` + tooBig.map((f) => `${f.name} (${Math.round(f.size / 1048576)} MB)`).join(', ')
          + (tooBig.some(isVideo) ? ' – Tipp: Video in Chrome oder Edge hochladen, die verkleinern es vorher' : ''), 7000);
      }
      const odd = fs.filter((f) => !tooBig.includes(f) && !isVideo(f) && !(/^(application\/pdf|image\/|audio\/)/.test(f.type) || /\.(pdf|jpe?g|png|webp|heic|mp3|m4a)$/i.test(f.name)));
      if (odd.length) toast('Nicht unterstützt: ' + odd.map((f) => f.name).join(', ') + ' (PDF, Foto, Audio, Video)', 5000);
      fs = fs.filter((f) => !tooBig.includes(f) && !odd.includes(f));
      if (!fs.length) return null;
      // nur Videos gewählt und Kategorie noch nicht angepasst → Lernvideo vorschlagen
      if (videoCat && fs.every(isVideo) && !state.entries.length && state.cat !== videoCat && !opts.folder) {
        state.cat = videoCat; state.folder = ''; gCat.value = videoCat; fillFolders();
      }
      pending.push(...fs);
      regroup();
    }
    function regroup() {
      const old = new Map(state.entries.map((e) => [e.files.map((f) => f.name + f.size).join('|'), e]));
      const imgs = pending.filter((f) => f.type.startsWith('image/'));
      const others = pending.filter((f) => !f.type.startsWith('image/'));
      const groups = [...others.map((f) => [f]), ...(state.groupPhotos && imgs.length ? [imgs] : imgs.map((f) => [f]))];
      state.entries = groups.map((g) => old.get(g.map((f) => f.name + f.size).join('|')) || newEntry(g));
      draw();
      state.entries.filter((e) => !e.analysis).forEach((e) => { e.ready = analyze(e); });
    }
    function newEntry(fs) {
      const f = fs[0];
      const kind = f.type.startsWith('image/') ? 'image' : f.type === 'application/pdf' || /\.pdf$/i.test(f.name) ? 'pdf'
        : isVideo(f) ? 'video' : 'audio';
      const title = titleFromName(f.name);
      return {
        files: fs, kind, title, cat: state.cat, instrument: opts.instrument ?? CAT_INSTRUMENT[state.cat] ?? last.instrument ?? '',
        dance: findDance(title), tags: '', pieceUid: opts.pieceUid || '', cands: null, status: '', analysis: null, touched: {},
      };
    }
    async function analyze(e) {
      e.analysis = { busy: true };
      draw();
      try {
        if (e.kind === 'pdf') {
          const a = await analyzePdf(e.files[0]);
          e.analysis = a;
          e.pages = a.pages;
          e.text = a.text;
          e.thumb = a.thumb;
          e.thumbUrl = a.thumbUrl;
          if (a.title && !e.touched.title && genericTitle(e.title)) e.title = a.title.length > 3 ? a.title : e.title;
          if ((a.text || '').replace(/\s+/g, '').length < 30) {   // Scan ohne Text → Texterkennung
            e.msg = 'Texterkennung …';
            draw(true);
            const o = await ocrImage(await pdfPageCanvas(e.files[0]));
            e.text = o.text;
            if (!e.touched.title && genericTitle(e.title) && o.title) e.title = o.title;
            e.ocr = true;
          }
        } else if (e.kind === 'image') {
          // Vorschau aus dem ersten Foto (Aufbereitung passiert beim Hochladen)
          const p = await prepareImage(e.files[0], true);
          e.thumb = await thumbFromCanvas(p.canvas);
          e.thumbUrl = URL.createObjectURL(e.thumb);
          e.pages = e.files.length;
          e.analysis = { busy: true };
          e.msg = 'Texterkennung …';
          draw(true);
          const texts = [];
          for (const [k, f] of e.files.entries()) {
            const c = k === 0 ? p.canvas : (await prepareImage(f, true)).canvas;
            const o = await ocrImage(c);
            texts.push(o.text);
            if (k === 0 && !e.touched.title && genericTitle(e.title) && o.title) e.title = o.title;
          }
          e.text = texts.join('\n\n').slice(0, 20000);
          e.ocr = true;
          e.analysis = {};
        } else if (e.kind === 'video') {
          try {
            const c = await videoFrame(e.files[0]);
            e.thumb = await thumbFromCanvas(c);
            e.thumbUrl = URL.createObjectURL(e.thumb);
          } catch { /* Vorschau ist nur Beiwerk – z. B. HEVC am PC nicht abspielbar */ }
          e.msg = `${Math.round(e.files[0].size / 1048576)} MB` + (canShrink ? ' – wird beim Hochladen verkleinert' : '');
          e.analysis = {};
        } else {
          e.analysis = {};
        }
        if (!e.touched.title && (!e.title || /^\d+$/.test(e.title))) e.title = '';
        const g = guessKind(e.files.map((f) => f.name).join(' ') + ' ' + e.title, e.text || '');
        if (g && !e.touched.inst && !opts.instrument && g.cat === state.cat) e.instrument = g.instrument;
        if (!e.touched.dance) e.dance = findDance(e.title + ' ' + (e.text || '').slice(0, 500)) || e.dance;
        if (!e.touched.tags) e.tags = autoTags(e.title, e.text, state.folder).join(', ');
        e.msg = e.ocr ? (e.text ? '✓ Text erkannt' : 'kein Text erkannt') : e.kind === 'video' ? e.msg : '';
      } catch (err) {
        e.analysis = { error: err.message };
        e.msg = '';
      }
      await findCandidates(e);
      draw();
    }
    async function findCandidates(e) {
      if (opts.pieceUid || !e.title || e.title.length < 3) { e.cands = []; return; }
      try {
        const r = await api('search', { q: e.title, in: 'title', limit: 30 });
        // je Stück nur einmal, mit den vorhandenen Stimmen
        const by = new Map();
        for (const it of r.items) {
          const k = it.piece;
          if (!by.has(k)) by.set(k, { uid: it.uid, title: it.title, piece: k, labels: new Set() });
          by.get(k).labels.add(it.instrument || it.label);
        }
        e.cands = [...by.values()].slice(0, 5);
      } catch { e.cands = []; }
    }

    function entryNode(e, i) {
      const th = h('div', { class: 'up-thumb' }, e.thumbUrl ? h('img', { src: e.thumbUrl, alt: '' })
        : h('span', {}, e.analysis?.busy ? '…' : e.kind === 'audio' ? '♪' : e.kind === 'video' ? '▶' : '?'));
      const t = h('input', { type: 'text', value: e.title, placeholder: 'Titel des Stücks', oninput: (ev) => { e.title = ev.target.value; e.touched.title = 1; candSoon(e); } });
      const inst = h('select', { title: 'Instrument / Stimme', onchange: (ev) => { e.instrument = ev.target.value; e.touched.inst = 1; } },
        h('option', { value: '' }, 'alle / Melodie'),
        ...info.instruments.map((x) => h('option', { value: x, selected: x === e.instrument }, x)));
      const dances = [...new Set(Object.keys(info.dances).concat(DANCES.map(([d]) => d)))];
      const effDance = e.touched.dance ? e.dance : (state.dance || e.dance);
      const dance = h('select', { title: 'Tanzart', onchange: (ev) => { e.dance = ev.target.value; e.touched.dance = 1; } },
        h('option', { value: '' }, '– Tanzart –'), ...dances.map((d) => h('option', { value: d, selected: d === effDance }, d)));
      const tags = h('input', { type: 'text', value: e.tags, placeholder: 'Suchbegriffe für dieses Stück (automatisch vorgeschlagen)', oninput: (ev) => { e.tags = ev.target.value; e.touched.tags = 1; } });
      const cands = e.cands?.length ? h('div', { class: 'up-cands' },
        h('div', { class: 'hint' }, 'Gibt es das Stück schon? Dann als weitere Stimme dazulegen:'),
        h('label', { class: 'up-cand' }, h('input', { type: 'radio', name: 'pc' + i, checked: !e.pieceUid, onchange: () => { e.pieceUid = ''; } }), ' neues Stück'),
        ...e.cands.map((c) => h('label', { class: 'up-cand' },
          h('input', { type: 'radio', name: 'pc' + i, checked: e.pieceUid === c.uid, onchange: () => { e.pieceUid = c.uid; } }),
          ' ', h('b', {}, c.title), h('small', {}, ' – hat: ' + [...c.labels].filter(Boolean).join(', ')))))
        : opts.pieceUid ? h('div', { class: 'hint' }, '→ wird als weitere Stimme zum gewählten Stück gelegt') : null;
      return h('div', { class: 'up-entry' + (e.status === 'ok' ? ' ok' : e.status === 'err' ? ' err' : '') },
        th,
        h('div', { class: 'up-form' },
          h('div', { class: 'up-files' }, e.ocr ? '🔍 ' : '', e.files.length > 1 ? `${e.files.length} Fotos → eine PDF mit ${e.files.length} Seiten` : e.files[0].name,
            e.pages > 1 && e.kind === 'pdf' ? ` · ${e.pages} Seiten` : '', e.analysis?.error ? ' · (nicht lesbar: ' + e.analysis.error + ')' : ''),
          t,
          h('div', { class: 'up-row' }, inst, dance),
          tags,
          cands,
          e.msg ? h('div', { class: 'up-msg' }, e.msg) : null),
        h('button', { class: 'icon-btn', title: 'Entfernen', onclick: () => { pending = pending.filter((f) => !e.files.includes(f)); regroup(); } }, '✕'));
    }
    const candTimers = new WeakMap();
    function candSoon(e) {
      clearTimeout(candTimers.get(e));
      candTimers.set(e, setTimeout(async () => { await findCandidates(e); draw(true); }, 600));
    }
    function draw(keepFocus = false) {
      const active = document.activeElement;
      const at = keepFocus && active && box.contains(active) ? [...box.querySelectorAll('input,select')].indexOf(active) : -1;
      const sel = at >= 0 ? [active.selectionStart, active.selectionEnd] : null;
      box.replaceChildren(...state.entries.map(entryNode));
      if (at >= 0) {
        const el = box.querySelectorAll('input,select')[at];
        el?.focus();
        if (sel && el?.setSelectionRange) el.setSelectionRange(...sel);
      }
      const n = state.entries.length;
      drop.hidden = false;
      drop.classList.toggle('small', n > 0);
      go.disabled = !n || state.busy;
      const busy = state.entries.filter((e) => e.analysis?.busy).length;
      go.textContent = (n > 1 ? `${n} Stücke hochladen` : 'Hochladen') + (busy ? ` (Erkennung läuft: ${busy})` : '');
      const imgs = pending.filter((f) => f.type.startsWith('image/')).length;
      groupBox.hidden = imgs < 2;
      scanBox.hidden = imgs < 1;
    }

    async function startUpload() {
      if (state.busy) return;
      state.busy = true;
      draw();
      const listId = state.listId && state.listId !== 'new' ? +state.listId : null;
      const folder = clean(state.cat + '/' + state.folder);
      localStorage.setItem('nm.up.last', JSON.stringify({
        cat: state.cat, folder: state.folder, instrument: state.entries[0]?.instrument, listId: state.listId,
        scanLook: state.scanLook, groupPhotos: state.groupPhotos, source: state.source, rights: state.rights, private: state.private,
      }));
      let ok = 0, dup = 0;
      const items = [];
      for (const e of state.entries) {
        if (e.status === 'ok') continue;
        // erst fertig auslesen (Titel, Texterkennung), dann hochladen
        if (e.analysis?.busy || e.ready) {
          if (e.analysis?.busy) { e.msg = 'wartet auf Texterkennung …'; draw(); }
          await e.ready;
        }
        try {
          e.msg = 'wird vorbereitet …';
          draw();
          let file = e.files[0], name = file.name, pages = e.pages || 1, text = e.text || '';
          if (e.kind === 'image') {
            const imgs = [];
            for (const f of e.files) imgs.push(await prepareImage(f, state.scanLook));
            if (imgs.length > 1) {
              file = await jpegsToPdf(imgs);
              name = (e.title || 'Fotos').replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.pdf';
            } else {
              file = imgs[0].blob;
              name = (e.title || titleFromName(name) || 'Foto').replace(/[\\/:*?"<>|]+/g, ' ').trim() + '.jpg';
              e.thumb = await thumbFromCanvas(imgs[0].canvas);
            }
            pages = imgs.length;
          }
          if (e.kind === 'video') {
            let shown = -1;
            const small = await shrinkVideo(file, (p) => {
              const pc = Math.round(p * 100);
              if (pc !== shown) { shown = pc; e.msg = `wird verkleinert … ${pc} % (Seite offen lassen)`; draw(); }
            });
            if (small) {
              e.shrunk = ` (verkleinert von ${mb(file.size)} auf ${mb(small.size)})`;
              file = small;
              name = name.replace(/\.[^.]+$/, '') + '.mp4';
            } else if (file.size > (info.upload_total_max || 500 * 1048576)) {
              throw new Error(`Video zu groß (${mb(file.size)}) und ließ sich hier nicht verkleinern – in Chrome oder Edge versuchen`);
            }
          }
          const meta = JSON.stringify({
            name, title: e.title.trim(), cat: state.cat, folder, instrument: e.instrument,
            dance: e.touched.dance ? e.dance : (state.dance || e.dance),
            tags: [...new Set((state.tags + ',' + e.tags).split(',').map((x) => x.trim()).filter(Boolean))].join(', '),
            text, pages, piece_uid: e.pieceUid || null, list_id: listId,
            author: state.author.trim(), source: state.source.trim(), rights: state.rights, private: state.private,
          });
          const progress = (p) => { e.msg = `lädt hoch … ${Math.round(p * 100)} %`; draw(); };
          let r;
          const perRequest = (info.upload_max || 8 * 1048576) - 512 * 1024;   // Platz für Formulardaten
          if (file.size + (e.thumb?.size || 0) <= perRequest) {
            const fd = new FormData();
            fd.append('file', file, name);
            if (e.thumb) fd.append('thumb', e.thumb, 'thumb.jpg');
            fd.append('meta', meta);
            r = await xhrUpload(fd, progress);
          } else {
            r = await chunkedUpload(file, name, meta, e.thumb, Math.max(1048576, Math.min(8 * 1048576, perRequest - (e.thumb?.size || 0))), progress);
          }
          e.status = 'ok';
          e.msg = r.exists ? '✓ war schon vorhanden' + (r.linked ? ' – wird jetzt auch in diesem Ordner gezeigt' : '') + (r.added ? ' – in die Mappe gelegt' : '') : '✓ hochgeladen' + (e.shrunk || '');
          r.exists ? dup++ : ok++;
          items.push(r.item);
        } catch (err) {
          e.status = 'err';
          e.msg = '⚠ ' + err.message;
        }
        draw();
      }
      state.busy = false;
      draw();
      if (state.entries.every((e) => e.status === 'ok')) {
        toast(`${ok} hochgeladen` + (dup ? `, ${dup} waren schon da` : ''), 3000);
        done({ items, listId, folder });
      }
    }

    // Ziehen & Ablegen in den Dialog
    drop.addEventListener('dragover', (ev) => { ev.preventDefault(); drop.classList.add('over'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('over'));
    drop.addEventListener('drop', (ev) => { ev.preventDefault(); drop.classList.remove('over'); addFiles([...ev.dataTransfer.files]); });
    drop.append(
      h('div', { class: 'up-big' },
        h('button', { class: 'btn primary', onclick: () => takePhoto.click() }, '📷 Foto aufnehmen'),
        h('button', { class: 'btn', onclick: () => pickFiles.click() }, '📄 Datei wählen (PDF, Bild …)')),
      h('div', { class: 'hint' }, 'oder Dateien hierher ziehen · mehrere Fotos ergeben ein mehrseitiges Stück'),
      pickFiles, takePhoto);
    if (files.length) setTimeout(() => addFiles(files), 0);
    setTimeout(draw, 0);
    return [
      h('h3', {}, opts.heading || 'Noten hochladen'),
      opts.note ? h('p', { class: 'hint' }, opts.note) : null,
      help,
      globalBox,
      drop,
      h('div', { class: 'up-opts' }, groupBox, scanBox),
      box,
      status,
      h('div', { class: 'up-foot' },
        h('label', {}, 'In Mappe: ', listSel),
        h('div', { class: 'btns' },
          h('button', { class: 'btn', onclick: () => done(null) }, 'Schließen'),
          go)),
    ];
  }, 'wide upload');
}

const clean = (p) => p.split('/').map((x) => x.trim()).filter(Boolean).join('/');

const isVideo = (f) => f.type.startsWith('video/') || /\.(mp4|mov|m4v|webm)$/i.test(f.name);

const mb = (n) => n >= 1073741824 ? (n / 1073741824).toFixed(1).replace('.', ',') + ' GB' : Math.max(1, Math.round(n / 1048576)) + ' MB';

/**
 * Video im Browser auf 720p (H.264/AAC, MP4) verkleinern – mit Mediabunny über WebCodecs, nichts geht an fremde Dienste.
 * Gibt die kleinere Datei zurück oder null (Browser kann es nicht, Video ist schon klein, Fehler) → dann Original.
 */
async function shrinkVideo(file, onProgress) {
  if (!canShrink) return null;
  let input = null, wake = null;
  try {
    const M = await import('./vendor/mediabunny/mediabunny.min.mjs');
    input = new M.Input({ source: new M.BlobSource(file), formats: M.ALL_FORMATS });
    const vt = await input.getPrimaryVideoTrack();
    if (!vt) return null;
    const dw = vt.displayWidth, dh = vt.displayHeight, dur = await input.computeDuration();
    const s = Math.min(1, VIDEO_MAX / Math.max(dw, dh));
    if (s === 1 && dur > 0 && file.size * 8 / dur < VIDEO_BITRATE * 1.5) return null;   // schon klein genug
    const even = (x) => Math.max(2, Math.round(x / 2) * 2);
    const width = even(dw * s), height = even(dh * s);
    if (!(await M.canEncodeVideo('avc', { width, height, bitrate: VIDEO_BITRATE }))) return null;
    const output = new M.Output({ format: new M.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new M.BufferTarget() });
    const conv = await M.Conversion.init({
      input, output, tracks: 'primary', showWarnings: false,
      video: { width, height, fit: 'contain', codec: 'avc', bitrate: VIDEO_BITRATE },
      audio: { codec: 'aac' },   // AAC vom Handy wird nur kopiert
    });
    // ohne Ton wäre ein Lernvideo wertlos → lieber das Original
    if (!conv.isValid || conv.discardedTracks.some((d) => d.reason !== 'discarded_by_user')) return null;
    if (navigator.wakeLock) wake = await navigator.wakeLock.request('screen').catch(() => null);   // Bildschirm nicht abschalten
    conv.onProgress = (p) => onProgress(p);
    await conv.execute();
    const blob = new Blob([output.target.buffer], { type: 'video/mp4' });
    return blob.size < file.size * 0.9 ? blob : null;
  } catch (err) {
    console.warn('Video verkleinern nicht möglich:', err);
    return null;
  } finally {
    wake?.release().catch(() => {});
    input?.dispose();
  }
}

/** Ein Standbild (nach ca. 1 s) aus einem Video als Canvas – für die Vorschau */
function videoFrame(file) {
  return new Promise((resolve, reject) => {
    const v = document.createElement('video');
    const url = URL.createObjectURL(file);
    const end = (fn, x) => { URL.revokeObjectURL(url); fn(x); };
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
    const t = setTimeout(() => end(reject, new Error('Zeit')), 15000);
    v.onerror = () => { clearTimeout(t); end(reject, new Error('nicht abspielbar')); };
    v.onloadedmetadata = () => { v.currentTime = Math.min(1, (v.duration || 2) / 2); };
    v.onseeked = () => {
      clearTimeout(t);
      const c = document.createElement('canvas');
      c.width = v.videoWidth; c.height = v.videoHeight;
      c.getContext('2d').drawImage(v, 0, 0);
      end(resolve, c);
    };
  });
}

/** Große Datei in Stücken senden (jedes Stück unter der PHP-Grenze des Webspace); das letzte trägt Angaben und Vorschau */
async function chunkedUpload(file, name, meta, thumb, chunkSize, onProgress) {
  const token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  const total = Math.ceil(file.size / chunkSize);
  let r;
  for (let i = 0; i < total; i++) {
    const fd = new FormData();
    fd.append('token', token); fd.append('index', i); fd.append('total', total); fd.append('size', file.size);
    fd.append('chunk', file.slice(i * chunkSize, Math.min(file.size, (i + 1) * chunkSize)), 'chunk');
    if (i === total - 1) { fd.append('meta', meta); if (thumb) fd.append('thumb', thumb, 'thumb.jpg'); }
    for (let attempt = 1; ; attempt++) {   // kurze Netzaussetzer: Stück nochmal senden
      try {
        r = await xhrUpload(fd, (p) => onProgress((i + p) / total), 'upload_chunk');
        break;
      } catch (err) {
        if (attempt >= 3 || /Berechtigung|zu groß|anmelden|neu starten/.test(err.message)) throw err;
        await new Promise((ok) => setTimeout(ok, 2000 * attempt));
      }
    }
  }
  return r;
}

function xhrUpload(fd, onProgress, action = 'upload') {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    x.open('POST', 'api.php?a=' + action);
    x.upload.onprogress = (ev) => ev.lengthComputable && onProgress(ev.loaded / ev.total);
    x.onload = () => {
      let d = {};
      try { d = JSON.parse(x.responseText); } catch { d = { error: 'Antwort unlesbar (' + x.status + ')' }; }
      if (x.status === 401) return reject(new Error('Bitte erst anmelden'));
      if (x.status !== 200 || d.error) return reject(new Error(d.error || 'Fehler ' + x.status));
      resolve(d);
    };
    x.onerror = () => reject(new Error('Keine Verbindung'));
    x.send(fd);
  });
}
