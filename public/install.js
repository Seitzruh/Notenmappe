// Notenmappe – © 2026 Helmut Seitz und Mitwirkende – AGPL-3.0-or-later, siehe LICENSE und NOTICE.md
// Notenmappe – „Als App auf den Startbildschirm legen“ (iPhone/iPad, Android, PC)
let deferred = null;     // Android/Chrome/Edge: Installations-Angebot des Browsers
let D = null;            // { h, dialog, toast }

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const isAndroid = /Android/.test(ua);
const isMobile = isIOS || isAndroid;
export const isInstalled = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;

export function initInstall(deps) {
  D = deps;
  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferred = e; });
  addEventListener('appinstalled', () => { deferred = null; localStorage.setItem('nm.install.done', '1'); hideBanner(); });
  // einmaliger Hinweis am Handy/Tablet, wenn noch nicht installiert und nicht weggeklickt
  if (isMobile && !isInstalled() && !localStorage.getItem('nm.install.dismissed') && !localStorage.getItem('nm.install.done')) {
    setTimeout(showBanner, 2500);
  }
}

function showBanner() {
  const { h } = D;
  if (document.getElementById('installBanner') || isInstalled()) return;
  const close = () => { localStorage.setItem('nm.install.dismissed', '1'); hideBanner(); };
  document.body.append(h('div', { id: 'installBanner', role: 'dialog' },
    h('span', { class: 'ib-ic' }, '📲'),
    h('span', { class: 'ib-t' }, 'Notenmappe als App auf den Startbildschirm legen?'),
    h('button', { class: 'btn sm primary', onclick: () => { hideBanner(); installHelp(); } }, 'So geht’s'),
    h('button', { class: 'icon-btn', title: 'Nicht mehr fragen', onclick: close }, '✕')));
}
function hideBanner() { document.getElementById('installBanner')?.remove(); }

/** Anleitung je Gerät; auf Android/PC mit Chrome/Edge direkt installieren */
export async function installHelp() {
  const { h, dialog } = D;
  if (isInstalled()) return D.toast('Die Notenmappe läuft schon als App 👍');
  return dialog((done) => {
    const direct = deferred ? h('button', { class: 'btn primary', onclick: async () => {
      deferred.prompt();
      const r = await deferred.userChoice.catch(() => null);
      deferred = null;
      if (r?.outcome === 'accepted') localStorage.setItem('nm.install.done', '1');
      done(true);
    } }, '📲 Jetzt installieren') : null;
    const ios = h('div', { class: 'inst-box' },
      h('b', {}, '📱 iPhone / iPad (Safari)'),
      h('ol', {},
        h('li', {}, 'Unten (iPad: oben) auf das Teilen-Symbol tippen: ', h('span', { class: 'inst-sym' }, '⬆︎□'),
          ' – bei neueren iOS-Versionen ggf. zuerst „…“ antippen.'),
        h('li', {}, 'Nach unten scrollen und „Zum Home-Bildschirm“ wählen.'),
        h('li', {}, 'Oben rechts „Hinzufügen“ tippen.')),
      h('div', { class: 'hint' }, 'Funktioniert am zuverlässigsten in Safari.'));
    const android = h('div', { class: 'inst-box' },
      h('b', {}, '🤖 Android (Chrome)'),
      h('ol', {},
        h('li', {}, 'Oben rechts das Menü ', h('span', { class: 'inst-sym' }, '⋮'), ' öffnen.'),
        h('li', {}, '„App installieren“ oder „Zum Startbildschirm hinzufügen“ wählen.'),
        h('li', {}, 'Mit „Installieren“ bzw. „Hinzufügen“ bestätigen.')),
      h('div', { class: 'hint' }, 'Samsung Internet: Menü ☰ → „Seite hinzufügen zu“ → „Startbildschirm“.'));
    const pc = h('div', { class: 'inst-box' },
      h('b', {}, '💻 PC / Laptop (Chrome, Edge)'),
      h('ol', {}, h('li', {}, 'In der Adressleiste rechts auf das Installieren-Symbol klicken – oder Menü → „Als App installieren“.')));
    const order = isIOS ? [ios, android, pc] : isAndroid ? [android, ios, pc] : [pc, ios, android];
    return [
      h('h3', {}, '📲 Als App auf den Startbildschirm'),
      h('p', {}, 'Dann startet die Notenmappe mit eigenem Symbol wie eine App – ohne Adressleiste, mit ganzem Bildschirm für die Noten. Du bleibst angemeldet.'),
      direct,
      order[0],
      h('details', {}, h('summary', {}, 'Andere Geräte'), ...order.slice(1)),
      h('div', { class: 'btns' }, h('button', { class: 'btn', onclick: () => done(null) }, 'Schließen')),
    ].filter(Boolean);
  });
}
