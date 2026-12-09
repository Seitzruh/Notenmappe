// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Personalisierte Freigabe: schreibt im Browser dessen, der freigibt, Name, Bestellnummer und Zeitpunkt
// auf jede Seite (PDF mit pdf-lib, Bilder über ein Canvas) und lädt die Kopie hoch. Das Original bleibt unberührt.

let PL = null;
const lib = async () => (PL ??= await import('./vendor/pdf-lib/pdf-lib.esm.min.js'));

const CHUNK = 2 * 1024 * 1024;   // klein genug für die Upload-Grenze einfacher Webspaces

/** Texte für eine Freigabe: quer über die Seite (big), Zeile am Rand (line), Kennung (code) */
function texts(s) {
  const when = s.pat ? new Date(s.pat.replace(' ', 'T') + 'Z') : new Date();
  const date = when.toLocaleDateString('de-AT', { day: '2-digit', month: '2-digit', year: 'numeric' })
    + ', ' + when.toLocaleTimeString('de-AT', { hour: '2-digit', minute: '2-digit' });
  const order = s.orderno ? 'Bestellung ' + s.orderno : '';
  return {
    big: [s.pname, order].filter(Boolean).join(' · '),
    line: [s.pname ? 'Für ' + s.pname : '', order, date].filter(Boolean).join(' · '),
    code: s.pcode || '',
  };
}

/** PDF: jede Seite bekommt den blassen Schriftzug quer und die Zeile am unteren Rand */
async function stampPdf(bytes, t, pages = null) {
  const { PDFDocument, StandardFonts, rgb, degrees } = await lib();
  let doc = await PDFDocument.load(bytes);   // kennwortgeschützte PDFs lösen hier einen Fehler aus
  if (pages) {   // nur einzelne Stücke aus einem Heft: nur diese Seiten übernehmen, der Rest geht nicht mit
    const part = await PDFDocument.create();
    const idx = pages.map((p) => p - 1).filter((i) => i >= 0 && i < doc.getPageCount());
    for (const pg of await part.copyPages(doc, idx)) part.addPage(pg);
    if (doc.getTitle()) part.setTitle(doc.getTitle());
    doc = part;
  }
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  // die Standardschrift kennt nur westeuropäische Zeichen: alles andere vereinfachen
  const known = new Set(font.getCharacterSet());
  const safe = (x) => [...String(x)].map((ch) => {
    if (known.has(ch.codePointAt(0))) return ch;
    const base = ch.normalize('NFD').replace(/[̀-ͯ]/g, '');
    return base && [...base].every((b) => known.has(b.codePointAt(0))) ? base : '?';
  }).join('');
  const big = safe(t.big), line = safe(t.line), code = safe(t.code);
  doc.getPages().forEach((page, pi) => {
    const box = page.getCropBox();
    const a = ((page.getRotation().angle % 360) + 360) % 360;   // gedrehte Seiten: so schreiben, wie man sie sieht
    const w = box.width, h = box.height;
    const W = a % 180 ? h : w, H = a % 180 ? w : h;
    const put = (text, vx, vy, size, theta, f, color, opacity) => {
      const [px, py] = a === 90 ? [w - vy, vx] : a === 180 ? [w - vx, h - vy] : a === 270 ? [vy, h - vx] : [vx, vy];
      page.drawText(text, { x: box.x + px, y: box.y + py, size, font: f, color, opacity, rotate: degrees(theta + a) });
    };
    if (big) {
      const th = Math.atan2(H, W);
      const size = Math.max(14, Math.min(72, (0.72 * Math.hypot(W, H)) / bold.widthOfTextAtSize(big, 1)));
      const tw = bold.widthOfTextAtSize(big, size);
      put(big, W / 2 - (tw / 2) * Math.cos(th) + (size / 3) * Math.sin(th), H / 2 - (tw / 2) * Math.sin(th) - (size / 3) * Math.cos(th),
        size, (th * 180) / Math.PI, bold, rgb(0.45, 0.45, 0.45), 0.13);
    }
    if (line) {
      const size = Math.max(5, Math.min(7, (0.9 * W) / font.widthOfTextAtSize(line, 1)));
      put(line, (W - font.widthOfTextAtSize(line, size)) / 2, 9, size, 0, font, rgb(0.3, 0.3, 0.3), 0.85);
    }
    if (code) {
      for (let k = 0; k < 3; k++) {
        const r = ((pi + 1) * 7919 + k * 104729) % 1000 / 1000;
        put(code, W * (0.12 + 0.7 * r), H * (0.2 + 0.3 * k), 1.5, 0, font, rgb(1, 1, 1), 0.02);
      }
    }
  });
  if (line) doc.setSubject(line);
  if (code) doc.setKeywords([code]);
  return new Blob([await doc.save()], { type: 'application/pdf' });
}

/** Bild (Scan, Foto): Schriftzug und Zeile ins Bild zeichnen, Ergebnis ist ein JPG */
async function stampImage(blob, t) {
  const img = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.drawImage(img, 0, 0);
  const W = c.width, H = c.height;
  if (t.big) {
    g.save();
    g.translate(W / 2, H / 2);
    g.rotate(-Math.atan2(H, W));
    g.font = 'bold 100px Helvetica, Arial, sans-serif';
    const size = Math.max(20, (100 * 0.72 * Math.hypot(W, H)) / g.measureText(t.big).width);
    g.font = `bold ${size}px Helvetica, Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.globalAlpha = 0.14;
    g.fillStyle = '#555';
    g.fillText(t.big, 0, 0);
    g.restore();
  }
  if (t.line) {
    g.font = '100px Helvetica, Arial, sans-serif';
    const size = Math.max(10, Math.min(W / 70, (100 * 0.9 * W) / g.measureText(t.line).width));
    g.font = `${size}px Helvetica, Arial, sans-serif`;
    g.textAlign = 'center';
    g.textBaseline = 'bottom';
    g.lineWidth = size / 4;
    g.strokeStyle = 'rgba(255,255,255,.8)';
    g.strokeText(t.line, W / 2, H - size * 0.6);
    g.fillStyle = '#444';
    g.fillText(t.line, W / 2, H - size * 0.6);
  }
  return new Promise((ok, fail) => c.toBlob((b) => (b ? ok(b) : fail(new Error('Bild lässt sich nicht speichern'))), 'image/jpeg', 0.9));
}

async function upload(token, hash, blob) {
  const n = Math.max(1, Math.ceil(blob.size / CHUNK));
  for (let i = 0; i < n; i++) {
    const qs = new URLSearchParams({ a: 'share_stamp', token, h: hash, i, n });
    const res = await fetch('api.php?' + qs, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: blob.slice(i * CHUNK, (i + 1) * CHUNK) });
    const data = await res.json().catch(() => ({ error: 'Antwort unlesbar' }));
    if (!res.ok || data.error) throw new Error(data.error || 'Fehler ' + res.status);
  }
}

/**
 * Alle Dateien einer personalisierten Freigabe stempeln, die noch keine Kopie haben.
 * s: Antwort von share_stamp_list (Dateien und Angaben der Freigabe); onProgress(i, n, name).
 * Ergebnis: { total, done, failed: [{ name, why }] } – was fehlschlägt, bleibt über den Link gesperrt.
 */
export async function personalize(s, onProgress = () => {}) {
  const token = s.token;
  const t = texts(s);
  const todo = s.files.filter((f) => !f.done);
  const failed = [];
  let done = 0;
  for (const [i, f] of todo.entries()) {
    onProgress(i + 1, todo.length, f.name);
    try {
      const res = await fetch('file.php?h=' + f.h);
      if (!res.ok) throw new Error('Datei nicht lesbar');
      const blob = await res.blob();
      const out = f.ext === '.pdf' ? await stampPdf(await blob.arrayBuffer(), t, f.pages) : await stampImage(blob, t);
      await upload(token, f.h, out);
      done++;
    } catch (e) {
      failed.push({ name: f.name, why: /encrypt/i.test(e.message) ? 'mit Kennwort geschützt' : e.message });
    }
  }
  return { total: s.files.length, done, failed };
}
