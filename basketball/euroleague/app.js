// Euroleague-Seite: holt alle Spiele der Saison (mit Live-Ständen) über die Supabase-Funktion „euroleague“ und die
// Meldungen aus news.json (täglich von einer Claude-Aufgabe geschrieben) und zeichnet daraus das Dashboard.
// Während ein Spiel läuft, fragt die Seite jede Minute nach, sonst alle 10 Minuten und beim Zurückkehren zur Seite.

import { SUPABASE_URL, SUPABASE_ANON_KEY, VAPID_PUBLIC } from '../../config.js';
import * as konto from '../../profil.js';

const FAV_COLOR = { PAN: '#4CC38A', OLY: '#EE5F68', PAM: '#E8935F', ULK: '#5B7CFA' };
const FAV_PALETTE = ['#4CC38A', '#EE5F68', '#E8935F', '#5B7CFA', '#C86DD7', '#2EC4C6', '#D4A72C', '#8E8CFF'];
function favColor(c) {
  if (FAV_COLOR[c]) return FAV_COLOR[c];
  let h = 0; for (const ch of c) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return FAV_PALETTE[h % FAV_PALETTE.length];
}
// ---------- Trikot-Ansicht ----------
// Vereinsfarben [Fläche, Schrift] aus den Wappen. Sie stehen immer als CSS-Variablen im Markup (--ka Fläche, --kb Schrift, --kl Balken/Linie);
// sichtbar werden sie nur in der Trikot-Ansicht (trikot.css, data-look="trikot" auf <html>, Schalter im Profil-Menü).
const KIT = { BAR: ['#a50044', '#ffffff'], PAR: ['#111111', '#ffffff'], OLY: ['#d20319', '#ffffff'], PAM: ['#ec6b23', '#111111'], BES: ['#111111', '#ffffff'],
  VIR: ['#111111', '#ffffff'], DUB: ['#775637', '#ffffff'], ASV: ['#1b1b1b', '#ffffff'], PRS: ['#111111', '#ffffff'], MUN: ['#dc0a35', '#ffffff'],
  PAN: ['#01693d', '#ffffff'], MAD: ['#ffffff', '#0153a0'], TEL: ['#f7d417', '#1d3676'], BAS: ['#082240', '#ffffff'], RED: ['#d8000f', '#ffffff'],
  MIL: ['#ab1c2e', '#ffffff'], IST: ['#092c74', '#ffffff'], HTA: ['#d71921', '#ffffff'], ZAL: ['#00753a', '#ffffff'], ULK: ['#14284b', '#fff200'] };
const kitOf = (c) => KIT[c] || ['#333333', '#ffffff'];
const kitCss = ([a, b, l]) => `--ka:${a};--kb:${b};--kl:${l || (a === '#ffffff' ? b : a)}`;
const kit = (c) => kitCss(kitOf(c));
// Spielen zwei ähnliche Farben gegeneinander, trägt der Gast das Auswärtstrikot (Weiss mit Vereinsfarbe); seine Balken sind dann grau
const kitDist = (a, b) => Math.hypot(...[1, 3, 5].map((i) => parseInt(a.slice(i, i + 2), 16) - parseInt(b.slice(i, i + 2), 16)));
function kits(home, away) {
  const h = kitOf(home), a = kitOf(away);
  return [kitCss(h), kitCss(kitDist(h[0], a[0]) < 60 ? ['#ffffff', a[0] === '#ffffff' ? a[1] : a[0], '#8a8a8a'] : a)];
}
const trikot = () => document.documentElement.dataset.look === 'trikot';
const mainTeam = () => { const c = store.get('el-main', ''); return FAV.includes(c) ? c : FAV[0] || ''; };
// Farbe des Hauptteams für Kopf und Reiter; theme-boot.js setzt sie beim nächsten Öffnen schon vor dem Zeichnen
function applyMainKit() {
  const [a, b] = mainTeam() ? kitOf(mainTeam()) : ['#121212', '#ffffff'];
  const st = document.documentElement.style;
  if (st.getPropertyValue('--mc') === a && st.getPropertyValue('--mx') === b) return;
  st.setProperty('--mc', a); st.setProperty('--mx', b);
  store.set('el-main-kit', `${a},${b}`);
  themeUi();
}
function setLook(on) {
  if (on) document.documentElement.dataset.look = 'trikot'; else delete document.documentElement.dataset.look;
  store.set('el-look', on ? 'trikot' : 'klassisch');
  themeUi();
}

const SHORT = { PAM: 'VAL', ULK: 'FEN', IST: 'EFS', MAD: 'RMB', TEL: 'MTA', RED: 'CZV', BAS: 'BKN', BES: 'BJK', MUN: 'FCB' };
const SHORTNAME = { PAN: 'Panathinaikos', OLY: 'Olympiacos', PAR: 'Partizan', ASV: 'ASVEL', ULK: 'Fenerbahce', BAR: 'Barcelona', ZAL: 'Zalgiris',
  MUN: 'Bayern', PAM: 'Valencia', DUB: 'Dubai', MAD: 'Real Madrid', BES: 'Besiktas', HTA: 'Hapoel TA', RED: 'Zvezda', IST: 'Efes', TEL: 'Maccabi',
  VIR: 'Virtus', MIL: 'Milano', BAS: 'Baskonia', PRS: 'Paris' };
const KEYS = { HTA: ['hapoel'], IST: ['efes'], PAN: ['panathinaikos'], OLY: ['olympiacos'], PAM: ['valencia'], ULK: ['fenerbah'],
  MAD: ['real madrid', 'real '], BAR: ['barcelona', 'barça'], RED: ['zvezda'], PAR: ['partizan'], ZAL: ['zalgiris'], VIR: ['virtus', 'bologna'],
  MIL: ['milano', 'milan', 'olimpia', 'mailand'], BAS: ['baskonia'], ASV: ['asvel'], MUN: ['bayern'], DUB: ['dubai'], BES: ['besiktas'], TEL: ['maccabi'], PRS: ['paris'] };
// Lieblingsteams: lokal zwischengespeichert, mit Profil (Name+PIN) geräteübergreifend synchronisiert (siehe „Profil“ unten)
let FAV = (() => {
  try {
    const v = JSON.parse(localStorage.getItem('el-fav-teams') || 'null');
    if (Array.isArray(v) && v.length) return v.filter((c) => SHORTNAME[c]);
  } catch { /* privates Fenster */ }
  return ['PAN', 'OLY', 'PAM', 'ULK'];
})();
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const LIVE_POLL_MS = 30 * 1000; // läuft ein Spiel: alle 30 s (die Funktion hält Live-Stände 20 s)
const SOON_POLL_MS = 60 * 1000; // Spiel beginnt in den nächsten 20 Min.
const IDLE_POLL_MS = 60 * 60 * 1000; // ohne Spiel: bis 20 Min. vor dem nächsten Anpfiff, höchstens 1 Std.
const NEWS_POLL_MS = 30 * 60 * 1000;
const VIDEO_POLL_MS = 15 * 60 * 1000;

// Zum Testen auf dem eigenen Rechner: ?data=datei.json statt der Supabase-Funktion
const params = new URLSearchParams(location.search);
const testData = /^[\w-]+\.json$/.test(params.get('data') || '') ? params.get('data') : '';
const DATA_URL = testData || `${SUPABASE_URL}/functions/v1/euroleague`;

const store = {
  get(k, d) { try { return localStorage.getItem(k) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* privates Fenster */ } },
};

// ---------- Hilfen ----------
const $ = (sel, root = document) => root.querySelector(sel);
function el(tag, cls, html) { const n = document.createElement(tag); if (cls) n.className = cls; if (html != null) n.innerHTML = html; return n; }
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const ICON = {
  ball: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3v18M6 6c3 3 3 9 0 12M18 6c-3 3-3 9 0 12"/>',
  chat: '<path d="M4 5h16v12H8l-4 4z"/>',
  star: '<path d="m12 3 2.6 5.6 6 .7-4.5 4.1 1.2 6L12 16.4 6.7 19.4l1.2-6L3.4 9.3l6-.7z"/>',
  bars: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  trend: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>',
  refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  moon: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
  shirt: '<path d="M8 3 3 6l2 5 2-1v11h10V10l2 1 2-5-5-3a4 4 0 0 1-8 0z"/>',
  share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="M8.6 13.5 15.4 17.5M15.4 6.5 8.6 10.5"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  swipe: '<path d="M15 6l-6 6 6 6M21 12H9"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="M16 17l5-5-5-5"/><path d="M21 12H9"/>',
};
const icon = (name, cls = 'icon') => `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${ICON[name]}</svg>`;

// Datum in der Schweiz (JJJJ-MM-TT, HH:MM)
const zParts = (d, opts) => {
  const o = {};
  try { new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', hourCycle: 'h23', ...opts }).formatToParts(d).forEach((x) => { o[x.type] = x.value; }); } catch { /* alter Browser */ }
  return o;
};
const zDate = (d) => { const o = zParts(d, { year: 'numeric', month: '2-digit', day: '2-digit' }); return `${o.year}-${o.month}-${o.day}`; };
const zTime = (d) => { const o = zParts(d, { hour: '2-digit', minute: '2-digit' }); return `${o.hour}:${o.minute}`; };
function rel(dateKey) {
  const today = zDate(new Date()), tomorrow = zDate(new Date(Date.now() + 864e5));
  if (dateKey === today) return 'heute';
  if (dateKey === tomorrow) return 'morgen';
  const [y, m, d] = dateKey.split('-');
  return `${WD[new Date(Date.UTC(+y, +m - 1, +d, 12)).getUTCDay()]} ${d}.${m}.`;
}
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- Zustand ----------
let data = null;       // Antwort der Funktion
let news = null;       // news.json
let dataError = '';
// «Stand von 21:40 Uhr» bzw. an einem anderen Tag «Stand vom 18.11., 21:40 Uhr» (Schweizer Zeit)
const standText = (iso) => {
  const d = new Date(iso); if (!Number.isFinite(d.getTime())) return '';
  const f = (o) => new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', ...o }).format(d);
  const day = f({ day: 'numeric', month: 'numeric' }), now = new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', day: 'numeric', month: 'numeric' }).format(new Date());
  return day === now ? `Stand von ${f({ hour: '2-digit', minute: '2-digit' })} Uhr` : `Stand vom ${day}, ${f({ hour: '2-digit', minute: '2-digit' })} Uhr`;
};
const staleText = (why, iso) => `${why === 'net' ? 'Offline' : 'Datenquelle gerade nicht erreichbar'}. Angezeigt wird der letzte Stand${standText(iso) ? ` (${standText(iso).replace(/^Stand (von|vom) /, '')})` : ''}.`;

let sel = FAV.includes(store.get('el-team')) ? store.get('el-team') : FAV[0];
let tab = ['spiel', 'news', 'teams'].includes(store.get('el-tab')) ? store.get('el-tab') : 'spiel';
const open = { table: false, leaders: false };
let roundSel = null;    // gewählter Spieltag in der Resultatliste (null = letzter mit Resultaten)
let players = null;     // Saisonwerte aller Spieler (?players=1), erst bei Bedarf geladen
let videos = {};        // Spielcode → Videos des EuroLeague-Kanals (?videos=1)
const leaderState = { cat: 'pts', fav: false };
const feedState = { q: '', cat: '', expanded: new Set(), search: false };

// ---------- Profil ----------
// Name + PIN, geprüft von der Supabase-Funktion „euroleague“; danach weist sich das Gerät mit einem Token aus (profil.js).
// Auf einem zweiten Gerät meldet man sich mit demselben Namen und derselben PIN an, um dieselben Teams zu sehen.
let profile = null; // { name } sobald angemeldet
let profileBusy = false;
let profileError = '';
let favEdit = false;
let onboarding = false; // true direkt nach dem Anlegen: Team-Wahl ist Pflicht, bevor es weitergeht
let introStage = false; // true nach der Team-Wahl: kurzer Überblick, bevor es ins Dashboard geht
// Merkt die Eingabe im Formular, damit ein Zwischen-render() (z.B. „Prüfe …“ oder nach einem Fehler) sie nicht löscht
let profileDraft = { name: store.get('el-profile-name', ''), pin: '' };

function saveLocalFav(list) { try { localStorage.setItem('el-fav-teams', JSON.stringify(list)); } catch { /* privates Fenster */ } }

// Dieselben Pfade wie das Logo im Kopfbereich (index.html .brand-logo / gate.js) – für den Pflicht-Bildschirm,
// der ohne Profil erscheint.
const PROFILE_LOGO_PATHS = `<path d="M271.64,232.27h0.26c0,0,96.95,47.56,164.99,62.77c3.92,0.69,4.18,1.54,4.18,2.64l-2.88,2.23
  c-64.32,13.4-166.35,62.01-166.61,62.13c-0.07,0.02-79.1,34.87-79.19,78.46c-0.07,25.38,18.49,47.42,25.31,55.26l3.76,4.14
  c51.27,50.74,121.74,82.12,199.53,82.28c123.64,0.26,229.05-78.34,268.6-188.43c-0.93-4.63-9.72-5.51-18.7-4.54
  C524.9,405.04,481.93,526.92,481.29,528.21c-122.78,37.46-113.97-32.11-113.97-32.11c-0.14-49.75,95.17-113.42,172.05-145.34
  c10.05-4.16,75.08-28.88,159.24-38.57c5.4-0.43,7.27-5.06,7.53-9.55c0.36-6.56,0.31-10.93-0.67-16.68
  c-1.26-5.61-6.11-6.96-9.84-7.32c-10.34-1.28-20.13-2.64-29.4-4.06c-29.35-5.06-75.96-15.59-126.73-36.22
  c-55.59-22.55-170.34-81.19-171.34-139.59c0,0-8.53-69.62,114.11-31.63c0.62,1.26,43.09,123.35,188.98,139.8
  c8.98,1.02,17.78,0.17,18.73-4.49C650.92,92.19,545.87,13.11,422.23,12.85c-77.82-0.17-148.41,30.92-199.91,81.43l-3.76,4.14
  c-6.87,7.8-25.48,29.78-25.6,55.14C192.85,184.03,228.31,210.86,271.64,232.27"/>
  <path d="M159.67,404.32c1.21,0,3.64-0.36,3.64-2.88c0.07-29.02,32.32-54.59,72.87-75.3c21.46-10.32,44.18-20.42,65.27-26.53
  l3.02-2.23l-3.71-2.64c-18.16-6.44-44.09-16.92-66.07-27.5c-39.71-20.72-70.97-46.13-70.92-74.77c0.02-2.52-2.43-2.9-3.61-2.9
  l-3.37,3.35c-12.72,32.18-19.73,67.26-19.82,103.98c-0.07,36.7,6.8,71.8,19.37,104.05L159.67,404.32z"/>`;

function renderProfileGate() {
  let host = document.getElementById('profileGate');
  if (!host) { host = document.createElement('div'); host.id = 'profileGate'; document.body.appendChild(host); }
  host.className = 'gate';
  host.innerHTML = `
    <svg class="gate-mark" viewBox="135 8 572 579" aria-hidden="true" focusable="false">${PROFILE_LOGO_PATHS}</svg>
    <div class="gate-card${profileError ? ' has-error' : ''}">
      <svg class="gate-crest" viewBox="135 8 572 579" aria-hidden="true" focusable="false">${PROFILE_LOGO_PATHS}</svg>
      <h1>Profil nötig</h1>
      <p>Um die Seite zu nutzen, brauchst du ein eigenes Profil (Name + PIN) – damit dir deine Lieblingsteams zugeordnet werden können.</p>
      ${profileFormHtml()}
    </div>`;
}

function renderOnboarding() {
  let host = document.getElementById('profileGate');
  if (!host) { host = document.createElement('div'); host.id = 'profileGate'; document.body.appendChild(host); }
  host.className = 'gate';
  host.innerHTML = `
    <svg class="gate-mark" viewBox="135 8 572 579" aria-hidden="true" focusable="false">${PROFILE_LOGO_PATHS}</svg>
    <div class="gate-card gate-card-wide">
      <svg class="gate-crest" viewBox="135 8 572 579" aria-hidden="true" focusable="false">${PROFILE_LOGO_PATHS}</svg>
      <h1>Lieblingsteams wählen</h1>
      <p>Willkommen, ${esc(profile.name)}! Wähle mindestens ein Team – deine Spiele werden dann hervorgehoben.</p>
      ${favEditHtml()}
      <button type="button" class="onboarding-go" data-act="onboarding-done"${FAV.length ? '' : ' disabled'}>Weiter</button>
    </div>`;
}

function renderIntro() {
  let host = document.getElementById('profileGate');
  if (!host) { host = document.createElement('div'); host.id = 'profileGate'; document.body.appendChild(host); }
  host.className = 'gate';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const installHint = ios
    ? 'Tipp: In Safari oben auf Teilen und dann «Zum Home-Bildschirm» – danach öffnet sich die Seite wie eine App.'
    : 'Tipp: Im Browser-Menü «App installieren» bzw. «Zum Startbildschirm hinzufügen» wählen – danach öffnet sich die Seite wie eine App.';
  host.innerHTML = `
    <svg class="gate-mark" viewBox="135 8 572 579" aria-hidden="true" focusable="false">${PROFILE_LOGO_PATHS}</svg>
    <div class="gate-card gate-card-wide">
      <svg class="gate-crest" viewBox="135 8 572 579" aria-hidden="true" focusable="false">${PROFILE_LOGO_PATHS}</svg>
      <h1>Das kannst du hier</h1>
      <ul class="intro-list">
        <li>${icon('ball')}Live-Spielstände, Viertel für Viertel mit und ohne Wurfkarte</li>
        <li>${icon('bars')}Tabelle, Bestenlisten und Spielerstatistik der ganzen Saison</li>
        <li>${icon('star')}Deine Lieblingsteams überall hervorgehoben</li>
        <li>${icon('trend')}Teamseiten mit Kader, Form und Saisonverlauf</li>
        <li>${icon('chat')}Tägliche News aus den wichtigsten Basketball-Portalen</li>
      </ul>
      <p class="profile-hint">${esc(installHint)}</p>
      <button type="button" class="onboarding-go" data-act="intro-done">Let's Go</button>
    </div>`;
}

function enterApp() {
  // Kam man aus einem Unterbereich (z. B. Fussball-App ohne Anmeldung): nach der Anmeldung dorthin zurück
  let next = '';
  try { next = sessionStorage.getItem('el-next') || ''; sessionStorage.removeItem('el-next'); } catch { /* privates Fenster */ }
  const base = location.pathname.replace(/basketball\/euroleague\/?(index\.html)?$/, '');
  if (next && next !== location.pathname && next.startsWith(base) && /^[\w\-/.]+$/.test(next)) { location.replace(next); return; }
  document.body.classList.remove('needs-profile');
  document.getElementById('profileGate')?.remove();
  boot();
}

// 'in'=Dashboard öffnen, 'onboarding'=Teamwahl nachholen (z.B. Tab vor Abschluss der Anmeldung geschlossen), 'out'=Pflicht-Fenster
async function ensureProfile() {
  const name = store.get('el-profile-name', '');
  if (konto.signedIn()) {
    const res = await konto.load();
    if (res.ok) {
      profile = { name: res.name || name };
      if (Array.isArray(res.favorites) && res.favorites.length) { FAV = res.favorites; saveLocalFav(FAV); return 'in'; }
      FAV = []; saveLocalFav(FAV);
      return 'onboarding';
    }
    if (['pin', 'unbekannt', 'abgemeldet'].includes(res.error)) { konto.forget(); profileError = 'Dieses Gerät wurde abgemeldet. Bitte melde dich neu an.'; }
    // Kein Netz oder Funktion nicht erreichbar: mit den auf dem Gerät gespeicherten Lieblingsteams weiter (Offline-Stand)
    else if (FAV.length) { profile = { name }; return 'in'; }
  }
  return 'out';
}

// Ohne Profil kein Zugriff: solange body.needs-profile, zeigt ein Re-render das passende Pflicht-Fenster statt des Dashboards
function refreshProfileUI() {
  if (!document.body.classList.contains('needs-profile')) return render();
  if (introStage) renderIntro(); else if (onboarding) renderOnboarding(); else renderProfileGate();
}

async function profileLogin(name, pin) {
  profileBusy = true; profileError = ''; refreshProfileUI();
  const res = await konto.login(name, pin);
  profileBusy = false;
  if (res.ok) {
    profile = { name: res.name || name };
    favEdit = false;
    profileDraft = { name: '', pin: '' };
    if (Array.isArray(res.favorites) && res.favorites.length) {
      FAV = res.favorites; saveLocalFav(FAV);
      enterApp();
    } else {
      FAV = []; saveLocalFav(FAV);
      onboarding = true;
      refreshProfileUI();
    }
    return;
  }
  profileError = konto.loginError(res.error);
  refreshProfileUI();
}

async function profileCreate(name, pin) {
  profileBusy = true; profileError = ''; refreshProfileUI();
  const res = await konto.create(name, pin);
  profileBusy = false;
  if (res.ok) {
    profile = { name: res.name || name };
    favEdit = false;
    profileDraft = { name: '', pin: '' };
    FAV = []; saveLocalFav(FAV); // neues Profil: Teamwahl ist Pflicht, keine Vorauswahl übernehmen
    onboarding = true;
    refreshProfileUI();
    return;
  }
  profileError = konto.loginError(res.error);
  refreshProfileUI();
}

// Abmelden sperrt die Seite sofort wieder – ohne Profil ist kein Weiterschauen möglich
// Die Homebildschirm-App hat (v.a. auf iOS) einen eigenen Speicher und keine Adresszeile: dort fügt man diesen Link
// im Fenster „Zugang nötig“ ein (gate.js). Der Schlüssel stammt aus der eigenen, bereits erfolgten Anmeldung.
async function copyAccessLink() {
  const key = store.get('el-gate-key', '');
  if (!key) { toast('Link nicht gespeichert – einmal oben rechts abmelden und mit dem Zugangslink neu anmelden.'); return; }
  const url = `${location.origin}${location.pathname.replace(/basketball\/euroleague\/?(index\.html)?$/, '')}?key=${encodeURIComponent(key)}`;
  try { await navigator.clipboard.writeText(url); toast('Link kopiert – in der Home-App bei «Zugang nötig» einfügen.'); }
  catch { window.prompt('Link kopieren:', url); }
}

function profileLogout() {
  profile = null; profileError = ''; favEdit = false; onboarding = false; introStage = false;
  renderFavSheet();
  konto.signOut();
  document.body.classList.add('needs-profile');
  renderProfileGate();
}

async function toggleFav(code) {
  const i = FAV.indexOf(code);
  if (i >= 0) { if (FAV.length <= 1) { if (FAV.length) toast('Mindestens ein Team bleibt gewählt.'); return; } FAV.splice(i, 1); } else FAV.push(code);
  if (FAV.length && !FAV.includes(sel)) sel = FAV[0];
  saveLocalFav(FAV);
  // Kacheln direkt umschalten (Blatt und Teamwahl bleiben stehen, samt Suche und Scrollstand), Dashboard dahinter neu
  document.querySelectorAll(`[data-act="fav-toggle"][data-c="${code}"]`).forEach((b) => b.setAttribute('aria-pressed', String(FAV.includes(code))));
  favCount();
  const go = document.querySelector('.onboarding-go'); if (go) go.disabled = !FAV.length;
  if (!document.body.classList.contains('needs-profile')) render();
  if (profile) {
    await konto.call('profile-save', { favorites: FAV });
  }
}

// render() läuft nur, solange ein Profil besteht (siehe enterApp/ensureProfile) – kein Gast-Zustand mehr nötig
// Profil oben rechts: Kürzel-Knopf öffnet ein Menü (Lieblingsteams, Link für Home-App, abmelden);
// darunter erscheint nur noch die Teamauswahl, während man sie bearbeitet
let profileMenuOpen = false;
const initials = (n) => { const w = String(n || '').trim().split(/\s+/).filter(Boolean); return (w.length > 1 ? w[0][0] + w[1][0] : (w[0] || '?').slice(0, 2)).toUpperCase(); };

// Lieblingsteams bearbeiten: Blatt von unten wie im Fussball-Bereich (Suche, Kacheln mit Wappen und Stern)
function favCount() {
  const el = document.querySelector('.fb-fav-n');
  if (el) el.textContent = FAV.length ? `${FAV.length} gewählt` : '';
}
// ---------- Willkommens-Hinweis (Bottom-Sheet) ----------
// Bei jedem Öffnen der App einmal, bis «Nicht mehr anzeigen» eingeschaltet ist. Über das Profilmenü jederzeit wieder.
const WELCOME_OFF = 'el-welcome-off';
let welcomeOpen = false;
function maybeWelcome() {
  try {
    if (localStorage.getItem(WELCOME_OFF) === '1' || sessionStorage.getItem('el-welcome-seen')) return;
    if (params.has('game') || params.has('team') || params.has('fav')) return; // aus «Mein Sport» direkt zu etwas: nicht dazwischenfunken
    sessionStorage.setItem('el-welcome-seen', '1');
  } catch { return; }
  setTimeout(() => { if (!favEdit && !document.querySelector('.fb-sheet-wrap')) openWelcome(); }, 700);
}
function openWelcome() {
  welcomeOpen = true;
  const off = store.get(WELCOME_OFF, '') === '1';
  const wrap = el('div', 'fb-sheet-wrap');
  wrap.id = 'welcomeSheet';
  const row = (ic, cls, title, body) => `<div class="wl-row"><span class="wl-ic ${cls}">${icon(ic, '')}</span><div><b>${title}</b>${body}</div></div>`;
  wrap.innerHTML = `<div class="fb-sheet-dim" data-act="welcome-close"></div>
    <section class="fb-sheet wl-sheet" role="dialog" aria-modal="true" aria-labelledby="wlTitle"><span class="fb-grab" aria-hidden="true"></span>
      <div class="wl-body">
        <h2 id="wlTitle">Willkommen beim Basketball</h2>
        <p class="wl-lead">Das kannst du hier alles machen.</p>
        ${row('ball', 'wl-live', 'Live-Spiele verfolgen', `<p>Laufende Spiele stehen zuoberst mit Spielstand, Viertel und Spieluhr, jede Minute aktualisiert. Antippen öffnet den Live-Spielbericht mit Viertelständen, Statistik und Wurfkarte.</p>`)}
        ${row('star', 'wl-star', 'Lieblingsteams wählen', `<p>Über dein Profil oben rechts. Deine Teams sind dann:</p><ul><li>in «Mein Sport» mit nächstem Spiel und Form</li><li>in Spieltag und Tabelle hervorgehoben</li></ul>`)}
        ${row('bell', 'wl-bell', 'Mitteilungen bei Spielen', `<p>Für deine Lieblingsteams: jeder Viertelstand und das Endresultat, bei Sieg und Niederlage mit anderem Text. Im Profil einschalten (auf dem iPhone nur in der App vom Home-Bildschirm).</p>`)}
        ${row('swipe', 'wl-swipe', 'Drei Ligen', `<p>Nach links wischen: SB League, nochmals: 2. Liga. Dort Tabelle und Bestenlisten, zum Aktualisieren herunterziehen.</p>`)}
        ${row('bars', 'wl-spark', 'Einblicke', `<ul><li>Pfeile beim Spieltag für frühere Resultate</li><li>Spiel des Tages und <span class="wl-krimi">Krimi</span>-Badge für spannende Spiele</li><li><span class="wl-top">Topspiel</span>-Marke für vielversprechende Spiele, mit Gründen in der Vorschau</li><li>Tabelle mit Playoff-Linie und Form</li><li>Spiel antippen für den Spielbericht</li></ul>`)}
      </div>
      <div class="wl-foot">
        <label class="wl-off"><input type="checkbox" id="wlOff"${off ? ' checked' : ''}>Nicht mehr anzeigen</label>
        <button type="button" class="wl-go" data-act="welcome-close">Los geht's</button>
      </div></section>`;
  document.body.appendChild(wrap);
  document.body.classList.add('fb-sheet-open');
  wrap.querySelector('#wlOff').addEventListener('change', (e) => store.set(WELCOME_OFF, e.target.checked ? '1' : ''));
  wrap.querySelector('.wl-go').focus();
}
function closeWelcome() {
  welcomeOpen = false;
  document.getElementById('welcomeSheet')?.remove();
  if (!document.querySelector('.fb-sheet-wrap')) document.body.classList.remove('fb-sheet-open');
}

function renderFavSheet() {
  let el = document.getElementById('favSheet');
  if (!favEdit) { if (el) { el.remove(); document.body.classList.remove('fb-sheet-open'); } return; }
  if (!el) { el = document.createElement('div'); el.id = 'favSheet'; el.className = 'fb-sheet-wrap'; document.body.appendChild(el); document.body.classList.add('fb-sheet-open'); }
  el.innerHTML = `<div class="fb-sheet-dim" data-act="fav-close"></div>
    <section class="fb-sheet" role="dialog" aria-modal="true" aria-labelledby="favSheetTitle"><span class="fb-grab" aria-hidden="true"></span>
      <div class="fb-sheet-h"><span class="fb-lg" style="--c:var(--gold)">★</span><b id="favSheetTitle">Meine Teams</b><small class="fb-fav-n" aria-live="polite"></small>
        <button type="button" class="fb-sheet-x" data-act="fav-close" aria-label="Fertig">✕</button></div>
      <div class="fb-fav-search"><input type="search" id="favQ" placeholder="Team suchen" aria-label="Team suchen" autocomplete="off"></div>
      <div class="fb-sheet-body">${favEditHtml()}<p class="fb-x-note fb-pick-none" hidden>Kein Team gefunden.</p></div></section>`;
  favCount();
  el.querySelector('#favQ').addEventListener('input', (e) => {
    const k = e.target.value.trim().toLowerCase();
    let any = false;
    el.querySelectorAll('.fb-pick').forEach((b) => { const on = !k || b.textContent.toLowerCase().includes(k) || b.dataset.c.toLowerCase() === k; b.hidden = !on; if (on) any = true; });
    el.querySelector('.fb-pick-none').hidden = any;
  });
  el.querySelector('.fb-sheet-x').focus();
}
// ---------- Mitteilungen (Web Push) ----------
// Dasselbe Abo wie im Fussball-Bereich (Funktion «fussball», Tabelle el_fb_push): ein Schalter pro Gerät für beides.
// Die Funktion meldet für Lieblingsteams jedes Viertelende und den Endstand. iPhone: nur in der App vom Home-Bildschirm.
let pushOn = false;
const pushSupported = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
async function pushState() {
  if (!pushSupported()) return;
  try { const reg = await navigator.serviceWorker.getRegistration('../../'); pushOn = Boolean(await reg?.pushManager.getSubscription()) && Notification.permission === 'granted'; } catch { pushOn = false; }
  if (profileMenuOpen) renderProfileMenu();
}
async function togglePush() {
  if (!pushSupported()) { toast(/iphone|ipad/i.test(navigator.userAgent) && !standalone() ? 'Mitteilungen gehen nur in der App vom Home-Bildschirm.' : 'Dieser Browser kann keine Mitteilungen empfangen.'); return; }
  try {
    const reg = await navigator.serviceWorker.register('../../sw.js', { scope: '../../' });
    await navigator.serviceWorker.ready;
    const cur = await reg.pushManager.getSubscription();
    if (pushOn && cur) {
      await konto.pushCall({ kind: 'push-unsub', endpoint: cur.endpoint });
      await cur.unsubscribe();
      pushOn = false; toast('Mitteilungen ausgeschaltet (auch die vom Fussball).'); return;
    }
    if ((await Notification.requestPermission()) !== 'granted') { toast('Mitteilungen sind in den Einstellungen nicht erlaubt.'); return; }
    const key = Uint8Array.from(atob(VAPID_PUBLIC.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const sub = cur || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    const r = await konto.pushCall({ kind: 'push-sub', endpoint: sub.endpoint });
    if (!r.ok) { toast(r.error === 'profil' ? 'Profil nicht gefunden – bitte neu anmelden.' : 'Anmelden für Mitteilungen hat nicht geklappt.'); return; }
    pushOn = true; toast('Mitteilungen eingeschaltet: Viertelstände und Endresultat deiner Lieblingsteams.');
  } catch (err) { toast(`Mitteilungen konnten nicht eingeschaltet werden (${String(err?.message || err).slice(0, 80)}).`); }
}
pushState();

function closeFavSheet() { favEdit = false; renderFavSheet(); $('#profileBtn')?.focus(); }
function renderProfileMenu() {
  const btn = $('#profileBtn'), menu = $('#profileMenu');
  if (!btn || !menu) return;
  btn.textContent = initials(profile?.name);
  btn.setAttribute('aria-expanded', String(profileMenuOpen));
  btn.setAttribute('aria-label', `Profil ${profile?.name || ''}`);
  menu.hidden = !profileMenuOpen;
  if (!profileMenuOpen) return;
  const item = (act, ic, label) => `<button type="button" class="pm-item" role="menuitem" data-act="${act}">${icon(ic)}<span>${label}</span></button>`;
  menu.innerHTML = `<div class="pm-head"><span class="pm-avatar" aria-hidden="true">${esc(initials(profile?.name))}</span><span><b>${esc(profile?.name || '')}</b><small>${FAV.length} ${FAV.length === 1 ? 'Lieblingsteam' : 'Lieblingsteams'}</small></span></div>
    ${item('fav-edit', 'star', 'Lieblingsteams bearbeiten')}${item('copy-link', 'share', 'Link für Home-App kopieren')}${item('push-toggle', 'bell', `Mitteilungen (Viertel, Endstand): ${pushOn ? 'Ein' : 'Aus'}`)}${item('welcome-open', 'info', 'Einführung anzeigen')}<a class="pm-item" role="menuitem" href="kennzahlen.html">${icon('bars')}<span>Kennzahlen erklärt</span></a>
    ${item('look', 'shirt', `Ansicht: ${trikot() ? 'Trikot' : 'Klassisch'}`)}${trikot() && FAV.length > 1 ? `<div class="pm-main" role="group" aria-label="Hauptteam"><span>Hauptteam</span><div>${FAV.map((c) => `<button type="button" data-act="main-team" data-c="${c}" style="${kit(c)}" aria-pressed="${c === mainTeam()}">${esc(SHORTNAME[c])}</button>`).join('')}</div></div>` : ''}
    ${item('pf-open', 'lock', 'PIN und Geräte')}<hr>${item('profile-logout', 'logout', 'Profil abmelden')}${item('logout', 'logout', 'Von diesem Gerät abmelden')}`;
}

function profileFormHtml() {
  return `<form class="profile-form" id="profileForm">
    <input id="profName" type="text" maxlength="40" autocomplete="off" placeholder="Dein Name" aria-label="Name" value="${esc(profileDraft.name)}">
    <input id="profPin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" autocomplete="off" placeholder="PIN (neu: 6–8 Ziffern)" aria-label="PIN" value="${esc(profileDraft.pin)}">
    <div class="profile-form-acts">
      <button type="button" data-act="profile-login-go"${profileBusy ? ' disabled' : ''}>${profileBusy ? '…' : 'Anmelden'}</button>
      <button type="button" data-act="profile-create-go"${profileBusy ? ' disabled' : ''}>${profileBusy ? '…' : 'Neu anlegen'}</button>
    </div>
    ${profileError ? `<p class="profile-err">${esc(profileError)}</p>` : '<p class="profile-hint">Name + PIN merken: Auf jedem Gerät damit anmelden, um dieselben Lieblingsteams zu sehen.</p>'}
  </form>`;
}

// Wappen, falls Spieldaten schon geladen sind (unabhängig vom Profilstatus, siehe loadData() ganz unten);
// ohne Daten (z.B. offline bei der allerersten Anmeldung) einfach ohne Bild, Name reicht dann als Beschriftung
const teamLogo = (c) => `<span class="fb-logo">${crestImg(data?.teams?.[c]?.crest)}</span>`;
// Kacheln wie im Fussball-Bereich: Wappen, Name, Stern; gewählt mit goldenem Rahmen
function favEditHtml() {
  const teams = Object.keys(SHORTNAME).sort((a, b) => SHORTNAME[a].localeCompare(SHORTNAME[b], 'de'));
  return `<div class="fb-pick-list" role="group" aria-label="Lieblingsteams wählen">
    ${teams.map((c) => `<button type="button" class="fb-pick" data-act="fav-toggle" data-c="${c}" aria-pressed="${FAV.includes(c)}">${teamLogo(c)}<span>${esc(SHORTNAME[c])}</span><i aria-hidden="true">★</i></button>`).join('')}
  </div>${profileError ? `<p class="profile-err">${esc(profileError)}</p>` : ''}`;
}

// ---------- Ableitungen aus den Spielen ----------
function model() {
  const teams = data?.teams || {};
  const games = (data?.games || []).map((g) => ({ ...g, at: new Date(g.utc), date: zDate(new Date(g.utc)), time: zTime(new Date(g.utc)) }));
  const st = {}, hist = {};
  Object.keys(teams).forEach((c) => { st[c] = { c, s: 0, n: 0, d: 0, hs: 0, hn: 0, as: 0, an: 0 }; hist[c] = []; });
  // Tabelle nur aus der Hauptrunde (ph fehlt bei einer älteren Funktion: alles Hauptrunde); Play-In, Playoffs und Final Four zählen nicht
  const h2h = {};
  const duel = (x, y) => (h2h[`${x}|${y}`] ||= { n: 0, w: 0, d: 0 });
  games.filter((g) => g.status === 'final' && g.hs !== g.as && (g.ph || 'RS') === 'RS').sort((a, b) => a.at - b.at).forEach((g) => {
    const h = st[g.home], a = st[g.away]; if (!h || !a) return;
    const x = duel(g.home, g.away), y = duel(g.away, g.home);
    x.n++; y.n++; x.d += g.hs - g.as; y.d += g.as - g.hs; if (g.hs > g.as) x.w++; else y.w++;
    h.d += g.hs - g.as; a.d += g.as - g.hs;
    if (g.hs > g.as) { h.s++; a.n++; h.hs++; a.an++; } else { a.s++; h.n++; a.as++; h.hn++; }
    hist[g.home].push({ r: g.round, d: g.hs - g.as, w: g.hs > g.as }); hist[g.away].push({ r: g.round, d: g.as - g.hs, w: g.as > g.hs });
  });
  const table = Object.values(st).filter((t) => t.s + t.n > 0 || teams[t.c])
    .sort((x, y) => (y.s - x.s) || (x.n - y.n) || (y.d - x.d) || x.c.localeCompare(y.c));
  // Gleichstand wie bei der EuroLeague: haben die punktgleichen Teams alle Spiele gegeneinander gespielt (je zwei), zählt
  // der Direktvergleich (Siege, dann Korbdifferenz untereinander); sonst bleibt die gesamte Korbdifferenz
  for (let i = 0; i < table.length;) {
    let j = i + 1;
    while (j < table.length && table[j].s === table[i].s && table[j].n === table[i].n) j++;
    const grp = table.slice(i, j);
    if (grp.length > 1 && grp.every((x) => grp.every((y) => x === y || (h2h[`${x.c}|${y.c}`]?.n || 0) >= 2))) {
      const mini = (x) => grp.reduce((sum, y) => { const e = x === y ? null : h2h[`${x.c}|${y.c}`]; return e ? [sum[0] + e.w, sum[1] + e.d] : sum; }, [0, 0]);
      const mm = new Map(grp.map((x) => [x.c, mini(x)]));
      grp.sort((x, y) => (mm.get(y.c)[0] - mm.get(x.c)[0]) || (mm.get(y.c)[1] - mm.get(x.c)[1]) || (y.d - x.d) || x.c.localeCompare(y.c));
      table.splice(i, grp.length, ...grp);
    }
    i = j;
  }
  table.forEach((t, i) => {
    t.rank = i + 1;
    // Serie: gleiche Ergebnisse am Stück, vom letzten Spiel rückwärts („S3“ = 3 Siege, „N2“ = 2 Niederlagen)
    const h = hist[t.c] || [];
    let k = 0; while (k < h.length && h[h.length - 1 - k].w === h[h.length - 1]?.w) k++;
    t.streak = h.length ? `${h[h.length - 1].w ? 'S' : 'N'}${k}` : '';
  });
  const rounds = {};
  games.forEach((g) => { (rounds[g.round] = rounds[g.round] || []).push(g); });
  const roundNrs = Object.keys(rounds).map(Number).sort((a, b) => a - b);
  // Letzter Spieltag mit Resultaten (läuft schon der nächste, aber ohne Resultat, bleibt der vorherige stehen)
  const lastPlayed = [...roundNrs].reverse().find((r) => rounds[r].some((g) => g.status === 'final'));
  const upcoming = games.filter((g) => g.status === 'pre' && g.at > Date.now() - 4 * 3600e3);
  return { teams, games, st, hist, table, rounds, lastPlayed, upcoming };
}

const name = (m, c) => m.teams[c]?.short || m.teams[c]?.name || c;
const fullName = (m, c) => m.teams[c]?.name || c;
const short = (c) => SHORT[c] || c;
const shortName = (m, c) => SHORTNAME[c] || name(m, c);
const rec = (m, c) => (m.st[c] ? `${m.st[c].s}–${m.st[c].n}` : '');
function logo(m, c, cls = '') {
  const crest = m.teams[c]?.crest || '';
  return `<span class="logo${cls ? ` ${cls}` : ''}">${/^https:\/\/media-cdn\.(incrowdsports\.com|cortextech\.io)\//.test(crest) ? `<img src="${esc(crest)}" alt="" loading="lazy">` : esc(short(c))}</span>`;
}

// „3. Viertel · 4:12“, „Halbzeit“
function liveLabel(g) {
  const n = Number((/\d+/.exec(g.period || '') || [])[0]);
  const part = n >= 1 && n <= 4 ? `${n}. Viertel` : n > 4 ? 'Verlängerung' : '';
  const clock = /^\d{1,2}:\d\d$/.test(g.clock || '') && g.clock !== '00:00' ? g.clock.replace(/^0(?=\d:)/, '') : '';
  if (part && g.clock === '00:00') return n === 2 ? 'Halbzeit' : `Ende ${n}. Viertel`;
  // In Pausen und vor dem Sprungball liefert die EuroLeague kein Viertel
  if (!part && g.clock === '00:00') return 'Pause';
  if (!part && !g.hs && !g.as) return 'Gleich Sprungball';
  return [part, clock].filter(Boolean).join(' · ');
}

// Antippen öffnet den Spielbericht (openBox)
function boxTarget(node, m, g) {
  node.dataset.act = 'box'; node.dataset.code = g.code;
  node.setAttribute('role', 'button'); node.tabIndex = 0;
  node.setAttribute('aria-label', `Spielbericht ${name(m, g.home)} gegen ${name(m, g.away)}`);
}
// EuroLeague TV: Link zur App bzw. Website (dort einmal anmelden). Ab 30 Min. vor dem Anpfiff bis zum Schluss.
// Der Link sitzt teils in anklickbaren Karten: der Klick-Handler lässt ihn durch, ohne den Spielbericht zu öffnen.
// iPhone/iPad: euroleague.tv unterstützt keine Universal Links (öffnet nur die Website). Darum dort die App-Store-Seite der
// EuroLeague-TV-App: ist sie installiert, steht dort «Öffnen». Sonst (Mac, Android) die Website.
const IOS_DEVICE = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const EL_TV_URL = IOS_DEVICE ? 'https://apps.apple.com/ch/app/euroleague-tv/id1480235204' : 'https://euroleague.tv/';
const PLAY_SM = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l13-7.5z"/></svg>';
const tvWindow = (g) => g.status === 'live' || (g.status === 'pre' && Date.parse(g.utc) - Date.now() < 30 * 60000 && Date.now() - Date.parse(g.utc) < 4 * 3600e3);
const tvLink = (cls, label) => `<a class="el-tv ${cls}" href="${EL_TV_URL}" target="_blank" rel="noopener">${PLAY_SM}${label}</a>`;
const boxAttrs = (m, g) => `data-act="box" data-code="${g.code}" role="button" tabindex="0" aria-label="Spielbericht ${esc(name(m, g.home))} gegen ${esc(name(m, g.away))}"`;

// Krimi: beendetes Spiel mit hoher Spannung (exc aus der Funktion, aus Führungswechseln, Comeback, Verlängerung …).
// Schwelle 70 ≈ das spannendste Viertel aller Spiele der Saison 2026/27.
const KRIMI_MIN = 70;
const isKrimi = (g) => g.status === 'final' && typeof g.exc === 'number' && g.exc >= KRIMI_MIN;
const krimiWhy = (g) => g.excWhy || 'Spannend bis zum Schluss';
const FLAME_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2c1 4 5 6 5 11a5 5 0 0 1-10 0c0-2 1-3.5 2-4.5 0 2 1 3 2 3 0-3-1-6 1-9.5z"/></svg>';
// ---------- Topspiel: Vorschau-Wert für ausstehende Spiele (Gegenstück zum Krimi) ----------
// Nur aus Spielen vor diesem (Tabelle, Korbdifferenz, Form, Hinspiel), also ohne Spoiler. 0–100 Punkte:
// Ausgeglichen ≤ 35 (Prognose = Korbdifferenz pro Spiel Heim − Gast + 2,5 Heimvorteil), Klasse ≤ 20, Es geht um etwas ≤ 20,
// Form ≤ 10, Revanche ≤ 10, Derby + 5. Pro Runde höchstens 2 Topspiele ab TOP_MIN
// (Saison 2026/27: Median 20, oberes Viertel ab 34, so gibt es pro Runde 1–2 Topspiele).
const TOP_MIN = 45, TOP_PER_ROUND = 2, HOME_ADV = 2.5;
const DERBY = new Set(['OLY|PAN', 'BAR|MAD', 'IST|ULK', 'PAR|RED', 'HTA|TEL']);
// Blitz statt Stern: der Stern ★ markiert schon deine Teams
const STAR_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13.5 2 4 13.5h6.5L9 22l10-12h-6.6z"/></svg>';
const preCache = new WeakMap();
function preview(m, g) {
  let memo = preCache.get(m); if (!memo) preCache.set(m, (memo = new Map()));
  if (memo.has(g.code)) return memo.get(g.code);
  const a = m.st[g.home], b = m.st[g.away];
  const ga = a ? a.s + a.n : 0, gb = b ? b.s + b.n : 0;
  let out = null;
  if (g.status === 'pre' && ga >= 3 && gb >= 3) {
    const margin = a.d / ga - b.d / gb + HOME_ADV;
    const win = 1 / (1 + Math.exp(-margin / 6.5));
    const reasons = []; let score = 0;
    const close = Math.max(0, 1 - Math.abs(margin) / 10);
    score += 35 * close;
    const fav = margin >= 0 ? g.home : g.away, pm = Math.abs(margin);
    if (pm < 3) reasons.push(['±', 'Prognose: fast ausgeglichen', `${name(m, fav)} ${pm < 0.5 ? 'minimal' : `+${de1(pm)}`} vorne`]);
    else if (pm < 6) reasons.push(['±', `Prognose: ${name(m, fav)} +${de1(pm)}`, 'leichter Favorit, offen']);
    const lead = Math.min(ga, gb) >= 5;
    if (lead && a.rank <= 6 && b.rank <= 6) { score += 20; reasons.push([String(Math.min(a.rank, b.rank)), `Tabellen-${a.rank}. gegen ${b.rank}.`, 'zwei Teams aus den Top 6']); }
    else if (lead && a.rank <= 10 && b.rank <= 10) score += 8;
    const n = m.table.length, wd = Math.abs(a.s - b.s), line = (r, l) => Math.abs(r - (l + 0.5)) <= 2.5;
    if (Math.min(ga, gb) >= 8 && wd <= 1) {
      const lp = line(a.rank, 6) && line(b.rank, 6), li = n > 10 && line(a.rank, 10) && line(b.rank, 10);
      if (lp) { score += 20; reasons.push(['6', 'Kampf um die Playoff-Plätze', `beide um Platz 6, ${wd ? 'ein Sieg' : 'kein Sieg'} auseinander`]); }
      else if (li) { score += 15; reasons.push(['10', 'Kampf ums Play-in', `beide um Platz 10, ${wd ? 'ein Sieg' : 'kein Sieg'} auseinander`]); }
    }
    const form = (c) => (m.hist[c] || []).slice(-5).filter((x) => x.w).length;
    const fa = form(g.home), fb = form(g.away);
    const streak = (t) => (t.streak?.startsWith('S') ? Number(t.streak.slice(1)) : 0);
    if (fa >= 4 && fb >= 4) { score += 10; reasons.push(['S', 'Beide in Form', `${name(m, g.home)} ${fa} und ${name(m, g.away)} ${fb} Siege aus den letzten 5`]); }
    else {
      const hot = [[a, b, g.home], [b, a, g.away]].find(([x, y]) => streak(x) >= 5 && y.rank <= 3);
      if (hot) { score += 10; reasons.push(['S', `${name(m, hot[2])} mit ${streak(hot[0])} Siegen in Folge`, `gegen den Tabellen-${hot[1].rank}.`]); }
    }
    const prev = m.games.filter((x) => x.status === 'final' && x.at < g.at && ((x.home === g.home && x.away === g.away) || (x.home === g.away && x.away === g.home))).at(-1);
    if (prev && Math.abs(prev.hs - prev.as) <= 5) {
      score += 10;
      reasons.push(['↺', 'Revanche', `letztes Duell ${prev.hs}:${prev.as} für ${name(m, prev.hs > prev.as ? prev.home : prev.away)}`]);
    }
    if (DERBY.has([g.home, g.away].sort().join('|'))) { score += 5; reasons.push(['D', 'Derby', 'Rivalen aus derselben Stadt oder demselben Land']); }
    out = { score: Math.round(score), margin, win, reasons, top: false };
  }
  memo.set(g.code, out);
  return out;
}
// Topspiele einer Runde: die (höchstens 2) besten ausstehenden Spiele ab TOP_MIN
const topCache = new WeakMap();
function isTopGame(m, g) {
  if (g.status !== 'pre') return false;
  let set = topCache.get(m);
  if (!set) {
    set = new Set();
    for (const gs of Object.values(m.rounds)) {
      gs.map((x) => [x, preview(m, x)]).filter(([, p]) => p && p.score >= TOP_MIN).sort((x, y) => y[1].score - x[1].score).slice(0, TOP_PER_ROUND).forEach(([x]) => set.add(x.code));
    }
    topCache.set(m, set);
  }
  return set.has(g.code);
}
function topReasonHtml(m, g) {
  const p = preview(m, g);
  if (!p) return '';
  const hc = Math.round(p.win * 100);
  const list = p.reasons.length ? `<ul class="tps-why">${p.reasons.map(([ic, b, sm]) => `<li><span class="ic">${esc(ic)}</span><span><b>${esc(b)}</b><small>${esc(sm)}</small></span></li>`).join('')}</ul>`
    : '<p class="label">Keine besonderen Gründe: klarer Favorit, wenig auf dem Spiel.</p>';
  return `<section class="tps-pre" aria-label="Darum lohnt es sich">
    <h3>${isTopGame(m, g) ? `<span class="top-b">${STAR_SVG}Topspiel</span>` : ''}Darum lohnt es sich${kzQ('topspiel', 'Topspiel')}</h3>
    <div class="tps-pred"><span>${esc(short(g.home))}</span><span class="tps-bar" role="img" aria-label="Siegchance ${esc(name(m, g.home))} ${hc} Prozent"><i style="width:${hc}%"></i></span><span>${esc(short(g.away))}</span></div>
    <p class="box-note small">Prognose: ${Math.abs(p.margin) < 0.5 ? 'ausgeglichen' : `${esc(name(m, p.margin >= 0 ? g.home : g.away))} +${de1(Math.abs(p.margin))}`} · Siegchance ${esc(name(m, g.home))} ${hc} %, ${esc(name(m, g.away))} ${100 - hc} %</p>
    ${list}
    <p class="box-note small">Aus Tabelle, Korbdifferenz pro Spiel, Form und letztem Duell, mit Heimvorteil. Eine Schätzung, keine Wettquote.</p></section>`;
}

// Eine Spielzeile: Heim | Resultat, Live-Stand oder Anspielzeit | Gast
// Zeitraum eines Spieltags, z. B. «Di 25. – Fr 28. Nov.» (ein Tag: «Do 27. Nov.»)
function roundSpan(gs) {
  const ds = [...new Set(gs.map((g) => g.date))].sort();
  if (!ds.length) return '';
  const f = (d, mon) => new Intl.DateTimeFormat('de-CH', { weekday: 'short', day: 'numeric', ...(mon ? { month: 'short' } : {}), timeZone: 'Europe/Zurich' }).format(new Date(`${d}T12:00:00Z`)).replace(/^([A-Za-zÄÖÜäöü]{2})\.,?/, '$1');
  return ds.length === 1 ? f(ds[0], true) : `${f(ds[0], ds[0].slice(5, 7) !== ds.at(-1).slice(5, 7))} – ${f(ds.at(-1), true)}`;
}
function gameRow(m, g, hl) {
  const done = g.status === 'final', kt = kits(g.home, g.away);
  const side = (c, win, away) => {
    const cls = `side${away ? ' away' : ''}${done ? (win ? ' win' : ' lose') : ''}${FAV.includes(c) ? ' fav' : ''}`;
    return `<div class="${cls}" style="${kt[away ? 1 : 0]}">${logo(m, c)}<span class="nm"><span class="full">${esc(name(m, c))}</span><span class="short">${esc(shortName(m, c))}</span><small>${esc(rec(m, c))}</small></span></div>`;
  };
  const kr = isKrimi(g), top = isTopGame(m, g);
  const mid = g.status === 'final' ? `<span class="result num${hl ? ' hl' : ''}${kr ? ' krimi' : ''}"${kr ? ` title="${esc(krimiWhy(g))}"` : ''}><span>${g.hs} : ${g.as}</span>${kr ? `<small class="krimi-b">${FLAME_SVG}Krimi</small>` : ''}</span>`
    : g.status === 'live' ? `<span class="result live num"><small><i class="live-dot" aria-hidden="true"></i>${esc(liveLabel(g) || 'Live')}</small>${g.hs} : ${g.as}</span>`
    : `<span class="result open num${top ? ' top' : ''}"><small>${esc(rel(g.date))}</small>${esc(g.time)}${top ? `<small class="top-b">${STAR_SVG}Topspiel</small>` : ''}</span>`;
  const v = done ? mainVideo(g.code) : null;
  const midCol = v ? `<div class="g-mid">${mid}<button type="button" class="g-video" data-act="box-video" data-code="${g.code}" aria-label="Spielzusammenfassung ansehen, ${mmss(v.d)}" title="Spielzusammenfassung">${CAM_SVG}${PLAY_SVG}<span class="num">${mmss(v.d)}</span></button></div>` : mid;
  const row = el('div', `game${g.status === 'live' ? ' is-live' : ''}${top ? ' is-top' : ''}${FAV.includes(g.home) || FAV.includes(g.away) ? ' fav' : ''}`, side(g.home, g.hs > g.as, false) + midCol + side(g.away, g.as > g.hs, true));
  boxTarget(row, m, g);
  return row;
}

// ---------- Linke Spalte: deine Teams ----------
function niceStep(range) { for (const s of [5, 10, 20, 25, 50, 100, 200]) if (range / s <= 4) return s; return 500; }
function chartHtml(m, c) {
  const cum = []; let s = 0;
  (m.hist[c] || []).forEach((x) => { s += x.d; cum.push({ v: s, w: x.w }); });
  const total = m.st[c]?.d || 0;
  const head = `<div class="chart-head"><span class="chart-title">Korbdifferenz ${esc(short(c))}</span><span class="chart-value num">${total > 0 ? '+' : ''}${total}</span></div>`;
  if (!cum.length) return `${head}<p class="label">Noch keine Spiele.</p>`;
  const vals = cum.map((p) => p.v).concat([0]);
  const step = niceStep((Math.max(...vals) - Math.min(...vals)) || 10);
  const lo = Math.floor(Math.min(...vals) / step) * step;
  let hi = Math.ceil(Math.max(...vals) / step) * step; if (hi === lo) hi = lo + step;
  const X0 = 42, X1 = 248, Y0 = 18, Y1 = 140;
  const y = (v) => Y1 - (v - lo) / (hi - lo) * (Y1 - Y0);
  const x = (i) => (cum.length === 1 ? (X0 + X1) / 2 : X0 + 8 + i * (X1 - X0 - 8) / (cum.length - 1));
  let grid = '', labels = '';
  for (let v = lo; v <= hi; v += step) {
    grid += `<line x1="${X0}" y1="${y(v).toFixed(1)}" x2="${X1}" y2="${y(v).toFixed(1)}"/>`;
    labels += `<text x="${X0 - 6}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${v > 0 ? '+' : ''}${v}</text>`;
  }
  const pts = cum.map((p, i) => `${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`);
  const base = y(Math.max(lo, Math.min(0, hi))).toFixed(1);
  const dots = cum.map((p, i) => (i === cum.length - 1 ? `<circle cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="4.5" class="c-end"/>`
    : p.w ? '' : `<circle cx="${x(i).toFixed(1)}" cy="${y(p.v).toFixed(1)}" r="4" class="c-loss"/>`)).join('');
  return `${head}<svg viewBox="0 0 260 150" role="img" aria-label="Kumulierte Korbdifferenz nach Spieltag: ${cum.map((p) => (p.v > 0 ? '+' : '') + p.v).join(', ')}. Rote Punkte sind Niederlagen.">
    <defs><linearGradient id="area-${c}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="c-area" stop-opacity="0.55"/><stop offset="1" class="c-area" stop-opacity="0"/></linearGradient></defs>
    <g class="c-grid">${grid}</g>${labels}
    <path d="M${pts.join(' L')} L${x(cum.length - 1).toFixed(1)} ${base} L${x(0).toFixed(1)} ${base} Z" fill="url(#area-${c})"/>
    <path d="M${pts.join(' L')}" class="c-line"/>${dots}</svg>`;
}

function nextHtml(m, c) {
  const g = m.games.find((x) => x.status !== 'final' && (x.home === c || x.away === c) && x.at > Date.now() - 4 * 3600e3);
  if (!g) return `<div class="who">${logo(m, c)}<div><span class="label">Nächstes Spiel</span><strong>Noch nicht im Spielplan</strong></div></div>`;
  const home = g.home === c, opp = home ? g.away : g.home;
  const when = g.status === 'live' ? `<span class="live-text"><i class="live-dot" aria-hidden="true"></i>${g.hs}:${g.as}</span><small>${esc(liveLabel(g) || 'Live')}</small>`
    : `${esc(rel(g.date))} ${esc(g.time)}<small>Spieltag ${g.round} · ${home ? 'Heimspiel' : 'Auswärts'}</small>`;
  return `<div class="who"><span class="pair" aria-hidden="true">${logo(m, c)}${logo(m, opp)}</span>
      <div><span class="label">${g.status === 'live' ? 'Läuft gerade' : 'Nächstes Spiel'} · ${esc(short(c))}</span><strong>${home ? 'gegen ' : 'bei '}${esc(name(m, opp))}</strong></div></div>
    <div class="next-foot"><button type="button" class="btn-ghost" data-act="open-next" data-r="${g.round}">Spielplan</button><div class="when num">${when}</div></div>`;
}

function renderLeft(m) {
  const left = $('#left');
  const chips = FAV.map((c) => `<button type="button" class="chip" style="--c:${favColor(c)};${kit(c)}" data-team="${c}" aria-pressed="${c === sel}" aria-label="${esc(fullName(m, c))}, ${esc(rec(m, c))}"><b>${esc(short(c))}</b><span>${esc(rec(m, c))}</span></button>`).join('');
  const star = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3 6.5 7 .8-5.2 4.8 1.4 7L12 17.6 5.8 21l1.4-7L2 9.3l7-.8z"/></svg>';
  const cards = [...FAV].sort((a, b) => (m.st[a]?.rank || 99) - (m.st[b]?.rank || 99)).filter((c) => m.st[c]).map((c) => {
    const t = m.st[c], form = (m.hist[c] || []).slice(-5);
    return `<article class="team-card" style="${kit(c)}" data-act="team" data-c="${c}" role="button" tabindex="0" aria-label="Teamseite ${esc(name(m, c))}"><span class="rank">${t.rank === 1 ? star : ''}<span>Platz <span class="rk">${t.rank}</span></span></span><span class="tname">${esc(name(m, c))}</span>
      <span class="rec num">${esc(rec(m, c))}</span>
      <span class="form" role="img" aria-label="Form: ${form.map((f) => (f.w ? 'Sieg' : 'Niederlage')).join(', ')}">${form.map((f) => `<i${f.w ? '' : ' class="l"'}>${f.w ? 'S' : 'N'}</i>`).join('')}</span></article>`;
  }).join('');
  left.innerHTML = `<section class="panel chart" style="${kit(sel)}" aria-label="${esc(fullName(m, sel))}, Korbdifferenz über die Saison">${chartHtml(m, sel)}</section>
    <div class="chips" role="group" aria-label="Team wählen">${chips}</div>
    <section class="panel next" aria-label="Nächstes Spiel">${nextHtml(m, sel)}</section>
    <div class="sec-head"><h2>Deine Teams</h2><span class="label">Form · letzte 5</span></div>
    <div class="teams">${cards}</div>`;
}

// ---------- Bestenlisten ----------
const CATS = [['pts', 'Punkte'], ['reb', 'Rebounds'], ['ast', 'Assists'], ['pir', 'PIR'], ['eff', 'Effizienz'], ['ts', 'TS%'], ['stl', 'Steals'], ['blk', 'Blocks'], ['fg3m', 'Dreier']];
// TS% und Effizienz-Wert gibt es erst, wenn die Funktion euroleague das Feld ts liefert
const hasTs = () => (players?.players || []).some((p) => p.ts > 0);
const cats = () => CATS.filter(([k]) => (k !== 'ts' && k !== 'eff') || hasTs());
// Nur Spieler mit mindestens der Hälfte der Spiele des fleissigsten Spielers (sonst führt jemand mit einem einzigen Spiel)
function qualified() {
  const list = players?.players || [];
  const maxGp = Math.max(1, ...list.map((p) => p.gp));
  return list.filter((p) => p.gp >= Math.max(1, Math.floor(maxGp / 2)));
}
// ---------- Effizienz-Wert: PIR, angepasst an die Wurfeffizienz (TS%) ----------
// Wert = PIR × (1 + ½ × (TS% ÷ Schnitt − 1)); der Schnitt ist punktegewichtet über alle Spieler der Bestenliste.
// Die Abweichung vom Schnitt zählt nur zur Hälfte, damit der PIR die Hauptrolle behält.
let effCache = { src: null, avg: 0, rank: new Map() };
function effData() {
  if (effCache.src === players) return effCache;
  const list = qualified().filter((p) => p.ts > 0);
  const shots = list.reduce((s, p) => s + p.pts / p.ts, 0);
  const avg = shots ? list.reduce((s, p) => s + p.pts, 0) / shots : 0;
  list.forEach((p) => { p.eff = avg ? Math.round(p.pir * (1 + (p.ts / avg - 1) / 2) * 10) / 10 : 0; });
  const rank = new Map([...list].sort((a, b) => b.eff - a.eff).map((p, i) => [p.id, i + 1]));
  effCache = { src: players, avg, rank, n: list.length };
  return effCache;
}
const STAT_INFO = {
  pir: ['PIR', 'Performance Index Rating, der offizielle Bewertungswert der EuroLeague', () => `<p class="box-note">Fasst die Leistung eines Spielers in einer Zahl zusammen.</p>
    <p class="box-note"><b>Plus:</b> Punkte, Rebounds, Assists, Steals, eigene Blocks, gezogene Fouls<br><b>Minus:</b> verfehlte Würfe und Freiwürfe, Ballverluste, selbst geblockte Würfe, begangene Fouls</p>
    <p class="box-note">Einordnung pro Spiel: um 10 solide, ab 15 sehr gut, über 20 Spitzenklasse. Schwäche: Verteidigung ohne Statistik-Eintrag zählt nicht, und Grosse sammeln leichter Punkte.</p>`],
  ts: ['TS%', 'True Shooting Percentage', (avg) => `<p class="box-note">Misst, wie effizient ein Spieler punktet. Anders als die normale Wurfquote berücksichtigt sie, dass Dreier mehr wert sind und Freiwürfe auch Punkte bringen.</p>
    <p class="box-note"><b>Formel:</b> Punkte ÷ (2 × (Würfe + 0,44 × Freiwürfe))</p>
    <p class="box-note">Einordnung: Schnitt der Bestenliste ${de1(avg)} %, ab 62 % sehr effizient, unter 52 % schwach. Center, die nah am Korb abschliessen, kommen oft auf über 70 %.</p>`],
  eff: ['Effizienz-Wert', 'Eigener Wert dieser Seite aus PIR und TS%', (avg) => `<p class="box-note"><b>Formel:</b> PIR × (1 + ½ × (TS% ÷ ${de1(avg)} % − 1))</p>
    <p class="box-note">Grundlage ist der PIR. Wer effizienter trifft als der Schnitt der Bestenliste (${de1(avg)} % TS), bekommt einen Bonus, wer schlechter trifft, einen Abzug. Die Abweichung zählt nur zur Hälfte: 10 % besser als der Schnitt ergibt 5 % mehr.</p>
    <p class="box-note">Beispiel: PIR 15 und 10 % über dem Schnitt → 15 × 1,05 = 15,8. Auf der Spielerseite steht die Rechnung für jeden Spieler.</p>`],
};
// Verweis auf die Seite «Kennzahlen erklärt» (kennzahlen.html, Abschnitt per #id)
const kzLink = (id, label) => `<a class="kz-link" href="kennzahlen.html#${id}">${label}<span aria-hidden="true"> ›</span></a>`;
const kzQ = (id, what) => `<a class="kz-q" href="kennzahlen.html#${id}" aria-label="Erklärung: ${what}" title="Erklärung">?</a>`;
function openStatInfo(k) {
  const info = STAT_INFO[k];
  if (!info) return;
  const dlg = $('#infoDlg');
  dlg.innerHTML = `<div class="box-in"><div class="box-top"><h2 id="infoTitle">${info[0]}</h2><button type="button" class="box-close" data-act="info-close" aria-label="Schliessen">×</button></div>
    <p class="box-note small">${info[1]}</p>${info[2](effData().avg)}${kzLink(k, 'Alle Kennzahlen erklärt')}</div>`;
  if (!dlg.open) dlg.showModal();
}
function leaderTeaser(m) {
  if (!players) return 'Top-Scorer, Rebounds, Assists und mehr.';
  const top = [...qualified()].sort((a, b) => b.pts - a.pts)[0];
  return top ? `${top.name} (${short(top.team)}) führt mit ${String(top.pts).replace('.', ',')} Punkten pro Spiel.` : 'Top-Scorer, Rebounds, Assists und mehr.';
}
const num1 = (v) => (Number.isInteger(v) ? `${v}` : String(v).replace('.', ','));
function playerImg(p, cls = 'pimg') {
  return /^https:\/\/media-cdn\.(incrowdsports\.com|cortextech\.io)\//.test(p.img || '') ? `<img class="${cls}" src="${esc(p.img)}" alt="" loading="lazy">` : `<span class="${cls} none" aria-hidden="true"></span>`;
}
function leadersHtml(m) {
  if (!players) return `<p class="label">${esc(playersError || 'Lade Spielerstatistik …')}</p>`;
  const [cat, label] = cats().find((c) => c[0] === leaderState.cat) || CATS[0];
  if (hasTs()) effData();
  const list = qualified().filter((p) => (cat !== 'ts' && cat !== 'eff') || p.ts > 0).filter((p) => !leaderState.fav || FAV.includes(p.team)).sort((a, b) => b[cat] - a[cat] || b.gp - a.gp).slice(0, 10);
  const unit = cat === 'ts' ? '%' : 'pro Spiel';
  return `<div class="cats" role="group" aria-label="Kategorie">${cats().map(([k, l]) => `<button type="button" data-act="leader-cat" data-cat="${k}" aria-pressed="${k === cat}">${l}</button>`).join('')}</div>
    <label class="fav-only"><input type="checkbox" data-act="leader-fav" ${leaderState.fav ? 'checked' : ''}> Nur deine Teams</label>
    <ol class="leaders">${list.map((p, i) => `<li><span class="rk num">${i + 1}</span>${playerImg(p)}<span class="who"><b>${playerBtn(p)}</b><small><button type="button" class="team-link" data-act="team" data-c="${esc(p.team)}">${esc(name(m, p.team))}</button> · ${p.gp} Spiele</small></span><span class="val num">${cat === 'ts' || cat === 'eff' ? de1(p[cat]) : num1(p[cat])}<small>${unit}</small></span></li>`).join('') || '<li class="label">Keine Spieler.</li>'}</ol>
    <p class="standings-note">${STAT_INFO[cat] ? `<button type="button" class="info-link" data-act="stat-info" data-k="${cat}">Was ist ${label === 'Effizienz' ? 'der Effizienz-Wert' : label}? ⓘ</button> ` : ''}${label}${cat === 'ts' ? '' : ' pro Spiel'}, nur Spieler mit mindestens der Hälfte der Spiele. <a href="https://www.euroleaguebasketball.net/en/euroleague/stats/" target="_blank" rel="noopener">Alle Statistiken der EuroLeague ↗</a></p>`;
}

// ---------- Mitte: Spieltag ----------
function cardFor(g) {
  const kh = KEYS[g.home] || [], ka = KEYS[g.away] || [];
  return (news?.items || []).findIndex((it) => {
    const t = (it.title || '').toLowerCase();
    return kh.some((k) => t.includes(k)) && ka.some((k) => t.includes(k));
  });
}

// Letzte Zeichen jeder Fallblatt-Anzeige, damit nur geänderte Blätter umklappen
const lastFlaps = new Map();

// Neben dem „Spiel des Tages“: bester Spieler jedes Teams (nach PIR) und die Viertel – aus dem Spielbericht.
// Solange der lädt (oder falls er fehlt), steht dort die Basketball-Grafik.
let heroBox = { code: 0, data: null };
function heroDuel(m, g) {
  if (heroBox.code !== g.code) {
    heroBox = { code: g.code, data: null };
    const url = testData ? `box-${g.code}.json` : `${DATA_URL}?game=${g.code}`;
    fetch(url, { headers: testData ? {} : { apikey: SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(20000) })
      .then((res) => res.json()).then((d) => {
        if (heroBox.code !== g.code || !Array.isArray(d?.teams) || !d.teams.some((t) => t.players?.length)) return;
        heroBox.data = d;
        if (!document.body.classList.contains('needs-profile')) render();
      }).catch(() => {});
    if (!players) loadPlayers().then(() => { if (heroBox.data && !document.body.classList.contains('needs-profile')) render(); });
  }
  const b = heroBox.data;
  if (!b) return `<div class="hero-art" aria-hidden="true">${HERO_ART}</div>`;
  const codes = [g.home, g.away], win = g.hs > g.as ? 0 : 1;
  const card = (t, i) => {
    const p = [...(t.players || [])].sort((x, y) => y.pir - x.pir || y.pts - x.pts)[0];
    if (!p) return '';
    const img = (players?.players || []).find((x) => x.id && x.id === p.id)?.img || '';
    const photo = /^https:\/\/media-cdn\.(incrowdsports\.com|cortextech\.io)\//.test(img) ? `<img class="duel-photo" src="${esc(img)}" alt="" loading="lazy">` : '';
    return `<div class="duel-pl${i === win ? ' win' : ''}" style="--team:${TEAM_COLOR[codes[i]] || favColor(codes[i])};${kits(...codes)[i]}">${photo}
      <span class="duel-pir num">${p.pir}<small>PIR</small></span><span class="duel-who">${playerBtn(p, codes[i])}</span>
      <small>${p.pts} Pkt · ${p.reb} Reb · ${p.ast} Ass</small></div>`;
  };
  const qs = b.quarters || [];
  const n = Math.max(...qs.map((q) => q.filter((v) => v != null).length), 0);
  const qhead = Array.from({ length: n }, (_, k) => `<span class="h">${k < 4 ? `${k + 1}.` : `V${k - 3}`}</span>`).join('');
  const qrow = (i) => `<span class="t">${logo(m, codes[i], 'xxs')}${esc(short(codes[i]))}</span>${Array.from({ length: n }, (_, k) => {
    const a = qs[i]?.[k] ?? 0, o = qs[1 - i]?.[k] ?? 0;
    return `<span class="c${a > o ? ' w' : ''}">${a}</span>`; }).join('')}<b class="c">${i ? g.as : g.hs}</b>`;
  return `<div class="hero-duel"><div class="duel">${b.teams.slice(0, 2).map(card).join('')}</div>
    ${n ? `<div class="qline num" style="--n:${n}" role="table" aria-label="Punkte pro Viertel"><span></span>${qhead}<span></span>${qrow(0)}${qrow(1)}</div>` : ''}</div>`;
}

const HERO_ART ='<svg viewBox="0 0 300 240"><path d="M70 170a95 95 0 1 1 170 -40" fill="none" stroke="#5B7CFA" stroke-width="10" stroke-linecap="round" opacity="0.9"/><path d="M60 150a95 95 0 0 0 40 50" fill="none" stroke="#5B7CFA" stroke-width="10" stroke-linecap="round" opacity="0.5"/><ellipse cx="150" cy="212" rx="70" ry="10" fill="#1B1C38" opacity="0.6"/><circle cx="150" cy="118" r="72" fill="#E8935F"/><circle cx="150" cy="118" r="72" fill="none" stroke="#C86F3B" stroke-width="3"/><path d="M78 118h144M150 46v144M100 66c22 26 22 78 0 104M200 66c-22 26-22 78 0 104" fill="none" stroke="#4A2210" stroke-width="5" stroke-linecap="round"/><ellipse cx="124" cy="86" rx="22" ry="12" fill="#FFFFFF" opacity="0.18" transform="rotate(-30 124 86)"/></svg>';

function renderCenter(m) {
  const center = $('#center');
  const now = Date.now();
  const today = zDate(new Date());
  const nx = m.upcoming[0];
  const parts = [];

  // Oben: alle Spiele der nächsten (oder gerade laufenden) Runde, je mit Tag und Datum
  const liveGame = m.games.find((g) => g.status === 'live');
  const round = liveGame ? liveGame.round : nx ? nx.round : m.lastPlayed;
  const roundGames = round ? [...m.rounds[round]].sort((a, b) => a.at - b.at) : [];
  const running = roundGames.some((g) => g.status !== 'pre');
  const dayLabel = (key) => { const [y, mo, d] = key.split('-'); return `${WD[new Date(Date.UTC(+y, +mo - 1, +d, 12)).getUTCDay()]} ${+d}.${+mo}.`; };
  // Laufende Spiele stehen gross in den Live-Boxen darunter, oben nur die übrigen
  const chips = roundGames.filter((g) => g.status !== 'live').map((g) => {
    const mid = g.status === 'final' ? `${g.hs}:${g.as}` : g.time;
    const fav = FAV.includes(g.home) || FAV.includes(g.away), kt = kits(g.home, g.away);
    return `<div class="day-game${g.status === 'final' ? ' done' : ''}${g.date === today ? ' is-today' : ''}${fav ? ' fav' : ''}" ${boxAttrs(m, g)} title="${esc(fullName(m, g.home))} – ${esc(fullName(m, g.away))}">
      <span class="t" style="${kt[0]}">${logo(m, g.home, 'xs')}<b>${esc(short(g.home))}</b></span><span class="mid num"><small class="when">${g.date === today ? 'Heute' : esc(dayLabel(g.date))}</small>${esc(mid)}</span><span class="t away" style="${kt[1]}"><b>${esc(short(g.away))}</b>${logo(m, g.away, 'xs')}</span></div>`;
  }).join('');
  const liveNow = !!liveGame;
  parts.push(`<section class="today" aria-label="Spiele von Spieltag ${round || ''}">
    <div class="today-head"><h2>${round ? `Spieltag ${round} <span>· ${running ? 'läuft' : 'nächste Runde'} · ${roundGames.length} ${roundGames.length === 1 ? 'Spiel' : 'Spiele'}</span>` : 'Keine Spiele angesetzt'}</h2>
      ${data ? `<span class="stand${liveNow ? ' is-live' : ''}">${liveNow ? 'Live · ' : ''}Stand ${esc(zTime(new Date(data.updated)))}</span>` : ''}</div>
    ${chips ? `<div class="day-games" data-keep-scroll="today">${chips}</div>` : ''}</section>`);

  if (dataError) parts.push(`<p class="notice">${esc(dataError)}</p>`);

  // Laufen gerade Spiele, ersetzen sie das „Spiel des Tages“: gleiche Box, eine pro Spiel, seitlich wischbar
  const finals = m.lastPlayed ? m.rounds[m.lastPlayed].filter((g) => g.status === 'final') : [];
  const lives = m.games.filter((g) => g.status === 'live');
  if (lives.length) {
    // Als Fallblatt-Anzeige: ganze Tafel antippbar (öffnet den Spielbericht); geänderte Blätter klappen um
    const cards = lives.map((g) => {
      const n = Number((/\d+/.exec(g.period || '') || [])[0]);
      const running = n >= 1 && /^\d{1,2}:\d\d$/.test(g.clock || '') && g.clock !== '00:00';
      const state = running ? (n > 4 ? 'Verlängerung' : `${n}. Viertel`) : (liveLabel(g) || 'Live');
      const clock = running ? g.clock.replace(/^0(?=\d:)/, '') : '';
      const chars = [...String(g.hs).padStart(3, ' '), ...String(g.as).padStart(3, ' '), ...clock];
      const before = lastFlaps.get(g.code) || [];
      lastFlaps.set(g.code, chars);
      let i = 0;
      const tiles = (str) => `<span class="flaps">${[...str].map((ch) => {
        const flip = before.length && before[i] !== ch; i += 1;
        return `<span class="flap${ch === ':' ? ' sep' : ''}${flip ? ' flip' : ''}">${ch === ' ' ? '' : esc(ch)}</span>`;
      }).join('')}</span>`;
      return `<section class="live-hero" ${boxAttrs(m, g)}>
      <div class="flap-row" style="${kits(g.home, g.away)[0]}">${logo(m, g.home, 'sm')}<span class="flap-name">${esc(name(m, g.home))}</span>${tiles(String(g.hs).padStart(3, ' '))}</div>
      <div class="flap-row" style="${kits(g.home, g.away)[1]}">${logo(m, g.away, 'sm')}<span class="flap-name">${esc(name(m, g.away))}</span>${tiles(String(g.as).padStart(3, ' '))}</div>
      <div class="flap-bar"><span class="flap-q"><i class="live-dot" aria-hidden="true"></i>${esc(state)}<span class="flap-round">&nbsp;· Spieltag ${g.round}</span></span>
        <span class="flap-clock">${clock ? tiles(clock) : ''}<span class="flap-more" aria-hidden="true">›</span></span></div></section>`;
    }).join('');
    parts.push(`<div class="hero-scroll${lives.length > 1 ? ' multi' : ''}" data-keep-scroll="live" aria-label="Live-Spiele">${cards}</div>`);
  }

  // Spiel des Tages: spannendstes Spiel im letzten Spieltag mit Resultaten – das knappste, bei gleichem Abstand das punktreichere
  // Spannung: Server-Bewertung (exc – Führungswechsel, Comeback, Verlängerung …); ohne Bewertung das knappste, dann punktreichere Spiel
  const thrill = (a, b) => (typeof a.exc === 'number' && typeof b.exc === 'number'
    ? b.exc - a.exc || Math.abs(a.hs - a.as) - Math.abs(b.hs - b.as) || (b.hs + b.as) - (a.hs + a.as) || b.at - a.at
    : Math.abs(a.hs - a.as) - Math.abs(b.hs - b.as) || (b.hs + b.as) - (a.hs + a.as) || b.at - a.at);
  const big = lives.length ? null : [...finals].sort(thrill)[0];
  if (big) {
    const ci = cardFor(big);
    parts.push(`<section class="hero" aria-label="Spiel des Tages">
      ${heroDuel(m, big)}
      <div class="hero-info"><h2>Spiel des Tages</h2><div class="score" ${boxAttrs(m, big)}>
        <div class="team" style="${kits(big.home, big.away)[0]}"><span class="pts num">${big.hs}</span><span class="tn">${logo(m, big.home, 'xs')}${esc(name(m, big.home))}</span></div>
        <span class="arrow" aria-hidden="true">»</span>
        <div class="team" style="${kits(big.home, big.away)[1]}"><span class="pts num">${big.as}</span><span class="tn">${logo(m, big.away, 'xs')}${esc(name(m, big.away))}</span></div></div>
        <div class="hero-actions"><span class="pill-dark num">${big.hs}:${big.as} <span class="dim">· ${esc(big.excWhy || `nur ${Math.abs(big.hs - big.as)} ${Math.abs(big.hs - big.as) === 1 ? 'Punkt' : 'Punkte'} Unterschied`)} · Spieltag ${big.round}</span></span>
        ${ci >= 0 ? `<button type="button" class="btn-accent" data-act="show-news" data-i="${ci}">Zur Meldung <span aria-hidden="true">↓</span></button>` : ''}</div></div></section>`);
  }

  // Kacheln
  const [leader, second] = m.table;
  const same = second ? m.table.filter((t) => t !== leader && t.s === second.s && t.n === second.n).length : 0;
  const tabTxt = leader && leader.s + leader.n ? `${esc(name(m, leader.c))} führt mit ${leader.s}–${leader.n}${second ? `, dahinter ${same > 1 ? `${same} Teams` : esc(name(m, second.c))} mit ${second.s}–${second.n}` : ''}.` : 'Rangliste der EuroLeague.';
  parts.push(`<div class="tiles">
    <button type="button" class="tile t-blue" data-act="toggle-table" aria-expanded="${open.table}" aria-controls="tableBox"><svg viewBox="0 0 120 120" aria-hidden="true"><path d="M34 18h52v22c0 18-12 30-26 30S34 58 34 40z" fill="#8FA6FF"/><path d="M34 26H18c0 16 8 24 18 26M86 26h16c0 16-8 24-18 26" fill="none" stroke="#8FA6FF" stroke-width="8" stroke-linecap="round"/><rect x="52" y="68" width="16" height="18" fill="#7D96FF"/><rect x="36" y="86" width="48" height="14" rx="5" fill="#A9BBFF"/></svg>${m.st[mainTeam()]?.rank ? `<span class="tk-only tk-big">${m.st[mainTeam()].rank}.</span>` : ''}<strong>Tabelle</strong><p>${tabTxt}</p></button>
    <button type="button" class="tile t-coral" data-act="toggle-leaders" aria-expanded="${open.leaders}" aria-controls="leadersBox"><svg viewBox="0 0 120 120" aria-hidden="true"><rect x="18" y="62" width="20" height="38" rx="6" fill="#FF9AA0"/><rect x="50" y="40" width="20" height="60" rx="6" fill="#FFB4B8"/><rect x="82" y="18" width="20" height="82" rx="6" fill="#FF9AA0"/></svg>${players ? `<span class="tk-only tk-big">${num1(Math.max(0, ...qualified().map((p) => p.pts)))}</span>` : ''}<strong>Bestenlisten</strong><p>${esc(leaderTeaser(m))}</p></button>
    <button type="button" class="tile t-violet" data-act="stats" aria-haspopup="dialog"><svg viewBox="0 0 120 120" aria-hidden="true"><path d="M18 14v88h88" fill="none" stroke="#C9B6FF" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="44" cy="74" r="9" fill="#9C78FF"/><circle cx="66" cy="50" r="9" fill="#C9B6FF"/><circle cx="90" cy="30" r="9" fill="#9C78FF"/><circle cx="84" cy="70" r="9" fill="#C9B6FF"/></svg>${m.st[mainTeam()] ? `<span class="tk-only tk-big">${m.st[mainTeam()].d > 0 ? '+' : ''}${m.st[mainTeam()].d}</span>` : ''}<strong>Team-Analyse</strong><p>Wer ist wirklich stark, und wer lebt von der Bank?</p></button>
    <button type="button" class="tile t-teal tile-wide" data-act="facts" aria-haspopup="dialog"><svg viewBox="0 0 120 120" aria-hidden="true"><path d="M60 4v7M24 18l5 5M96 18l-5 5M10 50h7M103 50h7" stroke="#6FD6C9" stroke-width="6" stroke-linecap="round"/><path d="M41 75.7A32 32 0 1 1 79 75.7c-4 3-6 7-6 11.3v3H47v-3c0-4.3-2-8.3-6-11.3z" fill="#6FD6C9"/><path d="M50 58l10 9 10-9M60 67v21" fill="none" stroke="#0E5E57" stroke-width="6" stroke-linecap="round" stroke-linejoin="round"/><rect x="46" y="94" width="28" height="8" rx="4" fill="#3FB5A7"/><rect x="51" y="105" width="18" height="7" rx="3.5" fill="#3FB5A7"/></svg><strong>Nice things to know</strong><p>${esc(factsTeaser())}</p><span class="tile-go" aria-hidden="true">›</span></button></div>`);
  center.innerHTML = parts.join('');

  // Tabelle (aus allen Resultaten berechnet)
  const tableBox = el('section', 'standings-wrap'); tableBox.id = 'tableBox'; tableBox.hidden = !open.table;
  tableBox.innerHTML = `<table class="standings-table"><thead><tr><th>#</th><th class="team-h">Team</th><th><abbr title="Spiele">Sp</abbr></th><th><abbr title="Siege">S</abbr></th><th><abbr title="Niederlagen">N</abbr></th><th class="pts"><abbr title="Korbdifferenz">+/-</abbr></th><th class="ha"><abbr title="Bilanz zu Hause">Heim</abbr></th><th class="ha"><abbr title="Bilanz auswärts">Ausw.</abbr></th><th class="streak-h"><abbr title="Serie: S = Siege, N = Niederlagen am Stück">Serie</abbr></th><th class="form-h"><abbr title="Letzte 5 Spiele, das neuste rechts">Form</abbr></th></tr></thead>
    <tbody>${m.table.map((t) => `<tr class="${t.rank <= 6 ? 'zone-po' : t.rank <= 10 ? 'zone-pi' : ''}${t.rank === 6 ? ' line-po' : t.rank === 10 ? ' line-pi' : ''}${FAV.includes(t.c) ? ' fav' : ''}" style="${kit(t.c)}"><td class="pos">${t.rank}</td><td class="team"><button type="button" class="team-link" data-act="team" data-c="${t.c}">${logo(m, t.c, 'xxs')}${esc(name(m, t.c))}</button></td><td>${t.s + t.n}</td><td>${t.s}</td><td>${t.n}</td><td class="pts">${t.d > 0 ? '+' : ''}${t.d}</td><td class="ha">${t.hs}–${t.hn}</td><td class="ha">${t.as}–${t.an}</td><td class="streak ${t.streak.startsWith('S') ? 'win' : 'loss'}">${esc(t.streak)}</td><td class="form-c">${formDots(m, t.c)}</td></tr>`).join('')}</tbody></table>
    <p class="zones"><span class="z-po">Platz 1–6: Playoffs</span><span class="z-pi">Platz 7–10: Play-in</span></p>
    <p class="standings-note">Aus allen Resultaten berechnet; bei gleicher Bilanz zählen die direkten Duelle, sobald alle gespielt sind, sonst die Korbdifferenz. Team antippen öffnet die Teamseite.</p>`;
  center.appendChild(tableBox);


  // Bestenlisten (Saisonwerte pro Spiel)
  const leadersBox = el('section', 'leaders-box'); leadersBox.id = 'leadersBox'; leadersBox.hidden = !open.leaders; leadersBox.setAttribute('aria-label', 'Bestenlisten');
  leadersBox.innerHTML = leadersHtml(m);
  center.appendChild(leadersBox);

  // Resultate eines Spieltags: zuerst der letzte mit Resultaten, mit den Pfeilen blättert man durch alle Runden
  if (m.lastPlayed) {
    const nrs = Object.keys(m.rounds).map(Number).sort((a, b) => a - b);
    const shown = nrs.includes(roundSel) ? roundSel : m.lastPlayed, at = nrs.indexOf(shown);
    const gs = m.rounds[shown];
    const pl = gs.filter((g) => g.status === 'final');
    const big = [...pl].sort(thrill)[0];
    const total = nrs.length, pos = at + 1;
    const arrow = (dir, to, label) => `<button type="button" class="round-btn" id="round-${dir}" data-act="round" data-r="${to ?? ''}"${to == null ? ' disabled' : ''} aria-label="${label}">${dir === 'prev' ? '‹' : '›'}</button>`;
    center.appendChild(el('div', 'stats-head', `<div class="round-nav">${arrow('prev', nrs[at - 1], 'Vorheriger Spieltag')}<div class="rn-mid"><h2 class="rn-top">Spieltag ${shown}<span class="rn-of">von ${total}</span></h2><small class="rn-sub">${esc(roundSpan(gs))} · ${pl.length} von ${gs.length} gespielt</small><div class="rn-bar" role="img" aria-label="Spieltag ${pos} von ${total}"><i style="width:${Math.round(pos / total * 100)}%"></i></div></div>${arrow('next', nrs[at + 1], 'Nächster Spieltag')}</div>`));
    const withVideo = gs.filter((g) => g.status === 'final' && mainVideo(g.code));
    if (withVideo.length) {
      const strip = el('section', 'vstrip', `<div class="vstrip-list" data-keep-scroll="videos">${withVideo.map((g) => {
        const v = mainVideo(g.code);
        return `<button type="button" class="vcard" data-act="box-video" data-code="${g.code}" aria-label="Highlights ${esc(name(m, g.home))} gegen ${esc(name(m, g.away))}, ${mmss(v.d)}">
          <span class="vposter"><img src="${ytThumb(v.id)}" alt="" loading="lazy"><span class="vplay">${PLAY_SVG}</span><span class="vdur num">${mmss(v.d)}</span></span>
          <b>${esc(short(g.home))} – ${esc(short(g.away))}</b><small class="num">${g.hs}:${g.as}</small></button>`;
      }).join('')}</div>`);
      strip.setAttribute('aria-label', 'Highlights');
      center.appendChild(strip);
    }
    const list = el('div', 'games');
    gs.forEach((g) => list.appendChild(gameRow(m, g, g === big)));
    center.appendChild(list);
  }

}

// ---------- Rechts: News ----------
function dkey(s) { const p = String(s || '').split('.'); return p.length === 3 ? p[2] + p[1] + p[0] : ''; }
// News als Zeitstrahl: pro Tag (an dem die Meldung in der App erschien) nach Uhrzeit, farbiger Punkt pro Thema; Antippen klappt den Text auf.
// Thema (Farbe + Symbol) und Team (Logo) kommen aus dem Tag der Meldung, z. B. „Verletzung · Real Madrid“.
const NEWS_ICON = {
  inj: '<path d="M12 5v14M5 12h14"/>', tr: '<path d="M7 7h11l-3-3M17 17H6l3 3"/>', q: '<path d="M7 11h4v6H5v-4a6 6 0 0 1 2-4M15 11h4v6h-6v-4a6 6 0 0 1 2-4"/>',
  res: '<path d="M4 6h16v12H4zM12 6v12"/>', ser: '<path d="m3 17 6-6 4 4 8-8"/><path d="M15 7h6v6"/>', cal: '<rect x="4" y="5" width="16" height="15" rx="2"/><path d="M4 10h16M9 3v4M15 3v4"/>',
  eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  cup: '<path d="M8 4h8v5a4 4 0 0 1-8 0zM8 6H5a3 3 0 0 0 3 3M16 6h3a3 3 0 0 1-3 3M12 13v4M9 20h6"/>',
  money: '<circle cx="12" cy="12" r="9"/><path d="M15 9.5c-.6-1-1.7-1.5-3-1.5-1.7 0-3 .9-3 2s1.3 1.7 3 2 3 .9 3 2-1.3 2-3 2c-1.3 0-2.4-.5-3-1.5M12 6.5v11"/>', globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18"/>',
};
const NEWS_CAT = { Verletzung: ['coral', 'inj'], Verletzungen: ['coral', 'inj'], Transfer: ['blue-hi', 'tr'], Transfergerücht: ['blue-hi', 'tr'], Zitat: ['violet-hi', 'q'], Resultat: ['green', 'res'], Spielbericht: ['green', 'res'],
  Serie: ['gold', 'ser'], Rekord: ['gold', 'ser'], Spielplan: ['orange', 'cal'], Vorschau: ['blue-hi', 'eye'],
  // Themen, die die News-Aufgabe tatsächlich schreibt
  Liga: ['violet-hi', 'globe'], Stimmen: ['gold', 'q'], Trainer: ['gold', 'q'], Finanzen: ['green', 'money'], Pokal: ['orange', 'cup'] };
// Filter: Schlüssel → Themen, die dazugehören («Stimmen» schreibt die News-Aufgabe als «Stimmen» oder «Trainer», älter als «Zitat»)
const NEWS_FILTERS = [['', 'Alle', []], ['fav', '★ Meine Teams', []], ['Verletzung', 'Verletzungen', ['Verletzung', 'Verletzungen']], ['Transfer', 'Transfers', ['Transfer', 'Transfergerücht']], ['Stimmen', 'Stimmen', ['Stimmen', 'Trainer', 'Zitat']]];
const filterCats = (k) => NEWS_FILTERS.find((f) => f[0] === k)?.[2] || [];

function newsInfo(it) {
  const [cat = '', teamTxt = ''] = String(it.tag || '').split(' · ');
  const hay = teamTxt.toLowerCase();
  const team = Object.keys(KEYS).find((c) => KEYS[c].some((k) => hay.includes(k.trim()))) || '';
  const [color, ic] = NEWS_CAT[cat] || ['faint', 'globe'];
  if (!NEWS_CAT[cat] && cat && cat === teamTxt) return { cat: 'Klub', teamTxt, team, color, ic, quote: '', who: '' };
  const quote = /«([^»]+)»/.exec(it.title || '');
  return { cat, teamTxt, team, color, ic, quote: quote ? quote[1] : '', who: quote ? String(it.title).split(/\s(?:nach|vor|über)\s|:/)[0] : '' };
}
const newsCat = (n) => `<span class="nf-cat" style="--c:var(--${n.color})"><svg viewBox="0 0 24 24" aria-hidden="true">${NEWS_ICON[n.ic]}</svg>${esc(n.cat)}${n.teamTxt ? ` · ${esc(n.teamTxt)}` : ''}</span>`;
const newsWhen = (it, todayCH) => { const [d, t] = String(it.time || '').split(' · '); return d === todayCH ? `Heute ${t || ''}` : d ? `${d.slice(0, 6)} ${t || ''}` : ''; };
const newsActs = (it, i) => `<span class="nf-acts"><button type="button" class="share-btn" data-act="share" data-i="${i}" aria-label="Meldung teilen: ${esc(it.title)}">${icon('share', '')}Teilen</button>
  <a href="${esc(/^https:\/\//.test(it.url) ? it.url : '#')}" target="_blank" rel="noopener">${esc(it.source)} ↗</a></span>`;

// ---------- Neu seit dem letzten Besuch (auf dem Gerät) ----------
// Gesehen = aufgeklappt, vorgelesen oder «Alle gelesen». Beim allerersten Öffnen gilt alles Vorhandene als gelesen.
const newsKey = (it) => String(it.url || it.title || '');
let newsSeen = null;
function newsSeenSet() {
  if (newsSeen) return newsSeen;
  try { const v = JSON.parse(store.get('el-news-seen', 'null')); newsSeen = Array.isArray(v) ? new Set(v) : null; } catch { newsSeen = null; }
  if (!newsSeen && news?.items?.length) { newsSeen = new Set(news.items.map(newsKey)); newsSaveSeen(true); }
  return newsSeen || new Set();
}
function newsSaveSeen(stamp) {
  const keep = new Set((news?.items || []).map(newsKey));
  const arr = [...(newsSeen || [])].filter((k) => keep.has(k)).slice(-300);
  store.set('el-news-seen', JSON.stringify(arr));
  if (stamp) store.set('el-news-seen-at', String(Date.now()));
}
// Zahl am Reiter «News»: ungelesene Meldungen, die beim letzten Öffnen der News noch nicht da waren. Öffnen = weg.
function newsBadge() {
  const badge = $('#newsBadge');
  if (!badge) return;
  let ack; try { ack = new Set(JSON.parse(store.get('el-news-badge', 'null')) || []); } catch { ack = new Set(); }
  const n = (news?.items || []).filter((it) => newsUnread(it) && !ack.has(newsKey(it))).length;
  badge.textContent = n; badge.hidden = !n || tab === 'news'; badge.setAttribute('aria-label', `${n} neue Meldungen`);
}
function newsBadgeAck() { store.set('el-news-badge', JSON.stringify((news?.items || []).map(newsKey))); newsBadge(); }
function newsMarkRead(keys, stamp = false) { const set = newsSeenSet(); keys.forEach((k) => set.add(k)); newsSaveSeen(stamp); }
const newsUnread = (it) => !newsSeenSet().has(newsKey(it));

// ---------- «Heute in N Minuten»: Meldungen vorlesen (Stimme des Geräts, Web Speech) ----------
const BRIEF_RATES = [1, 1.2, 1.4, 0.9];
const brief = { on: false, i: 0, list: [], token: 0, rate: Number(store.get('el-brief-rate', '1')) || 1 };
const canSpeak = () => typeof window.speechSynthesis !== 'undefined' && typeof window.SpeechSynthesisUtterance !== 'undefined';
function briefItems() {
  const items = news?.items || [];
  const unread = items.filter(newsUnread);
  if (unread.length) return unread.slice(0, 12);
  const newest = items.map((i) => i.firstShown).sort((a, b) => dkey(b).localeCompare(dkey(a)))[0];
  return items.filter((i) => i.firstShown === newest).slice(0, 12);
}
function briefVoice() {
  const vs = speechSynthesis.getVoices();
  return vs.find((v) => /de-CH/i.test(v.lang)) || vs.find((v) => /^de/i.test(v.lang) && /premium|enhanced|anna|petra|markus/i.test(v.name)) || vs.find((v) => /^de/i.test(v.lang)) || null;
}
function briefSpeak() {
  const it = brief.list[brief.i];
  if (!it) { briefStop(); return; }
  const tok = ++brief.token;
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(`${it.title}. ${it.text || ''}`);
  u.lang = 'de-DE'; const v = briefVoice(); if (v) u.voice = v; u.rate = brief.rate;
  u.onend = () => { if (tok !== brief.token || !brief.on) return; newsMarkRead([newsKey(it)]); brief.i += 1; if (brief.i < brief.list.length) briefSpeak(); else briefStop(true); };
  speechSynthesis.speak(u);
  renderFeed();
}
function briefStart() {
  if (!canSpeak()) return;
  const a = $('#podAudio'); if (a && !a.paused) a.pause();
  if (!brief.list.length || brief.i >= brief.list.length) Object.assign(brief, { list: briefItems(), i: 0 });
  brief.on = true; briefSpeak();
}
function briefStop(done = false) {
  brief.token += 1; brief.on = false;
  if (canSpeak()) speechSynthesis.cancel();
  if (done) { brief.list = []; brief.i = 0; toast('Alle Meldungen vorgelesen'); }
  renderFeed();
}
function briefHtml() {
  if (!canSpeak()) return '';
  const list = brief.list.length ? brief.list : briefItems();
  if (!list.length) return '';
  const words = list.reduce((n, it) => n + `${it.title} ${it.text || ''}`.split(/\s+/).length, 0);
  const min = Math.max(1, Math.round(words / 150 / brief.rate));
  const unread = (news?.items || []).filter(newsUnread).length;
  const sub = brief.on ? `läuft · Meldung ${brief.i + 1} von ${list.length}` : brief.list.length ? `pausiert · Meldung ${brief.i + 1} von ${list.length}` : `${list.length} ${unread ? 'neue ' : ''}${list.length === 1 ? 'Meldung' : 'Meldungen'} zum Anhören`;
  return `<div class="brief${brief.on ? ' on' : ''}"><button type="button" class="brief-main" data-act="${brief.on ? 'brief-pause' : 'brief-play'}" aria-label="${brief.on ? 'Vorlesen anhalten' : 'Meldungen vorlesen'}">${brief.on ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>' : PLAY_SVG}</button>
    <span class="brief-txt"><b>${brief.on || brief.list.length ? 'Vorlesen' : `Heute in ${min} ${min === 1 ? 'Minute' : 'Minuten'}`}</b><small>${esc(sub)}</small></span>
    ${brief.on || brief.list.length ? `<button type="button" class="brief-btn" data-act="brief-prev" aria-label="Vorherige Meldung">⏮</button><button type="button" class="brief-btn" data-act="brief-next" aria-label="Nächste Meldung">⏭</button>` : ''}
    <button type="button" class="brief-btn rate" data-act="brief-rate" aria-label="Tempo">${String(brief.rate).replace('.', ',')}×</button></div>`;
}

function renderFeed() {
  const items = news?.items || [];
  const newest = items.map((i) => i.firstShown).sort((a, b) => dkey(b).localeCompare(dkey(a)))[0] || '';
  const todayCH = zDate(new Date()).split('-').reverse().join('.');
  const nNew = items.filter((i) => i.firstShown === newest).length;
  $('#feedHead').innerHTML = `<span><span class="live" aria-hidden="true"></span>${newest === todayCH ? 'Neu heute' : `Neu am ${esc(newest)}`} · ${nNew}</span>
    <button type="button" class="feed-search-btn" data-act="news-search" aria-expanded="${feedState.search}" aria-controls="feedTools" aria-label="News durchsuchen">${icon('search')}</button>`;
  const q = feedState.q.trim().toLowerCase();
  const all = items.map((it, i) => ({ it, i, n: newsInfo(it) }));
  const counts = { fav: all.filter((x) => FAV.includes(x.n.team)).length };
  for (const [k, , cats] of NEWS_FILTERS) if (cats.length) counts[k] = all.filter((x) => cats.includes(x.n.cat)).length;
  const chipList = NEWS_FILTERS.map(([k, l]) => [k, l, k ? counts[k] : items.length]);
  const chips = `<div class="nf-chips" role="group" aria-label="Thema">${chipList.map(([k, l, n]) => `<button type="button" data-act="news-cat" data-cat="${k}" aria-pressed="${feedState.cat === k}">${l} <i class="num">${n}</i></button>`).join('')}</div>`;
  const list = all.filter(({ it, n }) => (!feedState.cat || (feedState.cat === 'fav' ? FAV.includes(n.team) : filterCats(feedState.cat).includes(n.cat)))
    && (!q || `${it.tag} ${it.title} ${it.text}`.toLowerCase().includes(q)));
  // Gruppen = Tag, an dem die Meldung in der App erschien; darin nach Veröffentlichung, neuste zuoberst.
  // Erschien die Meldung schon früher, steht ihr Datum klein unter der Uhrzeit.
  const yestCH = zDate(new Date(Date.now() - 864e5)).split('-').reverse().join('.');
  const dayLabel = (d) => (d === todayCH ? 'Heute' : d === yestCH ? 'Gestern' : d ? d.replace(/^0?(\d+)\.0?(\d+)\..*$/, '$1.$2.') : 'Älter');
  const pub = (it) => { const [d = '', t = ''] = String(it.time || '').split(' · '); return { d, t, k: dkey(d) + t }; };
  const groups = new Map();
  for (const x of list) { const g = x.it.firstShown || ''; if (!groups.has(g)) groups.set(g, []); groups.get(g).push(x); }
  const item = ({ it, i, n }, shown) => {
    const p = pub(it);
    const open = feedState.expanded.has(i), unread = newsUnread(it);
    const early = p.d && p.d !== shown ? `<small>${esc(p.d.replace(/^0?(\d+)\.0?(\d+)\..*$/, '$1.$2.'))}</small>` : '';
    return `<li class="nf-tl-i${open ? ' is-open' : ''}${FAV.includes(n.team) ? ' fav' : ''}${unread ? ' unread' : ''}" id="news-${i}" style="--c:var(--${n.color});${n.team ? kit(n.team) : '--ka:var(--mc);--kb:var(--mx)'}">
      <time class="num">${esc(p.t)}${early}</time><span class="nf-dot" aria-hidden="true"><span class="tk-only">${n.team && data?.teams?.[n.team]?.crest ? crestImg(data.teams[n.team].crest) : `<svg viewBox="0 0 24 24">${NEWS_ICON[n.ic]}</svg>`}</span></span>
      <div class="nf-tl-main">${newsCat(n)}<button type="button" class="nf-tl-t" data-act="more" data-i="${i}" aria-expanded="${open}">${esc(it.title)}</button>
        ${open ? `<p>${esc(it.text)}</p><span class="nf-meta"><b>${esc(it.source)}</b><i aria-hidden="true"></i><span class="num">${esc(newsWhen(it, todayCH))}</span></span>${newsActs(it, i)}` : ''}</div></li>`;
  };
  const html = !list.length ? '<p class="feed-empty">Keine Meldung passt zur Suche.</p>'
    : [...groups].sort((a, b) => dkey(b[0]).localeCompare(dkey(a[0]))).map(([d, xs]) => `<h3 class="feed-divider">${dayLabel(d)} · ${xs.length}</h3>
      <ol class="nf-tl">${xs.sort((a, b) => pub(b.it).k.localeCompare(pub(a.it).k)).map((x) => item(x, d)).join('')}</ol>`).join('');
  const nUnread = items.filter(newsUnread).length, seenAt = Number(store.get('el-news-seen-at', '0'));
  const since = seenAt ? new Intl.DateTimeFormat('de-CH', { timeZone: 'Europe/Zurich', weekday: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(seenAt)).replace('.', '') : '';
  const newbar = nUnread ? `<div class="nf-newbar"><span class="nf-unread" aria-hidden="true"></span><span><b>${nUnread} neu</b>${since ? ` seit ${esc(since)}` : ''}</span><button type="button" data-act="news-allread">Alle gelesen</button></div>` : '';
  $('#feed').innerHTML = briefHtml() + newbar + chips + html;
  newsBadge();
}

// ---------- Zeichnen ----------
function render() {
  const m = model();
  applyMainKit();
  const keep = [...document.querySelectorAll('[data-keep-scroll]')].map((n) => [n.dataset.keepScroll, n.scrollLeft]);
  renderProfileMenu();
  renderLeft(m);
  renderCenter(m);
  for (const [k, x] of keep) { const n = document.querySelector(`[data-keep-scroll="${k}"]`); if (n) n.scrollLeft = x; }
}

function setTab(t, scroll = true) {
  tab = t;
  $('#app').dataset.tab = t;
  document.querySelectorAll('.el-seg [data-tab]').forEach((b) => { if (b.dataset.tab === t) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  store.set('el-tab', t);
  if (t === 'news' && news) newsBadgeAck(); else newsBadge();
  if (scroll) window.scrollTo(0, 0);
}

function showNews(i) {
  feedState.q = ''; feedState.cat = ''; $('#newsSearch').value = '';
  renderFeed();
  setTab('news', false);
  const card = document.getElementById(`news-${i}`);
  if (!card) return;
  card.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'center' });
  card.classList.remove('is-flash'); void card.offsetWidth; card.classList.add('is-flash');
}

async function share(i) {
  const it = news?.items?.[i]; if (!it) return;
  const text = `${it.title}\nQuelle (${it.source}): ${it.url}\n\nGefunden auf Sport-News Euroleague: ${location.href.split('?')[0]}`;
  try {
    if (navigator.share) { await navigator.share({ title: it.title, text, url: it.url }); return; }
  } catch { return; /* abgebrochen */ }
  try { await navigator.clipboard.writeText(text); toast('Text und Link kopiert'); } catch { toast('Kopieren nicht möglich'); }
}

let toastTimer;
function toast(msg, variant = '') {
  const t = $('#toast'); t.textContent = msg; t.hidden = false;
  t.classList.toggle('toast-accent', variant === 'accent');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { t.hidden = true; }, 2600);
}

// ---------- Spielbericht ----------
const boxState = { code: 0, data: null, error: '', team: 0, timer: null, shooter: '', shotV: 0, view: 'stats', vid: '', playing: false, topBy: 'pts', court: 'dots', topOpen: false, topTeam: 0, pppOpen: false, split: false };
const pct = (a) => (a[1] ? `${Math.round(a[0] / a[1] * 100)}%` : '–');
const ratio = (a) => `${a[0]}/${a[1]}`;

async function loadBox(code) {
  try {
    const url = testData ? `box-${code}.json` : `${DATA_URL}?game=${code}`;
    const res = await fetch(url, { headers: testData ? {} : { apikey: SUPABASE_ANON_KEY }, cache: 'no-store', signal: AbortSignal.timeout(20000) });
    const d = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(d?.teams)) throw new Error(d?.error || `Fehler ${res.status}`);
    if (boxState.code !== code) return;
    boxState.data = d; boxState.error = '';
  } catch {
    if (boxState.code === code) boxState.error = 'Der Spielbericht ist gerade nicht erreichbar.';
  }
}

function openBox(code, view = 'stats') {
  const dlg = $('#box');
  boxState.code = code; boxState.data = null; boxState.error = ''; boxState.team = 0; boxState.shooter = ''; boxState.shotV = 0;
  boxState.view = view; boxState.vid = ''; boxState.playing = false; boxState.topOpen = false; boxState.topTeam = 0;
  clearInterval(boxState.timer);
  renderBox();
  if (!dlg.open) dlg.showModal();
  const g = (data?.games || []).find((x) => x.code === code);
  if (!g) return;
  if (g.status === 'pre') { if (!players) loadPlayers().then(() => { if (boxState.code === code) renderBox(); }); return; }
  loadBox(code).then(renderBox);
  // Liga-Schnitt pro Zone für die Zonen-Ansicht der Wurfkarte
  if (!teamStats.data) loadTeamStats().then(() => { if (boxState.code === code && boxState.data) refreshShots(); });
  if (g.status === 'live') boxState.timer = setInterval(async () => {
    // Im Hintergrund nichts laden; nach dem Schlusspfiff aufhören
    if (document.visibilityState === 'hidden') return;
    await loadBox(code); await loadData(); renderBox(); render();
    if (boxState.code === code && boxState.data && !boxState.data.live && (data?.games || []).find((x) => x.code === code)?.status === 'final') clearInterval(boxState.timer);
  }, 30000);
}

// Inhalt in einen inneren Rahmen: ein Klick auf den Rand des Fensters (dialog selbst) schliesst es
const setBox = (dlg, html) => { dlg.classList.remove('split'); dlg.innerHTML = `<div class="box-in">${html}</div>`; };
// Am Laptop: Video links, Statistik rechts. Kopf, Video und Statistik werden einzeln gezeichnet: Ein Klick in der Statistik darf das
// laufende Video nicht anfassen (ein neu eingesetzter Player beginnt von vorne). vkey = gewähltes Video, läuft es, vorhandene Videos
const SPLIT_MQ = matchMedia('(min-width:1100px)');
function setSplit(dlg, code, head, vkey, video, stats) {
  let root = $('.bx-split', dlg);
  if (!root || root.dataset.code !== String(code)) {
    dlg.innerHTML = `<div class="box-in"><div class="bx-head"></div><div class="bx-split" data-code="${code}"><section class="bx-vid" aria-label="Videos"></section><section class="bx-stats" aria-label="Statistik"></section></div></div>`;
    root = $('.bx-split', dlg);
  }
  dlg.classList.add('split');
  $('.bx-head', dlg).innerHTML = head;
  const v = $('.bx-vid', root), st = $('.bx-stats', root), y = st.scrollTop;
  if (v.dataset.key !== vkey) { v.innerHTML = video(); v.dataset.key = vkey; }
  st.innerHTML = stats;
  st.scrollTop = y;
}
// Fenster breiter oder schmaler gezogen: Anordnung wechseln, aber nie während ein Video läuft (auch der Vollbild-Modus ändert die Breite)
SPLIT_MQ.addEventListener('change', () => { if ($('#box').open && !boxState.playing) renderBox(); });

function renderBox() {
  const dlg = $('#box');
  const m = model();
  const g = m.games.find((x) => x.code === boxState.code);
  if (!g) { dlg.textContent = ''; return; }
  const b = boxState.data;
  const status = g.status === 'live' ? `<span class="live-text"><i class="live-dot" aria-hidden="true"></i>Live${liveLabel(g) ? ` · ${esc(liveLabel(g))}` : ''}</span>`
    : g.status === 'final' ? 'Endstand' : `${esc(cap(rel(g.date)))} ${esc(g.time)}`;
  const kt = kits(g.home, g.away); // Farben für Vergleich und Verlauf (Trikot-Ansicht)
  dlg.style.setProperty('--hl', kt[0].split('--kl:')[1]); dlg.style.setProperty('--al', kt[1].split('--kl:')[1]);
  const head = `<div class="box-top"><h2 id="boxTitle">Spielbericht · Spieltag ${g.round}</h2><button type="button" class="box-close" data-act="box-close" aria-label="Schliessen">×</button></div>
    <div class="box-score">
      <button type="button" class="box-team" style="${kits(g.home, g.away)[0]}" data-act="team" data-c="${g.home}">${logo(m, g.home)}<b>${esc(name(m, g.home))}</b><small>${esc(rec(m, g.home))}</small></button>
      <div class="box-mid"><span class="num">${g.status === 'pre' ? '–:–' : `${g.hs} : ${g.as}`}</span><small>${status}</small>${isKrimi(g) ? `<small class="krimi-why">${FLAME_SVG}${esc(krimiWhy(g))}</small>` : ''}${tvWindow(g) ? tvLink('sm', g.status === 'live' ? 'Live auf EuroLeague TV' : 'Auf EuroLeague TV schauen') : ''}</div>
      <button type="button" class="box-team" style="${kits(g.home, g.away)[1]}" data-act="team" data-c="${g.away}">${logo(m, g.away)}<b>${esc(name(m, g.away))}</b><small>${esc(rec(m, g.away))}</small></button>
    </div>`;
  if (g.status === 'pre') {
    setBox(dlg, `${head}${previewHtml(m, g)}`);
    const duel = $('#duels', dlg);
    if (duel) m.games.filter((x) => x.status === 'final' && ((x.home === g.home && x.away === g.away) || (x.home === g.away && x.away === g.home))).forEach((x) => duel.appendChild(gameRow(m, x, false)));
    return;
  }
  // Nach Spielende: Videos des EuroLeague-Kanals als eigener Reiter
  const vids = g.status === 'final' ? videosOf(g.code) : [];
  if (!boxState.playing) boxState.split = SPLIT_MQ.matches;
  const split = boxState.split && vids.length > 0;
  const view = vids.length && !split ? boxState.view : 'stats';
  const seg = vids.length ? `<div class="seg box-view" role="group" aria-label="Ansicht"><button type="button" data-act="box-view" data-v="stats" aria-pressed="${view === 'stats'}">Statistik</button><button type="button" data-act="box-view" data-v="videos" aria-pressed="${view === 'videos'}">Videos <span class="num">${vids.length}</span></button></div>` : '';
  // body(seg): Statistik; seg = Umschalter Statistik/Videos, fällt neben dem Video weg
  const show = (body) => (split
    ? setSplit(dlg, g.code, head, [boxState.vid || vids[0].id, boxState.playing, ...vids.map((v) => v.id)].join('|'), () => videosHtml(m, g, vids), body(''))
    : setBox(dlg, `${head}${body(seg)}`));
  if (view === 'videos') {
    // Läuft das gewählte Video schon, nicht neu zeichnen (sonst beginnt es von vorne)
    if (boxState.playing && $('iframe', dlg)?.dataset.id === (boxState.vid || vids[0].id)) return;
    setBox(dlg, `${head}${seg}${videosHtml(m, g, vids)}`); return;
  }
  if (!b) { show((sg) => `${sg}<p class="box-note">${esc(boxState.error || 'Lade Statistik …')}</p>`); return; }
  const [th, ta] = b.teams;
  if (!th || !ta) { show((sg) => `${sg}<p class="box-note">Für dieses Spiel gibt es noch keine Statistik.</p>`); return; }

  // Viertel
  const qn = Math.max(b.quarters[0]?.length || 0, b.quarters[1]?.length || 0);
  const qLabel = (i) => (i < 4 ? `${i + 1}.` : `V${i > 4 ? i - 3 : ''}`);
  const qRow = (code, q) => `<tr><th scope="row">${esc(short(code))}</th>${Array.from({ length: qn }, (_, i) => `<td>${q?.[i] ?? '–'}</td>`).join('')}</tr>`;
  const quarters = qn ? `<table class="box-q num"><thead><tr><th></th>${Array.from({ length: qn }, (_, i) => `<th scope="col">${qLabel(i)}</th>`).join('')}</tr></thead>
    <tbody>${qRow(g.home, b.quarters[0])}${qRow(g.away, b.quarters[1])}</tbody></table>` : '';

  // Teamvergleich: Balken anteilig, bessere Seite hervorgehoben (bei Ballverlusten und Fouls ist weniger besser)
  const T = (t) => t.totals;
  // Punkte pro Angriff: Angriffe ≈ Wurfversuche + 0,44 × Freiwurfversuche − Offensiv-Rebounds + Ballverluste
  const poss = (t) => Math.max(0, T(t).fg2[1] + T(t).fg3[1] + 0.44 * T(t).ft[1] - T(t).oreb + T(t).tov);
  const ppp = (t) => (poss(t) ? T(t).pts / poss(t) : 0);
  const rows = [
    ['Punkte pro Angriff', ppp, (t) => `${ppp(t).toFixed(2).replace('.', ',')} <small>${Math.round(poss(t))} Angriffe</small>`],
    ['2-Punkte-Würfe', (t) => T(t).fg2[1] ? T(t).fg2[0] / T(t).fg2[1] : 0, (t) => `${pct(T(t).fg2)} <small>${ratio(T(t).fg2)}</small>`],
    ['3-Punkte-Würfe', (t) => T(t).fg3[1] ? T(t).fg3[0] / T(t).fg3[1] : 0, (t) => `${pct(T(t).fg3)} <small>${ratio(T(t).fg3)}</small>`],
    ['Freiwürfe', (t) => T(t).ft[1] ? T(t).ft[0] / T(t).ft[1] : 0, (t) => `${pct(T(t).ft)} <small>${ratio(T(t).ft)}</small>`],
    ['Rebounds', (t) => T(t).reb], ['Offensiv-Rebounds', (t) => T(t).oreb], ['Assists', (t) => T(t).ast],
    ['Steals', (t) => T(t).stl], ['Blocks', (t) => T(t).blk], ['Ballverluste', (t) => T(t).tov, null, true], ['Fouls', (t) => T(t).pf, null, true],
    ['Effizienz (PIR)', (t) => T(t).pir],
  ];
  const compare = rows.map(([label, val, show, lessBetter]) => {
    const a = val(th), c = val(ta), sum = Math.abs(a) + Math.abs(c) || 1;
    const better = a === c ? 0 : (a > c) !== Boolean(lessBetter) ? 1 : 2;
    return `<div class="cmp"><span class="cmp-v${better === 1 ? ' is-best' : ''}">${show ? show(th) : a}</span><span class="cmp-l">${label}</span><span class="cmp-v away${better === 2 ? ' is-best' : ''}">${show ? show(ta) : c}</span>
      <span class="cmp-bar" aria-hidden="true"><i style="width:${(Math.abs(a) / sum * 100).toFixed(1)}%"></i><i class="away" style="width:${(Math.abs(c) / sum * 100).toFixed(1)}%"></i></span></div>`;
  }).join('');

  // Spieler eines Teams
  const team = b.teams[boxState.team] || th;
  const top = Math.max(...team.players.map((p) => p.pts), 0);
  // Live und nach Spielende: die drei Besten des Spiels (beide Teams) nach Punkten oder Effizienz, in der Tabelle mit 1/2/3 markiert.
  // Live wird der Bericht alle 30 Sekunden neu gezeichnet, die Rangliste läuft also mit.
  // Die drei Besten pro Team (live und nach Spielende); in der Tabelle die Plätze innerhalb des gezeigten Teams
  const tops = g.status !== 'pre' ? topPlayers(b, boxState.topBy) : [];
  const rankOf = new Map((tops[boxState.team] || []).map((p, i) => [p, i + 1]));
  const players = team.players.map((p) => { const rk = rankOf.get(p); return `<tr class="${p.on && b.live ? 'on' : ''}${rk ? ` tp${rk}` : ''}">
      <td class="no">${esc(p.no)}</td><th scope="row" class="pl">${p.on && b.live ? '<i class="live-dot" aria-label="auf dem Feld"></i>' : ''}${rk ? `<span class="tp-rk r${rk}" aria-label="Platz ${rk}">${rk}</span>` : ''}${playerBtn(p, team.code)}${p.start ? '<small>S5</small>' : ''}</th>
      <td>${esc(p.min || '–')}</td><td class="${!rankOf.size && p.pts === top && top ? 'is-top' : ''}"><b>${p.pts}</b></td><td>${p.reb}</td><td>${p.ast}</td>
      <td>${ratio(p.fg2)}</td><td>${ratio(p.fg3)}</td><td>${ratio(p.ft)}</td><td>${p.stl}</td><td>${p.tov}</td><td>${p.blk}</td><td>${p.pf}</td><td><b>${p.pir}</b></td><td>${p.pm > 0 ? '+' : ''}${p.pm}</td></tr>`; }).join('');
  show((sg) => `${topPlayers(b, 'pts').some((l) => l.length) ? topPlayersHtml(m, g, b, tops) : ''}${sg}${quarters}${flowHtml(m, g, b)}
    <h3>Teamvergleich</h3><div class="cmp-head"><span>${esc(short(g.home))}</span><span>${esc(short(g.away))}</span></div><div class="cmp-list">${compare}</div>
    <details class="ppp-info box-note small" id="pppInfo"${boxState.pppOpen ? ' open' : ''}><summary>Was heisst «Punkte pro Angriff»?</summary>
      <p>Der Wert zeigt, wie viele Punkte ein Team im Schnitt aus einem Ballbesitz macht. Ein Angriff endet mit einem Wurf, Freiwürfen oder einem Ballverlust. Holt das Team den Abpraller selbst (Offensiv-Rebound), geht derselbe Angriff weiter.</p>
      <p>Weil beide Teams etwa gleich viele Angriffe haben, zeigt der Wert ehrlicher als die Punktzahl, wer besser angreift. Ein schnelles Spiel bringt viele Punkte, aber nicht unbedingt mehr pro Angriff. Anders als die Wurfquote zählt er auch Ballverluste, Offensiv-Rebounds und Freiwürfe mit.</p>
      <p>Berechnung: Angriffe = Wurfversuche + 0,44 × Freiwurfversuche − Offensiv-Rebounds + Ballverluste. Die 0,44 gibt es, weil nicht jeder Freiwurf einen eigenen Angriff beendet: Zwei Freiwürfe nach einem Foul zählen zusammen als ein Angriff, ein Bonus-Freiwurf nach einem Korb («And-one») als keiner. Punkte pro Angriff = Punkte ÷ Angriffe.</p>
      <p>Einordnung EuroLeague: unter 1,00 schwach · um 1,10 Durchschnitt · ab 1,20 sehr stark. Beispiel: 1,15 heisst 115 Punkte aus 100 Angriffen. Auf der Teamseite steht derselbe Wert für die ganze Saison als «Angriff».</p>${kzLink('ppp', 'Alle Kennzahlen erklärt')}</details>
    <h3>Spieler</h3>
    <div class="seg" role="group" aria-label="Team wählen">${b.teams.map((t, i) => `<button type="button" data-act="box-team" data-i="${i}" aria-pressed="${i === boxState.team}">${esc(name(m, i === 0 ? g.home : g.away))}</button>`).join('')}</div>
    ${team.coach ? `<p class="box-coach">Trainer: ${esc(team.coach)}</p>` : ''}
    ${shotsHtml(b, team)}
    <div class="pl-wrap"><table class="pl-table num"><thead><tr><th scope="col">#</th><th scope="col" class="pl">Spieler</th><th scope="col">Min</th><th scope="col">Pkt</th><th scope="col"><abbr title="Rebounds">Reb</abbr></th><th scope="col"><abbr title="Assists">Ass</abbr></th><th scope="col"><abbr title="2-Punkte-Würfe">2P</abbr></th><th scope="col"><abbr title="3-Punkte-Würfe">3P</abbr></th><th scope="col"><abbr title="Freiwürfe">FW</abbr></th><th scope="col"><abbr title="Steals">St</abbr></th><th scope="col"><abbr title="Ballverluste">BV</abbr></th><th scope="col"><abbr title="Blocks">Bl</abbr></th><th scope="col"><abbr title="Fouls">F</abbr></th><th scope="col"><abbr title="Effizienz">PIR</abbr></th><th scope="col">+/-</th></tr></thead>
    <tbody>${players}</tbody></table></div>
    <p class="box-note small">Quelle: EuroLeague. S5 = Startformation${b.live ? ', roter Punkt = gerade auf dem Feld. Aktualisiert sich alle 30 Sekunden' : ''}.</p>`);
}

// Top 3 pro Team nach gewählter Kategorie (Gleichstand: Punkte, bei Punkten PIR); nur Spieler mit Einsatz.
// Ausser bei Punkten und PIR zählen nur Spieler mit mindestens 1 (sonst stünden bei Fouls Spieler mit 0 in der Liste)
const TOP_BY = [['pts', 'Punkte', 'Pkt'], ['pir', 'PIR', 'PIR'], ['reb', 'Rebounds', 'Reb'], ['ast', 'Assists', 'Ass'], ['pf', 'Fouls', 'F'], ['tov', 'Ballverluste', 'BV']];
const topKey = (by) => (TOP_BY.some((c) => c[0] === by) ? by : 'pts');
function topPlayers(b, by) {
  const k1 = topKey(by), k2 = k1 === 'pts' ? 'pir' : 'pts';
  return b.teams.map((t) => t.players.filter((p) => ((p.min && p.min !== '00:00') || p.pts) && (k1 === 'pts' || k1 === 'pir' || p[k1] > 0))
    .sort((x, y) => (y[k1] - x[k1]) || (y[k2] - x[k2])).slice(0, 3));
}
// Zugeklappt: der Beste jedes Teams. Aufgeklappt: Team-Umschalter, «Nach» Punkte/PIR/Rebounds/Assists/Fouls/Ballverluste, drei Zeilen mit vier Kacheln
function topPlayersHtml(m, g, b, tops) {
  const by = topKey(boxState.topBy), ti = b.teams[boxState.topTeam] ? boxState.topTeam : 0, code = b.teams[ti].code;
  const unitOf = (k) => TOP_BY.find((c) => c[0] === k)[2];
  const val = (p) => p[by];
  // Kacheln: gewählte Kategorie zuerst, danach die übrigen aus Punkte/Reb/Ass/PIR
  const chipKeys = [by, ...['pts', 'reb', 'ast', 'pir'].filter((k) => k !== by)].slice(0, 4);
  const last = (n) => String(n).replace(/^.*?\.\s*/, '');
  const fg = (p) => `${p.fg2[0] + p.fg3[0]}/${p.fg2[1] + p.fg3[1]} FG · ${ratio(p.fg3)} 3P`;
  const items = tops.map((l, i) => (l[0] ? `<span class="tp-it"><span class="tp-tc">${esc(short(b.teams[i].code))}</span>${esc(last(l[0].name))} <em class="num">${val(l[0])}</em></span>` : '')).join('');
  const chip = (v, k) => `<span><b>${v}</b><small>${k}</small></span>`;
  const rows = tops[ti].map((p, i) => {
    const img = (players?.players || []).find((x) => x.id && x.id === p.id)?.img || '';
    return `<div class="tps-row${i === 0 ? ' first' : ''}" style="${kit(code)}">
      <span class="tp-av">${playerImg({ img })}<span class="tp-rk r${i + 1}" aria-hidden="true">${i + 1}</span></span>
      <span class="tp-nm"><b>${playerBtn(p, code)}</b><small class="num">${fg(p)}</small></span>
      <span class="tp-g4 num">${chipKeys.map((k) => chip(p[k], unitOf(k))).join('')}</span></div>`;
  }).join('');
  const teamSeg = `<div class="seg tp-teams" role="group" aria-label="Team">${b.teams.map((t, i) => `<button type="button" data-act="top-team" data-i="${i}" aria-pressed="${i === ti}">${esc(name(m, i === 0 ? g.home : g.away))}</button>`).join('')}</div>`;
  return `<details class="tp-box" id="topBox"${boxState.topOpen ? ' open' : ''}>
    <summary><span class="tp-lab">${b.live ? '<i class="live-dot" aria-hidden="true"></i>' : ''}Top 3</span><span class="tp-its">${items}</span><span class="tp-title">${b.live ? 'Aktuell beste Spieler pro Team' : 'Beste Spieler pro Team'}</span><span class="tp-chev" aria-hidden="true">›</span></summary>
    <div class="tp-body">${teamSeg}
      <div class="tp-sort" role="group" aria-label="Auswahl nach"><span>Nach</span>${TOP_BY.map(([k, l]) => `<button type="button" data-act="top-by" data-by="${k}" aria-pressed="${k === by}">${l}</button>`).join('')}</div>
      <div class="tp-list">${rows || '<p class="tp-more">Noch kein Spieler in dieser Kategorie.</p>'}</div>
      <p class="tp-more">Steals, Blocks und +/− stehen in der Spielertabelle.</p></div></details>`;
}

// Reiter „Videos“: gewähltes Video gross (lädt den Player von youtube-nocookie.com erst beim Antippen), die übrigen als Liste
// Player auf Englisch (hl=en, Sprache der Videos): sonst übersetzt YouTube Untertitel, Titel und teils den Ton automatisch ins Deutsche
function videosHtml(m, g, vids) {
  const cur = vids.find((v) => v.id === boxState.vid) || vids[0];
  const label = `${VIDEO_KIND[cur.k] || 'Video'} · ${name(m, g.home)} – ${name(m, g.away)}`;
  const stage = boxState.playing
    ? `<div class="vstage"><iframe data-id="${esc(cur.id)}" src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(cur.id)}?autoplay=1&playsinline=1&rel=0&cc_load_policy=0&cc_lang_pref=en&hl=en" title="${esc(label)}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe></div>`
    : `<button type="button" class="vstage" data-act="video-play" data-id="${esc(cur.id)}" aria-label="${esc(label)} abspielen, ${mmss(cur.d)}">
        <img src="${ytThumb(cur.id).replace('mqdefault', 'hqdefault')}" alt=""><span class="vplay lg">${PLAY_SVG}</span><span class="vstage-title">${esc(label)}</span><span class="vdur num">${mmss(cur.d)}</span></button>`;
  const rest = vids.filter((v) => v !== cur).map((v) => `<button type="button" class="vrow" data-act="video-play" data-id="${esc(v.id)}" aria-label="${esc(VIDEO_KIND[v.k] || 'Video')} abspielen, ${mmss(v.d)}">
      <span class="vposter"><img src="${ytThumb(v.id)}" alt="" loading="lazy"><span class="vplay">${PLAY_SVG}</span><span class="vdur num">${mmss(v.d)}</span></span>
      <span class="vrow-txt"><span class="vkind">${esc(VIDEO_KIND[v.k] || 'Video')}</span><b>${esc(v.t)}</b><small>${esc(cap(relAgo(v.at)))}</small></span></button>`).join('');
  return `${stage}<p class="vstage-meta">${esc(cur.t)}</p>${rest ? `<div class="vlist">${rest}</div>` : ''}
    <p class="box-note small">Videos: <a href="https://www.youtube.com/watch?v=${encodeURIComponent(cur.id)}" target="_blank" rel="noopener">EuroLeague auf YouTube</a>. Der Player lädt erst beim Antippen.</p>`;
}
function relAgo(iso) {
  const h = Math.round((Date.now() - Date.parse(iso)) / 3600e3);
  if (!Number.isFinite(h)) return '';
  if (h < 1) return 'gerade eben';
  if (h < 24) return `vor ${h} Std.`;
  const d = Math.round(h / 24);
  return d === 1 ? 'vor 1 Tag' : `vor ${d} Tagen`;
}

// Vorschau: Tabelle, Form, Heim/Auswärts, Duelle dieser Saison und Top-Spieler beider Teams
function formDots(m, c) {
  const f = (m.hist[c] || []).slice(-5);
  return `<span class="form" role="img" aria-label="Form: ${f.map((x) => (x.w ? 'Sieg' : 'Niederlage')).join(', ') || 'noch keine Spiele'}">${f.map((x) => `<i${x.w ? '' : ' class="l"'}>${x.w ? 'S' : 'N'}</i>`).join('')}</span>`;
}
function previewHtml(m, g) {
  const a = m.st[g.home] || {}, b = m.st[g.away] || {};
  const row = (label, va, vb, better) => `<div class="cmp"><span class="cmp-v${better === 1 ? ' is-best' : ''}">${va}</span><span class="cmp-l">${label}</span><span class="cmp-v away${better === 2 ? ' is-best' : ''}">${vb}</span></div>`;
  const cmpNum = (x, y, less) => (x === y ? 0 : (x > y) !== Boolean(less) ? 1 : 2);
  const duels = m.games.filter((x) => x.status === 'final' && ((x.home === g.home && x.away === g.away) || (x.home === g.away && x.away === g.home)));
  const tops = (c) => (players?.players || []).filter((p) => p.team === c && p.gp > 0).sort((x, y) => y.pir - x.pir).slice(0, 3);
  const topList = (c) => `<div class="tops"><h4>${esc(name(m, c))}</h4>${players ? (tops(c).map((p) => `<div class="top">${playerImg(p)}<span><b>${playerBtn(p, c)}</b><small>${num1(p.pts)} Pkt · ${num1(p.reb)} Reb · ${num1(p.ast)} Ass · PIR ${num1(p.pir)}</small></span></div>`).join('') || '<p class="label">Noch keine Werte.</p>') : `<p class="label">${esc(playersError || 'Lade …')}</p>`}</div>`;
  return `${topReasonHtml(m, g)}<h3>Vorschau</h3><div class="cmp-head"><span>${esc(short(g.home))}</span><span>${esc(short(g.away))}</span></div><div class="cmp-list">
      ${row('Tabellenplatz', a.rank ? `${a.rank}.` : '–', b.rank ? `${b.rank}.` : '–', cmpNum(a.rank || 99, b.rank || 99, true))}
      ${row('Bilanz', esc(rec(m, g.home)), esc(rec(m, g.away)), cmpNum((a.s || 0) - (a.n || 0), (b.s || 0) - (b.n || 0)))}
      ${row('Korbdifferenz', `${(a.d || 0) > 0 ? '+' : ''}${a.d || 0}`, `${(b.d || 0) > 0 ? '+' : ''}${b.d || 0}`, cmpNum(a.d || 0, b.d || 0))}
      ${row(`${esc(short(g.home))} zu Hause · ${esc(short(g.away))} auswärts`, `${a.hs || 0}–${a.hn || 0}`, `${b.as || 0}–${b.an || 0}`, 0)}
      ${row('Serie', esc(a.streak || '–'), esc(b.streak || '–'), 0)}
      ${row('Form', formDots(m, g.home), formDots(m, g.away), 0)}
    </div>
    <h3>Duelle diese Saison</h3><div class="games" id="duels"></div>${duels.length ? '' : '<p class="label">Noch kein Duell in dieser Saison.</p>'}
    <h3>Top-Spieler (nach PIR)</h3><div class="tops-wrap">${topList(g.home)}${topList(g.away)}</div>
    <p class="box-note small">Die Spielstatistik erscheint, sobald das Spiel läuft.</p>`;
}

// Wurfkarte: halbes Spielfeld (FIBA-Masse in cm, Korb bei 0/0, y Richtung Mittellinie), Treffer gefüllt, Fehlwürfe als Ring
// Halbes Spielfeld (cm, Korb bei 0/0, y Richtung Mittellinie)
function courtSvg(dots, label) {
  return `<svg class="court" viewBox="-760 -170 1520 1090" role="img" aria-label="${esc(label)}">
      <rect class="ct-floor" x="-750" y="-157.5" width="1500" height="1070"/>
      <rect class="ct-line" x="-245" y="-157.5" width="490" height="580"/>
      <circle class="ct-line" cx="0" cy="422.5" r="180"/>
      <path class="ct-line" d="M-660 -157.5 V141.5 A675 675 0 0 0 660 141.5 V-157.5"/>
      <path class="ct-line" d="M-125 0 A125 125 0 0 0 125 0"/>
      <line class="ct-line" x1="-90" y1="-37.5" x2="90" y2="-37.5"/>
      <circle class="ct-line" cx="0" cy="0" r="22.5"/>
      ${dots}</svg>`;
}
// Wurfkarte der ganzen Saison auf der Spielerseite, mit Quoten nach Zone
function playerShotsHtml(d) {
  const all = d.shots || [];
  if (!all.length) return '';
  const made = all.filter((x) => x.m).length;
  return `<div class="pc-court"><h4>Wurfkarte der Saison <small class="num">${made}/${all.length} getroffen</small></h4>
    <div id="plShotBody" class="shots-body">${shotChartHtml(all, playerState, 'pl', 'Wurfkarte der Saison')}</div></div>`;
}

// Nur Feld und Summen: beim Wechsel des Spielers wird allein dieser Teil ersetzt. Das Auswahlfeld darf nicht neu gezeichnet
// und fokussiert werden, sonst klappt es auf dem iPhone gleich wieder auf.
// Zweier in der Zone (Rechteck 490 × 580 cm ab Grundlinie, Korb bei 0/0) oder ausserhalb, dazu Dreier.
// Die Linie gehört zur Zone, und der Punkt markiert nur ungefähr den Standort: bis 15 cm ausserhalb zählt noch als Zone
const ZONE_TOL = 15;
const shotKind = (x) => (x.v === 3 ? '3' : Math.abs(x.x) <= 245 + ZONE_TOL && x.y <= 422.5 + ZONE_TOL ? 'z' : 'm');
const SHOT_KIND = { z: ['2P Zone', 'Zweier in der Zone'], m: ['2P aussen', 'Zweier ausserhalb der Zone'], 3: ['3P', 'Dreier'] };
// Gemeinsame Wurfkarte für Spielbericht (ns 'box') und Spielerseite (ns 'pl'): Umschalter Zonen/Würfe, Feld, Kacheln als Filter
function shotChartHtml(list, st, ns, label) {
  const league = teamStats.data?.zones?.rim ? teamStats.data.zones : null;
  const zoned = st.court === 'zones' && league;
  const cnt = (k) => { const l = list.filter((x) => shotKind(x) === k); return [l.filter((x) => x.m).length, l.length]; };
  const shown = list.filter((x) => !st.shotV || shotKind(x) === st.shotV);
  const dots = [...shown].sort((a, b) => a.m - b.m).map((x) => (x.m ? `<circle class="shot made" cx="${x.x}" cy="${x.y}" r="26"/>` : `<circle class="shot miss" cx="${x.x}" cy="${x.y}" r="22"/>`)).join('');
  const seg = league ? `<div class="seg" role="group" aria-label="Darstellung der Wurfkarte">${[['zones', 'Zonen'], ['dots', 'Würfe']].map(([k, l]) => `<button type="button" data-act="shot-court" data-ns="${ns}" data-k="${k}" aria-pressed="${(zoned ? 'zones' : 'dots') === k}">${l}</button>`).join('')}</div>` : '';
  const tile = (k) => { const c = cnt(k); const on = !zoned && st.shotV === k;
    return `<button type="button" class="shot-t" data-act="shot-v" data-ns="${ns}" data-v="${k}" aria-pressed="${on}" aria-label="${on ? 'Wieder alle Würfe zeigen' : `Nur ${SHOT_KIND[k][1]} zeigen`}"><span>${SHOT_KIND[k][0]}</span><b class="num">${c[1] ? Math.round(c[0] / c[1] * 100) : 0} %</b><small class="num">${c[0]}/${c[1]}</small></button>`; };
  const legend = zoned
    ? `<div class="zone-scale"><span>Kälter als Liga</span><span class="zone-sw" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<i style="background:var(--z${i})"></i>`).join('')}</span><span>Heisser als Liga</span></div>`
    : '<p class="shots-sum"><span><i class="shot-key made"></i>Treffer</span><span><i class="shot-key miss"></i>Fehlwurf</span><span>ohne Freiwürfe</span></p>';
  return `${seg}${zoned ? zoneCourt(list, league) : courtSvg(dots, `${label}: ${shown.filter((x) => x.m).length} von ${shown.length} Würfen getroffen`)}
    ${legend}<div class="shot-ts" role="group" aria-label="Würfe nach Art">${tile('z')}${tile('m')}${tile('3')}</div>
    ${zoned ? `<p class="box-note small">Die Farbe vergleicht jede Zone mit dem Liga-Schnitt. Grau heisst weniger als ${ZONE_MIN} Versuche, das ist zu wenig für eine Aussage.</p>` : ''}`;
}
function shotBodyHtml(b, team) {
  const list = (b.shots || []).filter((x) => x.t === team.code && (!boxState.shooter || x.p === boxState.shooter));
  return shotChartHtml(list, boxState, 'box', 'Wurfkarte');
}
function refreshShots(ns = 'box') {
  if (ns === 'pl') { const body = $('#plShotBody'); if (body && playerState.data) body.innerHTML = shotChartHtml(playerState.data.shots || [], playerState, 'pl', 'Wurfkarte der Saison'); return; }
  const b = boxState.data, team = b?.teams?.[boxState.team] || b?.teams?.[0], body = $('#shotBody');
  if (body && team) body.innerHTML = shotBodyHtml(b, team);
}
function shotsHtml(b, team) {
  const all = (b.shots || []).filter((x) => x.t === team.code);
  if (!all.length) return '';
  const shooters = [...new Set(all.map((x) => x.p))].sort((x, y) => x.localeCompare(y, 'de'));
  if (boxState.shooter && !shooters.includes(boxState.shooter)) boxState.shooter = '';
  return `<div class="shots"><div class="shots-head"><h4>Wurfkarte</h4>
      <label class="sr-only" for="shotPlayer">Spieler</label>
      <select id="shotPlayer"><option value="">Alle Spieler</option>${shooters.map((p) => `<option value="${esc(p)}"${p === boxState.shooter ? ' selected' : ''}>${esc(p)}</option>`).join('')}</select></div>
    <div class="shots-body" id="shotBody">${shotBodyHtml(b, team)}</div></div>`;
}

// ---------- Wurfzonen ----------
// Gleiche Einteilung wie shotZone in der Supabase-Funktion, sonst stimmt der Vergleich mit dem Liga-Schnitt nicht
const ZONE_MIN = 8;
function shotZone(x, y, v) {
  if (y > 900 || (x === 0 && y === 0)) return '';
  const side = x < 0 ? 'l' : 'r', angle = Math.atan2(Math.abs(x), y) * 180 / Math.PI;
  if (v === 3) return y < 141.5 ? `c3${side}` : angle < 22 ? 't3' : `w3${side}`;
  const d = Math.hypot(x, y);
  return d <= 150 ? 'rim' : d <= 300 ? 'short' : angle < 30 ? 'm2c' : `m2${side}`;
}
const ZONE_NAME = { rim: 'Am Ring', short: 'Zone', m2l: 'Mitteldistanz links', m2c: 'Mitteldistanz Mitte', m2r: 'Mitteldistanz rechts',
  c3l: 'Dreier Ecke links', c3r: 'Dreier Ecke rechts', w3l: 'Dreier Flügel links', w3r: 'Dreier Flügel rechts', t3: 'Dreier Mitte' };
function zoneCourt(all, league) {
  const z = {};
  for (const s of all) { const k = shotZone(s.x, s.y, s.v); if (!k) continue; (z[k] ||= [0, 0])[1]++; if (s.m) z[k][0]++; }
  const rate = (v) => (v?.[1] ? v[0] / v[1] * 100 : 0);
  const step = (d) => (d <= -10 ? 0 : d <= -4 ? 1 : d < 4 ? 2 : d < 10 ? 3 : 4);
  const fill = (k) => (!z[k] || z[k][1] < ZONE_MIN || !league[k]?.[1] ? 'var(--zn)' : `var(--z${step(rate(z[k]) - rate(league[k]))})`);
  const part = (k) => { const v = z[k] || [0, 0]; return `fill="${fill(k)}" class="zn"><title>${ZONE_NAME[k]}: ${v[0]}/${v[1]}, Liga ${Math.round(rate(league[k]))} %</title>`; };
  const ray = (deg, r = 1800) => { const t = deg * Math.PI / 180; return `${(r * Math.sin(t)).toFixed(0)},${(r * Math.cos(t)).toFixed(0)}`; };
  const wedge = (deg, s) => `0,0 ${ray(s * deg)} ${s * 1800},1800 ${s * 1800},-200 0,-200`;
  const label = (k, x, y) => { const v = z[k] || [0, 0]; return `<text class="zn-p num" x="${x}" y="${y}">${v[1] ? `${Math.round(rate(v))} %` : '–'}</text><text class="zn-n num" x="${x}" y="${y + 46}">${v[0]}/${v[1]}</text>`; };
  const corner = (k, x) => { const v = z[k] || [0, 0]; return `<text class="zn-n num" transform="translate(${x} 0) rotate(-90)" y="12">${v[0]}/${v[1]}</text>`; };
  return `<svg class="court zone-court" viewBox="-760 -170 1520 1090" role="img" aria-label="Trefferquote pro Zone im Vergleich zum Liga-Schnitt">
    <defs><clipPath id="znFloor"><rect x="-750" y="-157.5" width="1500" height="1070"/></clipPath>
      <clipPath id="znIn"><path d="M-660 -157.5 V141.5 A675 675 0 0 0 660 141.5 V-157.5Z"/></clipPath></defs>
    <g clip-path="url(#znFloor)">
      <polygon points="${wedge(22, 1)}" ${part('w3r')}</polygon><polygon points="${wedge(22, -1)}" ${part('w3l')}</polygon>
      <polygon points="0,0 ${ray(-22)} ${ray(0, 2000)} ${ray(22)}" ${part('t3')}</polygon>
      <rect x="-760" y="-170" width="100" height="311.5" ${part('c3l')}</rect><rect x="660" y="-170" width="100" height="311.5" ${part('c3r')}</rect>
      <g clip-path="url(#znIn)"><rect class="zn-base" x="-760" y="-170" width="1520" height="1100"/>
        <polygon points="${wedge(30, 1)}" ${part('m2r')}</polygon><polygon points="${wedge(30, -1)}" ${part('m2l')}</polygon>
        <polygon points="0,0 ${ray(-30)} ${ray(0, 2000)} ${ray(30)}" ${part('m2c')}</polygon></g>
      <circle r="300" ${part('short')}</circle><circle r="150" ${part('rim')}</circle></g>
    <rect class="zn-line" x="-750" y="-157.5" width="1500" height="1070"/><rect class="zn-line thin" x="-245" y="-157.5" width="490" height="580"/>
    <path class="zn-line" d="M-660 -157.5 V141.5 A675 675 0 0 0 660 141.5 V-157.5"/><circle class="zn-line" r="22.5"/><line class="zn-line" x1="-90" y1="-37.5" x2="90" y2="-37.5"/>
    ${label('rim', 0, 85)}${label('short', 0, 245)}${label('m2c', 0, 520)}${label('m2l', -455, 340)}${label('m2r', 455, 340)}${label('t3', 0, 800)}${label('w3l', -520, 720)}${label('w3r', 520, 720)}${corner('c3l', -705)}${corner('c3r', 705)}</svg>`;
}

// ---------- Spielverlauf und entscheidende Phase ----------
function runStory(m, g, f) {
  const r = f.runs[f.dec];
  if (!r) return '';
  const home = r.s > 0, team = esc(name(m, home ? g.home : g.away));
  const own = home ? r.ra : r.rb, opp = home ? r.rb : r.ra;
  const us = home ? r.f[0] : r.f[1], them = home ? r.f[1] : r.f[0], endUs = home ? r.to[0] : r.to[1], endThem = home ? r.to[1] : r.to[0];
  const who = r.who.map(esc), names = who.length > 1 ? `${who.slice(0, -1).join(', ')} und ${who.at(-1)}` : who[0] || '';
  const verb = us < them ? `dreht ein ${us}:${them}` : us === them ? `setzt sich beim ${us}:${them} ab` : `zieht beim ${us}:${them} davon`;
  return `<div class="run-story"><span class="k num">Entscheidende Phase · ${mmss(r.t0)} bis ${mmss(r.t1)}</span><b>${team} ${verb} mit einem ${own}:${opp}-Lauf</b>
    ${names ? `<span class="d num">${names} ${who.length > 1 ? 'treffen' : 'trifft'} in ${mmss(r.t1 - r.t0)} Minuten zum ${endUs}:${endThem}.</span>` : ''}</div>`;
}
function flowHtml(m, g, b) {
  const f = b.flow;
  if (!f?.ev?.length) return '';
  const W = 400, H = 190, l = 26, r = 8, t = 8, bt = 22;
  const top = Math.max(10, ...f.ev.map((e) => Math.abs(e[1] - e[2])));
  const mx = Math.ceil((top + 1) / 5) * 5, tick = mx > 20 ? 20 : 10;
  const X = (s) => l + s / f.end * (W - l - r), Y = (v) => t + (mx - v) / (2 * mx) * (H - t - bt);
  const lastT = f.ev.at(-1)[0];
  const stop = g.status === 'live' ? lastT : f.end;
  let line = `M${X(0)} ${Y(0)}`;
  for (const e of f.ev) line += `H${X(e[0]).toFixed(1)}V${Y(e[1] - e[2]).toFixed(1)}`;
  line += `H${X(stop).toFixed(1)}`;
  const fillPath = `${line}V${Y(0)}H${X(0)}Z`;
  const lines = [];
  for (let q = 600; q < 2400; q += 600) lines.push(q);
  for (let q = 2400; q < f.end; q += 300) lines.push(q);
  const labels = ['1. Viertel', '2. Viertel', '3. Viertel', '4. Viertel'].map((s, i) => `<text x="${X(i * 600 + 300)}" y="${H - 6}" text-anchor="middle">${s}</text>`).join('')
    + Array.from({ length: (f.end - 2400) / 300 }, (_, i) => `<text x="${X(2400 + i * 300 + 150)}" y="${H - 6}" text-anchor="middle">V${i + 1}</text>`).join('');
  const dec = f.runs[f.dec];
  const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Punktedifferenz im Spielverlauf">
    <defs><clipPath id="flUp"><rect x="${l}" y="${t}" width="${W - l - r}" height="${Y(0) - t}"/></clipPath><clipPath id="flDn"><rect x="${l}" y="${Y(0)}" width="${W - l - r}" height="${H - bt - Y(0)}"/></clipPath></defs>
    ${dec ? `<rect class="fl-band" x="${X(dec.t0)}" y="${t}" width="${X(dec.t1) - X(dec.t0)}" height="${H - t - bt}"/>` : ''}
    ${[-tick, tick].map((v) => `<line class="fl-grid" x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${l - 5}" y="${Y(v) + 4}" text-anchor="end">${tick}</text>`).join('')}
    ${lines.map((q) => `<line class="fl-grid" x1="${X(q)}" x2="${X(q)}" y1="${t}" y2="${H - bt}"/>`).join('')}${labels}
    <path class="fl-area home" d="${fillPath}" clip-path="url(#flUp)"/><path class="fl-area away" d="${fillPath}" clip-path="url(#flDn)"/>
    <line class="fl-zero" x1="${l}" x2="${W - r}" y1="${Y(0)}" y2="${Y(0)}"/>
    <path class="fl-line home" d="${line}" clip-path="url(#flUp)"/><path class="fl-line away" d="${line}" clip-path="url(#flDn)"/>
    <text x="${l + 5}" y="${t + 11}">${esc(name(m, g.home))} vorne</text><text x="${l + 5}" y="${H - bt - 5}">${esc(name(m, g.away))} vorne</text>
    ${f.ev.map((e) => `<rect class="fl-hit" x="${X(e[0]) - 3}" y="${t}" width="6" height="${H - t - bt}"><title>${mmss(e[0])} · ${e[1]}:${e[2]}</title></rect>`).join('')}</svg>`;
  return `<h3>Spielverlauf</h3><div class="ts-card">${runStory(m, g, f)}${svg}</div>`;
}

// ---------- Teamwerte: Team-Analyse und Teamprofil ----------
const signed = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${de1(Math.abs(v))}`;
const teamStats = { data: null, loading: null, error: '' };
function loadTeamStats() {
  if (teamStats.loading) return teamStats.loading;
  const url = testData ? 'teamstats.json' : `${DATA_URL}?teamstats=1`;
  teamStats.loading = fetch(url, { headers: testData ? {} : { apikey: SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(40000) })
    .then(async (res) => { const d = await res.json(); if (!res.ok || !d?.teams || !d.zones) throw new Error(d?.error || ''); teamStats.data = d; teamStats.error = ''; })
    .catch((err) => { teamStats.error = err?.message || 'Die Teamwerte sind gerade nicht erreichbar.'; })
    .finally(() => { teamStats.loading = null; });
  return teamStats.loading;
}
const PROFILE = [['ortg', 'Angriff', 'hi', ''], ['drtg', 'Verteidigung', 'lo', ''], ['pace', 'Tempo', 'hi', ''], ['efg', 'Wurfquote (eFG)', 'hi', ' %'],
  ['p3', 'Dreierquote', 'hi', ' %'], ['tov', 'Ballverluste', 'lo', ' %'], ['oreb', 'Offensivrebounds', 'hi', ' %'], ['ftr', 'Freiwurf-Rate', 'hi', ' %']];
function statRank(k, dir, c) {
  const list = Object.entries(teamStats.data.teams).sort((a, b) => (dir === 'hi' ? b[1][k] - a[1][k] : a[1][k] - b[1][k]));
  return list.findIndex(([x]) => x === c) + 1;
}
function teamProfileHtml(m, c) {
  const t = teamStats.data?.teams?.[c];
  if (!t) return '';
  const n = Object.keys(teamStats.data.teams).length;
  const list = PROFILE.map((p) => ({ p, r: statRank(p[0], p[2], c) }));
  const judged = list.filter((x) => x.p[0] !== 'pace').sort((a, b) => a.r - b.r);
  const rows = list.map(({ p, r }) => {
    const on = p[0] === 'pace' ? 'on' : r <= 5 ? 'on top' : r > n - 5 ? 'on low' : 'on';
    return `<div class="tp-row"><span>${p[1]}</span><span class="tp-strip" aria-hidden="true" style="--n:${n}">${Array.from({ length: n }, (_, i) => `<i${i === n - r ? ` class="${on}"` : ''}></i>`).join('')}</span><span class="tp-v num">${de1(t[p[0]])}${p[3]}<small>Rang ${r}</small></span></div>`;
  }).join('');
  return `<h3>Teamprofil <span class="h3-sub">Rang unter ${n} Teams</span>${kzQ('faktoren', 'Teamprofil')}</h3><div class="ts-card">
    <div class="tp-chips"><span>Stärke: <b>${judged[0].p[1]}</b></span><span>Schwäche: <b>${judged.at(-1).p[1]}</b></span></div>
    <div class="tp-ends" aria-hidden="true"><span>Rang ${n}</span><span>Rang 1</span></div>${rows}
    <p class="box-note small">Grün heisst Top 5, Rot heisst letzte 5. Tempo ist weder gut noch schlecht und bleibt neutral.</p></div>`;
}
function teamMapHtml(m, ts) {
  const list = Object.entries(ts).filter(([c]) => m.teams[c]).map(([c, v]) => ({ c, ...v }));
  const W = 400, H = 400, l = 46, r = 8, t = 8, b = 34;
  const lo = (k) => Math.floor(Math.min(...list.map((x) => x[k])) - 2), hi = (k) => Math.ceil(Math.max(...list.map((x) => x[k])) + 2);
  const x0 = lo('ortg'), x1 = hi('ortg'), y0 = lo('drtg'), y1 = hi('drtg');
  const X = (v) => l + (v - x0) / (x1 - x0) * (W - l - r), Y = (v) => t + (v - y0) / (y1 - y0) * (H - t - b);
  const mean = (k) => list.reduce((s, x) => s + x[k], 0) / list.length, ax = mean('ortg'), ay = mean('drtg');
  const ticks = (a, z) => { const o = []; for (let v = Math.ceil(a / 5) * 5; v <= z; v += 5) o.push(v); return o; };
  const q = (x, y, s, a) => `<text class="tm-q" x="${x}" y="${y}" text-anchor="${a}">${s}</text>`;
  const s = 11;
  const marks = [...list].sort((p, n) => n.drtg - p.drtg).map((p) => {
    const x = X(p.ortg), y = Y(p.drtg), st = m.st[p.c], crest = m.teams[p.c].crest, safe = /^https:\/\/media-cdn\.(incrowdsports\.com|cortextech\.io)\//.test(crest || '');
    const txt = `${name(m, p.c)}: Angriff ${de1(p.ortg)}, Verteidigung ${de1(p.drtg)}, Netto ${signed(p.net)}${st ? `, Bilanz ${st.s}–${st.n}` : ''}`;
    return `<g class="tm-team" data-act="team" data-c="${esc(p.c)}" role="button" tabindex="0" aria-label="${esc(txt)}"><title>${esc(txt)}</title><circle cx="${x}" cy="${y}" r="${s + 3}"/>${safe ? `<image href="${esc(crest)}" x="${x - s}" y="${y - s}" width="${2 * s}" height="${2 * s}"/>` : `<text x="${x}" y="${y + 4}" text-anchor="middle">${esc(short(p.c))}</text>`}</g>`;
  }).join('');
  const best = (k, dir) => [...list].sort((a, c) => dir * (c[k] - a[k]))[0];
  const top = best('net', 1), off = best('ortg', 1), def = best('drtg', -1);
  return `<div class="ts-card"><svg class="tm" viewBox="0 0 ${W} ${H}" role="img" aria-label="Alle Teams nach Angriff und Verteidigung">
    ${ticks(x0, x1).map((v) => `<line class="fl-grid" x1="${X(v)}" x2="${X(v)}" y1="${t}" y2="${H - b}"/><text x="${X(v)}" y="${H - b + 14}" text-anchor="middle">${v}</text>`).join('')}
    ${ticks(y0, y1).map((v) => `<line class="fl-grid" x1="${l}" x2="${W - r}" y1="${Y(v)}" y2="${Y(v)}"/><text x="${l - 6}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`).join('')}
    <rect class="tm-best" x="${X(ax)}" y="${t}" width="${W - r - X(ax)}" height="${Y(ay) - t}"/>
    <line class="tm-avg" x1="${X(ax)}" x2="${X(ax)}" y1="${t}" y2="${H - b}"/><line class="tm-avg" x1="${l}" x2="${W - r}" y1="${Y(ay)}" y2="${Y(ay)}"/>
    ${q(W - r - 5, t + 14, 'Stark in beidem', 'end')}${q(l + 5, t + 14, 'Lebt von der Verteidigung', 'start')}${q(W - r - 5, H - b - 7, 'Lebt vom Angriff', 'end')}${q(l + 5, H - b - 7, 'Schwach in beidem', 'start')}
    <text x="${(l + W - r) / 2}" y="${H - 4}" text-anchor="middle">Angriff: Punkte pro 100 Ballbesitze →</text>
    <text transform="translate(10 ${(t + H - b) / 2}) rotate(-90)" text-anchor="middle">← Gegnerpunkte pro 100 Ballbesitze</text>
    ${marks}</svg>
    <p class="ts-ins">${esc(name(m, top.c))} ist netto am stärksten (${signed(top.net)}). ${esc(name(m, off.c))} hat den besten Angriff, ${esc(name(m, def.c))} die beste Verteidigung.</p></div>`;
}
function benchHtml(m, ts) {
  const list = Object.entries(ts).filter(([c, v]) => m.teams[c] && v.share != null).map(([c, v]) => ({ c, ...v })).sort((a, b) => b.share - a.share);
  if (!list.length) return '';
  const rows = list.map((x) => `<button type="button" class="bn-row" data-act="team" data-c="${esc(x.c)}">${logo(m, x.c, 'xxs')}<span class="bn-n">${esc(name(m, x.c))}</span>
    <span class="bn-bar" aria-hidden="true"><i style="width:${100 - x.share}%"></i><i class="b" style="width:${x.share}%"></i></span><span class="bn-v num"><b>${Math.round(x.share)} %</b> <small>${de1(x.bench)}</small></span></button>`).join('');
  return `<div class="ts-card"><div class="bn-lg"><span><i></i>Starter</span><span><i class="b"></i>Bank</span><span class="r">Anteil Bank · Punkte pro Spiel</span></div><div class="bn-rows">${rows}</div></div>`;
}
function openStats() {
  const dlg = $('#statsDlg');
  renderStats();
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  if (!teamStats.data || teamStats.data.pending) loadTeamStats().then(() => { if ($('#statsDlg').open) renderStats(); });
}
function renderStats() {
  const dlg = $('#statsDlg'), m = model(), d = teamStats.data;
  const top = '<div class="box-top"><h2 id="statsTitle">Team-Analyse</h2><button type="button" class="box-close" data-act="stats-close" aria-label="Schliessen">×</button></div>';
  if (!d) { dlg.innerHTML = `<div class="box-in">${top}<p class="label">${esc(teamStats.error || 'Lade Teamwerte … Beim ersten Mal kann das bis zu 30 Sekunden dauern.')}</p></div>`; return; }
  dlg.innerHTML = `<div class="box-in">${top}
    <h3>Team-Landkarte <span class="h3-sub">oben rechts ist am besten</span></h3>${teamMapHtml(m, d.teams)}
    <h3>Wer lebt von der Bank? <span class="h3-sub">Saison</span></h3>${benchHtml(m, d.teams) || '<p class="label">Die Bankpunkte werden noch ausgewertet.</p>'}
    ${d.pending ? `<p class="box-note small">Noch ${d.pending} Spiele in Auswertung. Öffne die Seite später nochmals, dann sind die Bankpunkte vollständig.</p>` : ''}
    <p class="box-note small">Daten: EuroLeague. Ballbesitze sind aus den Teamwerten geschätzt, offizielle Werte können leicht abweichen. Team antippen öffnet die Teamseite.</p></div>`;
}

// ---------- Teamseite ----------
let teamCode = '';
function openTeam(code) {
  const dlg = $('#teamDlg');
  teamCode = code;
  renderTeamPage();
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  if (!players) loadPlayers().then(() => { if (teamCode === code) renderTeamPage(); });
  if (!teamStats.data) loadTeamStats().then(() => { if (teamCode === code) renderTeamPage(); });
}
function renderTeamPage() {
  const dlg = $('#teamDlg');
  const m = model();
  const c = teamCode, t = m.st[c];
  if (!c || !m.teams[c]) { dlg.textContent = ''; return; }
  const roster = (players?.players || []).filter((p) => p.team === c).sort((x, y) => y.pts - x.pts || y.gp - x.gp);
  const games = m.games.filter((g) => g.home === c || g.away === c);
  const next = games.filter((g) => g.status !== 'final').slice(0, 3);
  const results = games.filter((g) => g.status === 'final').reverse();
  dlg.innerHTML = `<div class="box-in">
    <div class="box-top"><h2 id="teamTitle">Teamseite</h2><button type="button" class="box-close" data-act="team-close" aria-label="Schliessen">×</button></div>
    <div class="team-hero" style="${kit(c)}">${logo(m, c, 'lg')}<div><b>${esc(fullName(m, c))}</b>
      <small>${t ? `Platz ${t.rank} · ${t.s}–${t.n} · ${t.d > 0 ? '+' : ''}${t.d}` : ''}</small>
      <small>${t ? `Heim ${t.hs}–${t.hn} · Auswärts ${t.as}–${t.an}${t.streak ? ` · Serie ${esc(t.streak)}` : ''}` : ''}</small>${formDots(m, c)}</div></div>
    <section class="panel chart" style="${kit(c)}">${chartHtml(m, c)}</section>
    ${teamProfileHtml(m, c)}
    ${next.length ? '<h3>Nächste Spiele</h3><div class="games" id="teamNext"></div>' : ''}
    <h3>Resultate</h3>${results.length ? '<div class="games" id="teamResults"></div>' : '<p class="label">Noch keine Spiele.</p>'}
    ${(() => { const list = [...injuries.values()].filter((i) => i.team === c); return list.length ? `<h3>Verletzt <span class="h3-sub">laut Meldungen</span></h3><ul class="inj-list">${list.map((i) => `<li><span class="inj-tag${i.status === 'doubtful' ? ' doubt' : ''}">${i.status === 'doubtful' ? 'Fraglich' : 'Verletzt'}</span><span><b>${playerBtn({ id: i.id, name: i.name, team: i.team }, c, esc(i.name)).replace(/<span class="inj-tag[^]*$/, '')}</b><small>${esc(i.note)}${i.back ? ` · Rückkehr: ${esc(i.back)}` : ''} · seit ${esc(dmy(i.since))}</small></span>${/^https:\/\//.test(i.url) ? `<a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.source)} ↗</a>` : ''}</li>`).join('')}</ul>` : ''; })()}
    <h3>Kader · Saisonwerte pro Spiel</h3>
    ${players ? (roster.length ? `<div class="pl-wrap"><table class="pl-table num"><thead><tr><th scope="col" class="pl">Spieler</th><th scope="col"><abbr title="Spiele">Sp</abbr></th><th scope="col">Min</th><th scope="col">Pkt</th><th scope="col"><abbr title="Rebounds">Reb</abbr></th><th scope="col"><abbr title="Assists">Ass</abbr></th><th scope="col"><abbr title="Steals">St</abbr></th><th scope="col"><abbr title="Blocks">Bl</abbr></th><th scope="col"><abbr title="3-Punkte-Quote">3P%</abbr></th><th scope="col"><abbr title="Effizienz">PIR</abbr></th></tr></thead>
      <tbody>${roster.map((p) => `<tr><th scope="row" class="pl">${playerImg(p, 'pimg sm')}${playerBtn(p, c)}</th><td>${p.gp}</td><td>${num1(p.min)}</td><td><b>${num1(p.pts)}</b></td><td>${num1(p.reb)}</td><td>${num1(p.ast)}</td><td>${num1(p.stl)}</td><td>${num1(p.blk)}</td><td>${num1(p.fg3p)}</td><td><b>${num1(p.pir)}</b></td></tr>`).join('')}</tbody></table></div>`
      : '<p class="label">Noch keine Spielerwerte.</p>') : `<p class="label">${esc(playersError || 'Lade Kader …')}</p>`}
    <p class="box-note small">Spiel antippen öffnet den Spielbericht.</p></div>`;
  const nx = $('#teamNext', dlg); if (nx) next.forEach((g) => nx.appendChild(gameRow(m, g, false)));
  const rs = $('#teamResults', dlg); if (rs) results.forEach((g) => rs.appendChild(gameRow(m, g, false)));
}

// ---------- Spielerseite ----------
// Öffnet sich mit einem Tipp auf einen Spielernamen (Bestenlisten, Kader, Spielbericht, Vorschau)
const TEAM_COLOR = { IST: '#1B3D8C', PAN: '#0B6B3A', OLY: '#B5121B', BAR: '#8E1838', MAD: '#4B3A8C', ZAL: '#0F7A3D', PAR: '#2A2A2E', RED: '#B5121B',
  MUN: '#C4122E', ULK: '#0A2A66', PAM: '#D4570E', MIL: '#B5121B', VIR: '#2A2A2E', BAS: '#1D3E8F', ASV: '#0E6B4F', TEL: '#1E4FA8', HTA: '#B5121B',
  DUB: '#2A2A2E', BES: '#2A2A2E', PRS: '#14284B' };
// Nationen der EuroLeague (IOC-Kürzel) → Ländercode, für deutsche Namen über Intl
const IOC = { USA: 'US', CRO: 'HR', SRB: 'RS', GRE: 'GR', ESP: 'ES', FRA: 'FR', TUR: 'TR', ITA: 'IT', GER: 'DE', LTU: 'LT', ISR: 'IL', SLO: 'SI',
  MNE: 'ME', BIH: 'BA', MKD: 'MK', LAT: 'LV', EST: 'EE', POL: 'PL', CZE: 'CZ', SVK: 'SK', HUN: 'HU', ROU: 'RO', BUL: 'BG', UKR: 'UA', GEO: 'GE',
  RUS: 'RU', BLR: 'BY', FIN: 'FI', SWE: 'SE', NOR: 'NO', DEN: 'DK', NED: 'NL', BEL: 'BE', SUI: 'CH', AUT: 'AT', POR: 'PT', GBR: 'GB', IRL: 'IE',
  CAN: 'CA', MEX: 'MX', PUR: 'PR', DOM: 'DO', BRA: 'BR', ARG: 'AR', URU: 'UY', VEN: 'VE', COL: 'CO', CHI: 'CL', AUS: 'AU', NZL: 'NZ', NGR: 'NG',
  SEN: 'SN', CMR: 'CM', ANG: 'AO', COD: 'CD', MLI: 'ML', CIV: 'CI', EGY: 'EG', TUN: 'TN', MAR: 'MA', BAH: 'BS', JAM: 'JM', JPN: 'JP', CHN: 'CN',
  KOR: 'KR', PHI: 'PH', LBN: 'LB', JOR: 'JO', IRI: 'IR', KAZ: 'KZ', ARM: 'AM', AZE: 'AZ', ISL: 'IS', CYP: 'CY', ALB: 'AL', KOS: 'XK', CPV: 'CV',
  GUI: 'GN', SSD: 'SS', RSA: 'ZA', GAB: 'GA', CAF: 'CF', BEN: 'BJ', TOG: 'TG', GHA: 'GH', SUD: 'SD', ISV: 'VI', TTO: 'TT', PAN: 'PA', CUB: 'CU' };
const COMP = { Euroleague: 'EuroLeague', Eurocup: 'EuroCup', 'U18 Tournament': 'Nachwuchsturnier' };
const playerCache = new Map();
const playerState = { id: '', team: '', data: null, error: '', metric: 'pts', sel: -1, court: 'zones', shotV: 0 };

function countryName(code, fallback) {
  try { if (IOC[code]) return new Intl.DisplayNames(['de'], { type: 'region' }).of(IOC[code]); } catch { /* alter Browser */ }
  return fallback || code || '–';
}
const de1 = (v) => (Math.round((Number(v) || 0) * 10) / 10).toFixed(1).replace('.', ',');
// Frühere Vereine mit dem kurzen Namen der Seite, wenn sie heute in der EuroLeague spielen
function clubLabel(c) {
  const m = model();
  const code = Object.keys(m.teams).find((k) => m.teams[k].name === c.teamName);
  return code ? name(m, code) : (c.teamName || c.team || 'Verein');
}
const playerBtn = (p, team, label) => (p.id ? `<button type="button" class="player-link" data-act="player" data-id="${esc(p.id)}" data-pteam="${esc(team || p.team || '')}">${label ?? esc(p.name)}</button>` : (label ?? esc(p.name))) + injTag(p);
const crestImg = (url) => /^https:\/\/media-cdn\.(incrowdsports\.com|cortextech\.io)\//.test(url || '') ? `<img src="${esc(url)}" alt="" loading="lazy">` : '';

async function openPlayer(id, team) {
  const dlg = $('#playerDlg');
  Object.assign(playerState, { id, team, data: playerCache.get(id) || null, error: '', metric: 'pts', sel: -1, court: 'zones', shotV: 0 });
  renderPlayer();
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  if (!teamStats.data) loadTeamStats().then(() => { if (playerState.id === id && $('#playerDlg').open) renderPlayer(); });
  if (playerState.data) return;
  try {
    const url = testData ? `player-${id}.json` : `${DATA_URL}?player=${encodeURIComponent(id)}${team ? `&team=${encodeURIComponent(team)}` : ''}`;
    const res = await fetch(url, { headers: testData ? {} : { apikey: SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(20000) });
    const d = await res.json();
    if (!res.ok || !d?.id) throw new Error(d?.error || '');
    playerCache.set(id, d);
    if (playerState.id === id) { playerState.data = d; renderPlayer(); }
  } catch (err) {
    if (playerState.id === id) { playerState.error = err?.message || 'Die Spielerdaten sind gerade nicht erreichbar.'; renderPlayer(); }
  }
}

// Bisherige Teams: aufeinanderfolgende Saisons beim selben Verein zusammengefasst; Lücken = andere Ligen
// Stationen aus der Vereinsgeschichte (Wikipedia): College und alle Vereine, auch NBA und andere Ligen.
// Logos nur, wo die EuroLeague den Verein kennt (eigene Karriere oder heutige Teams); sonst ein Kürzel.
const STOP = new Set(['kk', 'bc', 'sk', 'as', 'pbc', 'fc', 'cb', 'basket', 'basketball', 'club', 'de', 'the', 'real', 'city']);
const words = (t) => String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && !STOP.has(w));
const LEAGUE_SHORT = { 'National Basketball Association': 'NBA', 'NBA G-League': 'G League', 'NBA G League': 'G League', 'NBA Development League': 'G League' };
function historyStations(d) {
  const m = model();
  const pool = [...d.career.map((c) => ({ name: c.teamName || '', logo: c.logo, el: c.comp === 'Euroleague' ? c.year : null })),
    ...Object.values(m.teams).map((t) => ({ name: `${t.name} ${t.short || ''}`, logo: t.crest, el: null }))].filter((p) => p.logo);
  return d.history.map((h) => {
    // College (USA): kein Logo und keine Teamseite, damit Namen wie «Miami» nicht auf einen Verein passen
    if (h.college) return { name: h.team, from: h.from, to: h.to, now: false, logo: '', code: '', article: h.article || '', college: true,
      badge: h.team.split(/[\s(]+/).filter(Boolean).slice(0, 2).map((x) => x[0]).join('').toUpperCase(), sub: 'College' };
    const w = words(h.team);
    const hits = pool.filter((p) => words(p.name).some((x) => w.includes(x)));
    const lg = h.league || d.history.find((x) => x.team === h.team && x.league)?.league || '';
    const league = LEAGUE_SHORT[lg] || lg;
    const to = h.to ?? new Date().getFullYear() + 1;
    const el = hits.some((p) => p.el != null && p.el >= h.from - 1 && p.el <= to);
    const initials = h.team.split(/\s+/).filter((x) => !STOP.has(x.toLowerCase())).slice(0, 2).map((x) => x[0]).join('').toUpperCase();
    const code = Object.keys(m.teams).find((k) => words(`${m.teams[k].name} ${m.teams[k].short || ''}`).some((x) => w.includes(x))) || '';
    return { name: h.team, from: h.from, to: h.to, now: h.to == null, logo: hits[0]?.logo || '', code, article: h.article || '', badge: league === 'NBA' ? 'NBA' : league === 'G League' ? 'G' : initials,
      sub: [h.loan ? 'Leihe' : '', league || h.country, el ? 'EuroLeague' : ''].filter(Boolean).join(' · ') };
  });
}

function playerStations(d) {
  const st = [];
  for (const c of d.career) {
    const key = c.team || c.logo;
    const last = st.at(-1);
    if (last && last.key === key && c.year <= last.to) { last.to = Math.max(last.to, c.year + 1); last.comps.add(COMP[c.comp] || c.comp); continue; }
    const m = model();
    st.push({ key, name: clubLabel(c), logo: c.logo, from: c.year, to: c.year + 1, comps: new Set([COMP[c.comp] || c.comp]),
      code: Object.keys(m.teams).find((k) => m.teams[k].name === c.teamName) || '' });
  }
  const out = [];
  st.forEach((s, i) => {
    const prev = st[i - 1];
    if (prev && s.from > prev.to) {
      const lastGap = !st.slice(i + 1).some((n, j) => n.from > st[i + j].to);
      out.push({ gap: true, name: 'Andere Ligen', from: prev.to, to: s.from, sub: lastGap && d.lastTeam ? `zuletzt ${d.lastTeam}` : '' });
    }
    out.push(s);
  });
  const now = out.at(-1);
  if (now && !now.gap && now.to >= new Date().getFullYear()) now.now = true;
  return out;
}

function playerChart(d) {
  const k = playerState.metric, games = d.games;
  if (!games.length) return '<p class="label">Noch keine Spiele in dieser Saison.</p>';
  const W = 640, H = 210, top = 18, bottom = 44, side = 8;
  const vals = games.map((g) => g[k]);
  const max = Math.max(...vals, 1), min = Math.min(0, ...vals), span = max - min;
  const y = (v) => top + (max - v) / span * (H - top - bottom);
  const step = (W - side * 2) / games.length, bw = Math.min(30, step * 0.5);
  const avg = d.avg[k], best = Math.max(...vals), y0 = y(0), m = model();
  const grid = [0.25, 0.5, 0.75, 1].map((f) => `<line x1="${side}" x2="${W - side}" y1="${y(max * f)}" y2="${y(max * f)}"/>`).join('');
  const bars = games.map((g, i) => {
    const v = g[k], cx = side + step * i + step / 2, hgt = Math.max(Math.abs(y0 - y(v)), 2), yy = v >= 0 ? y0 - hgt : y0;
    const r = Math.min(4, hgt / 2), x0 = cx - bw / 2, x1 = cx + bw / 2, end = v >= 0 ? yy : y0 + hgt, dir = v >= 0 ? 1 : -1;
    // 4px runde Kante nur am Datenende, am Nullpunkt gerade
    const path = `M${x0},${y0}V${end + r * dir}Q${x0},${end} ${x0 + r},${end}H${x1 - r}Q${x1},${end} ${x1},${end + r * dir}V${y0}Z`;
    const opp = g.home === g.team ? g.away : g.home;
    const lbl = v === best || v < 0 ? `<text class="val" x="${cx}" y="${v >= 0 ? yy - 5 : y0 + hgt + 13}">${v}</text>` : '';
    const crest = m.teams[opp]?.crest;
    return `<g><path class="bar${v < 0 ? ' neg' : ''}${i === playerState.sel ? ' on' : ''}" d="${path}"/>${lbl}
      ${crest && /^https:\/\/media-cdn\./.test(crest) ? `<image href="${esc(crest)}" x="${cx - 9}" y="${H - bottom + 10}" width="18" height="18"/>` : `<text class="tick" x="${cx}" y="${H - bottom + 24}">${esc(short(opp))}</text>`}
      <text class="tick" x="${cx}" y="${H - 4}">${g.r}</text>
      <rect class="hit" data-act="player-bar" data-i="${i}" x="${cx - step / 2}" y="0" width="${step}" height="${H}"><title>Spieltag ${g.r}: ${v}</title></rect></g>`;
  }).join('');
  const ya = y(avg);
  const g = games[playerState.sel];
  const info = g ? (() => {
    const home = g.home === g.team, opp = home ? g.away : g.home, us = home ? g.hs : g.as, them = home ? g.as : g.hs;
    return `<b>Spieltag ${g.r} · ${home ? 'gegen' : 'bei'} ${esc(name(m, opp))}</b> · ${g.hs}:${g.as} ${us > them ? 'Sieg' : 'Niederlage'}<br>${g.pts} Pkt · ${g.reb} Reb · ${g.ast} Ass · PIR ${g.pir} · ${g.min} Min`;
  })() : 'Balken antippen für Details zum Spiel.';
  const label = { pts: 'Punkte', reb: 'Rebounds', pir: 'PIR' }[k];
  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${label} pro Spiel, Schnitt ${de1(avg)}"><g class="grid">${grid}</g>
    <line class="zero" x1="${side}" x2="${W - side}" y1="${y0}" y2="${y0}"/>${bars}
    <line class="avg" x1="${side}" x2="${W - side}" y1="${ya}" y2="${ya}"/><text class="avg-label" x="${W - side}" y="${ya - 6}" text-anchor="end">Schnitt ${de1(avg)}</text></svg>
    <p class="pc-info" aria-live="polite">${info}</p>`;
}

// Effizienz-Wert im Spieler-Dialog: Wert, Rang und die Rechnung zum Aufklappen (Saisonwerte aus der Bestenliste)
function effBlock(id) {
  if (!hasTs()) return '';
  const e = effData(), p = (players?.players || []).find((x) => x.id === id);
  if (!p || !e.rank.has(id)) return '';
  const dev = p.ts / e.avg - 1, sgn = (v) => `${v >= 0 ? '+' : '−'}${de1(Math.abs(v * 100))} %`;
  return `<details class="pc-eff"><summary><span class="pc-eff-v"><b class="num">${de1(p.eff)}</b><span>Effizienz-Wert</span></span><span class="pc-eff-r"><b class="num">${e.rank.get(id)}.</b> von ${e.n}<small>TS ${de1(p.ts)} %</small></span></summary>
    <table class="pc-eff-t"><tr><td>PIR pro Spiel</td><td class="num">${de1(p.pir)}</td></tr>
    <tr><td>True Shooting (Schnitt ${de1(e.avg)} %)</td><td class="num">${de1(p.ts)} %</td></tr>
    <tr><td>Abweichung vom Schnitt</td><td class="num">${sgn(dev)}</td></tr>
    <tr><td>davon zählt die Hälfte</td><td class="num">${sgn(dev / 2)}</td></tr>
    <tr class="tot"><td>Effizienz-Wert</td><td class="num">${de1(p.eff)}</td></tr></table>
    <p class="box-note small"><button type="button" class="info-link" data-act="stat-info" data-k="eff">Effizienz-Wert ⓘ</button> <button type="button" class="info-link" data-act="stat-info" data-k="pir">PIR ⓘ</button> <button type="button" class="info-link" data-act="stat-info" data-k="ts">TS% ⓘ</button></p></details>`;
}
function renderPlayer() {
  const dlg = $('#playerDlg');
  const d = playerState.data, m = model();
  const top = `<div class="box-top"><h2 id="playerTitle">Spielerseite</h2><button type="button" class="box-close" data-act="player-close" aria-label="Schliessen">×</button></div>`;
  if (!d) {
    // Was die Bestenlisten schon wissen (Foto, Name, Team, Saisonschnitt) sofort zeigen; Wurfkarte und Karriere kommen nach
    const p = (players?.players || []).find((x) => x.id === playerState.id);
    const tc = p?.team || playerState.team;
    const avg = p ? `<div class="pc-quick num">${[['Pkt', p.pts], ['Reb', p.reb], ['Ass', p.ast], ['PIR', p.pir]].map(([k, v]) => `<span><b>${num1(v)}</b><small>${k}</small></span>`).join('')}</div>` : '';
    dlg.innerHTML = `<div class="box-in">${top}<div class="pc-loading">
      ${p ? `<div class="pc-quick-head">${playerImg(p, 'pimg')}<div><b>${esc(p.name)}</b><small>${esc(tc ? name(model(), tc) : '')}${p.gp ? ` · ${p.gp} Spiele` : ''}</small></div></div>${avg}` : ''}
      <p class="label">${esc(playerState.error || 'Lade Wurfkarte und Karriere …')}</p>${playerState.error ? '' : '<div class="pc-skel" aria-hidden="true"><i></i><i></i><i></i></div>'}</div></div>`;
    return;
  }
  const team = d.team, color = TEAM_COLOR[team] || favColor(team || 'X'), a = d.avg;
  const age = d.birth ? Math.floor((Date.now() - new Date(`${d.birth}T00:00:00`)) / (365.2425 * 864e5)) : 0;
  const [by, bm, bd] = d.birth.split('-');
  const [sy, sm] = d.since.split('-');
  const MONTHS = ['Jan.', 'Feb.', 'März', 'Apr.', 'Mai', 'Juni', 'Juli', 'Aug.', 'Sept.', 'Okt.', 'Nov.', 'Dez.'];
  const fact = (dt, dd) => (dd ? `<div><dt>${dt}</dt><dd>${dd}</dd></div>` : '');
  const ts = a.fga + 0.44 * a.fta > 0 ? a.pts / (2 * (a.fga + 0.44 * a.fta)) * 100 : 0;
  const shot = (l, made, pct) => `<div class="pc-shot"><div><span>${l}${made ? ` <span class="num">${made}</span>` : ''}</span><b class="num">${de1(pct)} %</b></div><div class="pc-meter"><i style="width:${Math.min(100, pct)}%"></i></div></div>`;
  const stations = d.history?.length ? historyStations(d) : playerStations(d);
  const el = d.career.filter((c) => c.comp === 'Euroleague');
  const rows = [];
  el.forEach((c, i) => {
    const prev = el[i - 1];
    if (prev && c.year > prev.year + 1) {
      const later = el.slice(i + 1).some((n, j) => n.year > el[i + j].year + 1);
      const between = (d.history || []).filter((h) => !h.loan && h.from >= prev.year + 1 && h.from < c.year).map((h) => h.team);
      rows.push(`<tr class="gap"><td colspan="7">${prev.year + 1} bis ${c.year}: ${between.length ? esc([...new Set(between)].join(', ')) : `nicht in der EuroLeague${!later && d.lastTeam ? `, zuletzt ${esc(d.lastTeam)}` : ''}`}</td></tr>`);
    }
    const per = (v) => (c.gp ? de1(v / c.gp) : '–');
    rows.push(`<tr${i === el.length - 1 && c.year >= new Date().getFullYear() - 1 && c.team && (c.team === team || c.teamName === fullName(m, team)) ? ' class="now"' : ''}><td>${esc(c.season.replace('-', '/'))}</td><td class="pc-tm"><span class="logo xxs">${crestImg(c.logo)}</span>${esc(clubLabel(c))}</td><td>${c.gp}</td><td>${per(c.pts)}</td><td>${per(c.reb)}</td><td>${per(c.ast)}</td><td>${per(c.pir)}</td></tr>`);
  });
  const tot = el.reduce((s, c) => ({ gp: s.gp + c.gp, pts: s.pts + c.pts }), { gp: 0, pts: 0 });
  const games = [...d.games].reverse();
  const bestPts = Math.max(0, ...d.games.map((g) => g.pts));

  dlg.innerHTML = `<div class="box-in pc">${top}
    <header class="pc-hero" style="--team:${color};${kit(team)}">
      <span class="pc-no" aria-hidden="true">${esc(d.no)}</span>
      ${m.teams[team]?.crest ? `<span class="pc-crest" aria-hidden="true">${crestImg(m.teams[team].crest)}</span>` : ''}
      <div class="pc-txt"><span class="pc-kicker">${d.no ? `#${esc(d.no)} · ` : ''}${esc(d.pos || 'Spieler')}</span>
        <h3 class="pc-name"><span>${esc(d.first)}</span>${esc(d.last)}</h3>
        ${team ? `<button type="button" class="pc-team" data-act="team" data-c="${esc(team)}">${logo(m, team, 'xs')}${esc(name(m, team))}</button>` : ''}</div>
      ${d.img ? `<img class="pc-photo" src="${esc(d.img)}" alt="">` : ''}
    </header>
    <div class="pc-body">
      ${(() => { const i = injuryOf({ id: d.id, name: d.last, team: d.team }); return i ? `<div class="pc-inj${i.status === 'doubtful' ? ' doubt' : ''}" role="note"><span class="inj-tag${i.status === 'doubtful' ? ' doubt' : ''}">${i.status === 'doubtful' ? 'Einsatz fraglich' : 'Verletzt'}</span>
        <p>${esc(i.note)}${i.back ? ` · Rückkehr: ${esc(i.back)}` : ''}<small>Seit ${esc(dmy(i.since))} · gemeldet am ${esc(dmy(i.reported))}${/^https:\/\//.test(i.url) ? ` · <a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.source)} ↗</a>` : ''}</small></p></div>` : ''; })()}
      <section aria-label="Steckbrief"><h3>Steckbrief</h3><dl class="pc-facts">
        ${fact('Alter', age ? `${age} <small>· ${Number(bd)}.${Number(bm)}.${by}</small>` : '')}
        ${fact('Grösse', d.height ? `${(d.height / 100).toFixed(2).replace('.', ',')} m` : '')}
        ${fact('Gewicht', d.weight ? `${d.weight} kg` : '')}
        ${fact('Nation', esc(countryName(d.countryCode, d.country)))}
        ${fact('Position', esc(d.pos))}
        ${fact('Nummer', esc(d.no))}
        ${fact('Zuvor', esc(d.lastTeam))}
        ${fact('Im Team seit', sy ? `${MONTHS[Number(sm) - 1]} ${sy}` : '')}</dl></section>
      ${stations.length ? `<section aria-label="Stationen"><h3>Stationen <small>bisherige Teams</small></h3><ol class="pc-path">${stations.map((s) => `<li class="pc-stop${s.now ? ' now' : ''}">${s.gap ? '' : s.code ? `<button type="button" class="pc-stop-link" data-act="team" data-c="${esc(s.code)}" aria-label="Teamseite ${esc(s.name)}"></button>`
          : `<a class="pc-stop-link" href="https://en.wikipedia.org/${s.article ? `wiki/${encodeURIComponent(s.article.replace(/ /g, '_'))}` : `w/index.php?search=${encodeURIComponent(`${s.name} basketball`)}`}" target="_blank" rel="noopener" aria-label="${esc(s.name)} auf Wikipedia"></a>`}
        <span class="logo${s.gap || !s.logo ? ' other' : ''}">${s.gap ? '···' : s.logo ? crestImg(s.logo) : esc(s.badge || '·')}</span><span class="yrs num">${s.now ? `seit ${s.from}` : s.to > s.from ? `${s.from}–${s.to}` : s.from}</span>
        <b>${esc(s.name)}</b><small>${esc(s.gap ? s.sub : s.comps ? [...s.comps].join(', ') : s.sub)}</small></li>`).join('')}</ol>${d.history?.length ? '<p class="box-note small">College und Vereine laut Wikipedia</p>' : ''}</section>` : ''}
      <section aria-label="Saisonwerte"><h3>Saison ${(() => { const y = Number((/\d{4}/.exec(data?.season || '') || [])[0]); return y ? `${y}/${String(y + 1).slice(2)}` : ''; })()} <small>pro Spiel · ${a.gp} ${a.gp === 1 ? 'Spiel' : 'Spiele'}</small></h3>${a.prov ? `<p class="box-note small">Inkl. ${a.prov === 1 ? 'des letzten Spiels' : `der letzten ${a.prov} Spiele`} aus dem Spielbericht. Die offiziellen Saisonwerte der EuroLeague folgen nach Abschluss der Runde.</p>` : ''}
        ${a.gp ? `<div class="pc-stats">${[['pts', 'Punkte'], ['reb', 'Rebounds'], ['ast', 'Assists'], ['pir', 'PIR (Bewertung)']].map(([k, l], i) => `<div class="pc-stat${i ? '' : ' key'}"><b class="num">${de1(a[k])}</b><span>${l}</span></div>`).join('')}</div>
        ${effBlock(playerState.id)}
        <div class="pc-sub"><span><b class="num">${de1(a.min)}</b> Minuten</span><span><b class="num">${a.gs} von ${a.gp}</b> in der Startformation</span><span><b class="num">${de1(a.fd)}</b> gezogene Fouls</span></div>
        <div class="pc-shots">${shot('Zweier', `${de1(a.fg2[0])}/${de1(a.fg2[1])}`, a.fg2p)}${shot('Dreier', `${de1(a.fg3[0])}/${de1(a.fg3[1])}`, a.fg3p)}${shot('Freiwürfe', `${de1(a.ft[0])}/${de1(a.ft[1])}`, a.ftp)}${shot('True Shooting', '', ts)}</div>
        ${playerShotsHtml(d)}` : '<p class="label">Noch keine Einsätze in dieser Saison.</p>'}</section>
      ${d.games.length ? `<section aria-label="Formkurve"><h3>Formkurve <span class="seg" role="group" aria-label="Wert">${[['pts', 'Punkte'], ['reb', 'Rebounds'], ['pir', 'PIR']].map(([k, l]) => `<button type="button" data-act="player-metric" data-k="${k}" aria-pressed="${k === playerState.metric}">${l}</button>`).join('')}</span></h3>
        <div class="pc-chart" id="pcChart">${playerChart(d)}</div></section>
      <section aria-label="Spiel für Spiel"><h3>Spiel für Spiel <small>neuestes zuerst</small></h3>
        <div class="pc-games-head" aria-hidden="true"><span>Sp</span><span></span><span>Gegner</span><span class="h-res">Resultat</span><span>Pkt</span><span>Reb</span><span class="h-ast">Ass</span><span>PIR</span></div>
        <div class="pc-games">${games.map((g) => {
          const home = g.home === g.team, opp = home ? g.away : g.home, us = home ? g.hs : g.as, them = home ? g.as : g.hs;
          return `<div class="pc-game"><span class="rd num">${g.r}</span>${logo(m, opp, 'xxs')}<span class="opp">${home ? '' : '<small>bei </small>'}${esc(name(m, opp))}</span>
            <span class="res ${us > them ? 'w' : 'l'} num">${us > them ? 'S' : 'N'} ${g.hs}:${g.as}</span><span class="c num${g.pts === bestPts ? ' hl' : ''}">${g.pts}</span><span class="c num">${g.reb}</span><span class="c num ast">${g.ast}</span><span class="c num">${g.pir}</span></div>`;
        }).join('')}</div></section>` : ''}
      ${el.length ? `<section aria-label="Karriere"><h3>Karriere in der EuroLeague <small>pro Spiel</small></h3>
        <div class="pc-career-wrap"><table class="pc-career"><thead><tr><th scope="col">Saison</th><th scope="col">Team</th><th scope="col"><abbr title="Spiele">Sp</abbr></th><th scope="col">Pkt</th><th scope="col"><abbr title="Rebounds">Reb</abbr></th><th scope="col"><abbr title="Assists">Ass</abbr></th><th scope="col">PIR</th></tr></thead><tbody>${rows.join('')}</tbody></table></div>
        <p class="pc-total">EuroLeague total <b class="num">${tot.gp}</b> Spiele · <b class="num">${tot.pts}</b> Punkte</p></section>` : ''}
      <p class="box-note small">Daten: EuroLeague</p>
    </div></div>`;
  const path = $('.pc-path', dlg); if (path) path.scrollLeft = path.scrollWidth;
}
// ---------- Statistiken & Fakten (Kachel „Fakten“) ----------
const factsState = { data: null, error: '', loading: false, cat: 'pts' };
const ALLTIME = [['pts', 'Punkte'], ['gp', 'Spiele'], ['reb', 'Rebounds'], ['ast', 'Assists'], ['pir', 'PIR'], ['fg3m', 'Dreier'], ['blk', 'Blocks'], ['stl', 'Steals']];
const factsTeaser = () => (factsState.data ? `${factsState.data.nba.count} Spieler mit NBA-Vergangenheit, ewige Bestenlisten und Kader-Rekorde.` : 'NBA-Erfahrung, ewige Bestenlisten und Kader-Rekorde.');
function openFacts() {
  const dlg = $('#factsDlg');
  renderFacts();
  if (!dlg.open) dlg.showModal();
  dlg.scrollTop = 0;
  if (factsState.data || factsState.loading) return;
  factsState.loading = true; factsState.error = '';
  const url = testData ? 'facts.json' : `${DATA_URL}?facts=1`;
  fetch(url, { headers: testData ? {} : { apikey: SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(90000) })
    .then(async (res) => { const d = await res.json(); if (!res.ok || !d?.alltime) throw new Error(d?.error || ''); factsState.data = d; })
    .catch((err) => { factsState.error = err?.message || 'Die Statistiken sind gerade nicht erreichbar.'; })
    .finally(() => { factsState.loading = false; if ($('#factsDlg').open) renderFacts(); });
}
function renderFacts() {
  const dlg = $('#factsDlg'), d = factsState.data, m = model();
  const top = '<div class="box-top"><h2 id="factsTitle">Nice things to know</h2><button type="button" class="box-close" data-act="facts-close" aria-label="Schliessen">×</button></div>';
  if (!d) {
    dlg.innerHTML = `<div class="box-in">${top}<p class="label">${esc(factsState.error || 'Lade Statistiken … Beim ersten Mal kann das bis zu 30 Sekunden dauern.')}</p></div>`;
    return;
  }
  const tname = (c) => (m.teams[c] ? name(m, c) : c);
  const tlogo = (c) => (m.teams[c] ? logo(m, c, 'xxs') : '<span class="logo xxs none" aria-hidden="true"></span>');
  const fmt = (v) => Math.round(v).toLocaleString('de-CH');
  // NBA-Erfahrung pro Team
  const byTeam = {};
  for (const p of d.nba.players) (byTeam[p.team] ||= []).push(p);
  const total = {}; for (const p of d.roster.players) total[p.team] = (total[p.team] || 0) + 1;
  const teamRows = Object.keys(total).sort((a, b) => (byTeam[b]?.length || 0) - (byTeam[a]?.length || 0) || tname(a).localeCompare(tname(b)));
  const maxN = Math.max(1, ...teamRows.map((c) => byTeam[c]?.length || 0));
  const nbaHtml = `<section class="fx-sec" aria-labelledby="fxNba"><h3 id="fxNba">NBA-Erfahrung</h3>
    <div class="fx-hero"><b class="num">${d.nba.count}</b><span>von ${d.nba.known} Spielern haben schon in der NBA gespielt<small>Vereinsgeschichte laut Wikipedia; für ${d.total - d.nba.known} der ${d.total} Spieler nicht gefunden</small></span></div>
    <div class="fx-teams">${teamRows.map((c) => { const list = byTeam[c] || []; return `<details class="fx-team"><summary>${tlogo(c)}<span class="fx-tn">${esc(tname(c))}</span>
      <span class="fx-bar" aria-hidden="true"><i style="width:${(list.length / maxN) * 100}%"></i></span><b class="num">${list.length}</b></summary>
      ${list.length ? `<ul>${list.map((p) => `<li>${playerBtn(p, p.team)}<small>${esc(p.nba.join(', '))}</small></li>`).join('')}</ul>` : '<p class="label">Kein Spieler mit NBA-Vergangenheit.</p>'}</details>`; }).join('')}</div></section>`;
  // Ewige Bestenliste
  const cat = factsState.cat, list = d.alltime[cat] || [];
  const atHtml = `<section class="fx-sec" aria-labelledby="fxAll"><h3 id="fxAll">Ewige Bestenliste <small>EuroLeague seit 2000/01, Summen</small></h3>
    <div class="cats" role="group" aria-label="Kategorie">${ALLTIME.map(([k, l]) => `<button type="button" data-act="facts-cat" data-cat="${k}" aria-pressed="${k === cat}">${l}</button>`).join('')}</div>
    <ol class="leaders fx-list">${list.map((p, i) => `<li><span class="rk num">${i + 1}</span>${tlogo(p.team)}<span class="who"><b>${p.active ? playerBtn(p, p.team) : esc(p.name)}</b>${p.active ? '<small class="fx-active">aktiv</small>' : ''}</span><span class="val num">${fmt(p.value)}</span></li>`).join('')}</ol></section>`;
  // Kader-Fakten
  const now = Date.now();
  const age = (b) => (b ? (now - new Date(`${b}T00:00:00`)) / (365.2425 * 864e5) : 0);
  const ps = d.roster.players.filter((p) => p.birth || p.height);
  const withAge = ps.filter((p) => p.birth), withH = ps.filter((p) => p.height > 150);
  const pick = (arr, f, dir) => [...arr].sort((a, b) => (f(b) - f(a)) * dir)[0];
  const card = (label, p, val) => (p ? `<div class="fx-card">${p.img ? `<img src="${esc(p.img)}" alt="" loading="lazy">` : ''}<span class="fx-k">${label}</span><b class="num">${val}</b>
    <span class="fx-who">${playerBtn(p, p.team)}</span><small>${esc(tname(p.team))}</small></div>` : '');
  const oldest = pick(withAge, (p) => age(p.birth), 1), youngest = pick(withAge, (p) => age(p.birth), -1);
  const tallest = pick(withH, (p) => p.height, 1), shortest = pick(withH, (p) => p.height, -1);
  const m2 = (cm) => `${(cm / 100).toFixed(2).replace('.', ',')} m`;
  const nations = {}; for (const p of d.roster.players) if (p.country) nations[p.country] = (nations[p.country] || 0) + 1;
  const natList = Object.entries(nations).sort((a, b) => b[1] - a[1]);
  const teamAvg = Object.keys(total).map((c) => { const a = withAge.filter((p) => p.team === c); return { c, v: a.length ? a.reduce((s, p) => s + age(p.birth), 0) / a.length : 0 }; }).filter((x) => x.v).sort((a, b) => a.v - b.v);
  const rosterHtml = `<section class="fx-sec" aria-labelledby="fxRoster"><h3 id="fxRoster">Kader-Fakten <small>${d.total} Spieler</small></h3>
    <div class="fx-cards">${card('Ältester', oldest, `${Math.floor(age(oldest?.birth))} J.`)}${card('Jüngster', youngest, `${Math.floor(age(youngest?.birth))} J.`)}${card('Grösster', tallest, m2(tallest?.height || 0))}${card('Kleinster', shortest, m2(shortest?.height || 0))}</div>
    <div class="fx-pair"><div class="fx-box"><span class="fx-k">Nationen</span><b class="num">${natList.length}</b><ul>${natList.slice(0, 6).map(([c, n]) => `<li><span>${esc(countryName(c, c))}</span><b class="num">${n}</b></li>`).join('')}</ul></div>
      <div class="fx-box"><span class="fx-k">Durchschnittsalter</span><ul>${[...teamAvg.slice(0, 3).map((x) => ['jung', x]), ...teamAvg.slice(-3).reverse().map((x) => ['alt', x])].map(([k, x]) => `<li><span>${tlogo(x.c)}${esc(tname(x.c))}</span><b class="num">${x.v.toFixed(1).replace('.', ',')} J.</b></li>`).join('')}</ul><small class="fx-note">die drei jüngsten und ältesten Teams</small></div></div></section>`;
  dlg.innerHTML = `<div class="box-in fx">${top}${nbaHtml}${atHtml}${rosterHtml}<p class="box-note small">Daten: EuroLeague; NBA-Vereine laut Wikipedia/Wikidata · Stand ${esc(zTime(new Date(d.updated)))}</p></div>`;
}

// ---------- Daten holen ----------
let playersError = '', playersLoading = null;
function loadPlayers() {
  if (players) return Promise.resolve();
  if (playersLoading) return playersLoading;
  const url = testData ? 'players-data.json' : `${DATA_URL}?players=1`;
  playersLoading = fetch(url, { headers: testData ? {} : { apikey: SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(20000) })
    .then(async (res) => { const d = await res.json(); if (!res.ok || !Array.isArray(d?.players)) throw new Error(); players = d; playersError = ''; })
    .catch(() => { playersError = 'Die Spielerstatistik ist gerade nicht erreichbar.'; })
    .finally(() => { playersLoading = null; });
  return playersLoading;
}

async function loadData() {
  try {
    const headers = testData ? {} : { apikey: SUPABASE_ANON_KEY };
    const res = await fetch(DATA_URL, { headers, cache: 'no-store', signal: AbortSignal.timeout(20000) });
    const d = await res.json().catch(() => null);
    if (!res.ok || !Array.isArray(d?.games)) throw new Error(d?.error || `Fehler ${res.status}`);
    data = d;
    dataError = res.headers.get('x-offline') ? staleText(res.headers.get('x-offline'), d.updated) : '';
  } catch {
    dataError = data ? 'Live-Daten gerade nicht erreichbar – angezeigt wird der letzte Stand.' : 'Resultate und Spielplan sind gerade nicht erreichbar. Bitte später nochmals öffnen.';
  }
}

// Highlights-Videos (YouTube-Kanal der EuroLeague, von der Funktion den Spielen zugeordnet); ohne Antwort weiter ohne
let videosAt = 0;
async function loadVideos() {
  if (testData) return;
  videosAt = Date.now();
  try {
    const res = await fetch(`${DATA_URL}?videos=1`, { headers: { apikey: SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(20000) });
    const d = await res.json();
    if (res.ok && d?.games && typeof d.games === 'object') videos = d.games;
  } catch { /* Videos sind nur eine Beigabe */ }
}
// ---------- Podcasts: Leiste «Neu zum Hören» über den News, eigener Player (?podcasts=1) ----------
// Abgespielt wird die Audiodatei aus dem Podcast-Feed; Spotify erst beim Antippen von «Spotify ↗» (kein Tracking beim Öffnen)
let pods = null, podsAt = 0;
const POD_POLL_MS = 30 * 60 * 1000;
const podState = { id: '', i: 0 };
const podEps = (s) => (Array.isArray(s?.eps) && s.eps.length ? s.eps : s?.ep ? [s.ep] : []);
// Weiterhören: Position pro Folge auf diesem Gerät (localStorage), höchstens 60 Folgen; «gehört» ab 60 s vor Schluss
const podKey = (s, e) => `${s.id}|${e.at || e.title}`;
const podPosAll = () => { try { return JSON.parse(store.get('el-pod-pos', '{}')) || {}; } catch { return {}; } };
const podPos = (s, e) => podPosAll()[podKey(s, e)] || null;
function podSavePos(force) {
  const cur = podCur(), a = $('#podAudio');
  if (!cur || !a.src || (!force && Date.now() - (podSavePos.at || 0) < 5000)) return;
  podSavePos.at = Date.now();
  const d = a.duration || cur.ep.dur || 0, done = a.ended || (d > 120 && a.currentTime > d - 60);
  const all = podPosAll(), k = podKey(cur.s, cur.ep);
  if (a.currentTime < 10 && !done && !all[k]) return;
  all[k] = { t: Math.floor(a.currentTime), d: Math.floor(d), done: done || !!all[k]?.done, at: Date.now() };
  const keys = Object.keys(all).sort((x, y) => all[y].at - all[x].at);
  keys.slice(60).forEach((x) => delete all[x]);
  store.set('el-pod-pos', JSON.stringify(all));
}
// Fortschritt einer Folge: Balken plus «Weiterhören bei …» bzw. «Gehört»
function podProg(s, e) {
  const p = podPos(s, e);
  if (!p) return '';
  const d = p.d || e.dur || 0, w = p.done ? 100 : d ? Math.min(100, Math.round(p.t / d * 100)) : 0;
  return `<span class="pod-prog" aria-hidden="true"><i style="width:${w}%"></i></span><small class="pod-pos">${p.done ? '✓ Gehört' : `Weiterhören bei ${mmss(p.t)}`}</small>`;
}
const podCur = () => { const s = (pods || []).find((x) => x.id === podState.id); return s ? { s, ep: podEps(s)[podState.i] || s.ep } : null; };
async function loadPods() {
  if (testData) return;
  podsAt = Date.now();
  try {
    const res = await fetch(`${DATA_URL}?podcasts=1`, { headers: { apikey: SUPABASE_ANON_KEY }, signal: AbortSignal.timeout(20000) });
    const d = await res.json();
    if (res.ok && Array.isArray(d?.shows)) { pods = d.shows; renderPods(); }
  } catch { /* Podcasts sind nur eine Beigabe */ }
}
const podAgo = (iso) => {
  const d = Math.floor((Date.now() - Date.parse(iso)) / 864e5);
  return !iso ? '' : d <= 0 ? 'Heute' : d === 1 ? 'Gestern' : d < 7 ? `Vor ${d} Tagen` : new Date(iso).toLocaleDateString('de-CH', { day: 'numeric', month: 'numeric' });
};
const podLen = (s) => (s >= 3600 ? `${Math.floor(s / 3600)} Std. ${Math.round((s % 3600) / 60)} Min.` : s ? `${Math.round(s / 60)} Min.` : '');
// YouTube-Podcasts (ohne Audio-Feed, z. B. EURO INSIDERS): Knopf öffnet die Folge in YouTube statt im eigenen Player
const YT_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="14" rx="4"/><path d="M10 9l5 3-5 3z" fill="currentColor"/></svg>';
const ytBtn = (s, e, main = true) => `<a class="pm-btn${main ? ' main' : ''} pm-yt" href="${esc(e.url)}" target="_blank" rel="noopener" aria-label="In YouTube ansehen: ${esc(e.title)}">${YT_SVG}</a>`;
const podImg = (s, cls = 'pod-cov') => (/^https:\/\/([a-z0-9-]+\.mzstatic\.com|i\.ytimg\.com\/vi)\//.test(s.art || '') ? `<img class="${cls}" src="${esc(s.art)}" alt="" loading="lazy">` : `<span class="${cls} none" aria-hidden="true">${esc(s.name.slice(0, 2))}</span>`);
// Variante D: eine schmale Karte «EuroLeague Podcasts» (Cover + Anzahl neuer Folgen); aufgeklappt die neuste Folge je Podcast
let podsOpen = false;
function renderPods() {
  const box = $('#pods');
  if (!box) return;
  const list = [...(pods || [])].sort((a, b) => Date.parse(b.ep.at || 0) - Date.parse(a.ep.at || 0));
  box.hidden = !list.length;
  if (!list.length) return;
  const audio = $('#podAudio'), playing = audio && !audio.paused;
  const fresh = list.filter((s) => s.ep.at && Date.now() - Date.parse(s.ep.at) < 7 * 864e5 && !podPos(s, s.ep)?.done).length;
  box.innerHTML = `<details class="pods-card" id="podsCard"${podsOpen ? ' open' : ''}><summary>
      <span class="pods-covs" aria-hidden="true">${list.slice(0, 4).map((s) => podImg(s, 'pod-cov xs')).join('')}</span>
      <span class="pods-sum"><b>EuroLeague Podcasts</b><small>${fresh ? `${fresh} ${fresh === 1 ? 'neue Folge' : 'neue Folgen'}` : `${list.length} Podcasts`} · zuletzt ${esc(podAgo(list[0].ep.at).replace(/^[A-ZÄÖÜ]/, (c) => c.toLowerCase()))}</small></span>
      <span class="pods-chev" aria-hidden="true">›</span></summary>
    <div class="pods-list">${list.map((s) => {
      const on = podState.id === s.id && podState.i === 0;
      return `<div class="pod-row${on ? ' on' : ''}"><button type="button" class="pod-open" data-act="pod-open" data-id="${esc(s.id)}" aria-label="Folgen von ${esc(s.name)} anzeigen">${podImg(s, 'pod-cov sm')}</button>
        <div class="pod-txt" data-act="pod-open" data-id="${esc(s.id)}"><b title="${esc(s.ep.title)}">${esc(s.ep.title)}</b><small>${esc(s.name)} · ${esc(podAgo(s.ep.at))}${s.ep.dur ? ` · ${podLen(s.ep.dur)}` : ''}</small>${podProg(s, s.ep)}</div>
        ${s.yt ? ytBtn(s, s.ep) : `<button type="button" class="pm-btn main" data-act="pod-play" data-id="${esc(s.id)}" aria-label="${on && playing ? 'Pause' : 'Abspielen'}: ${esc(s.ep.title)}">${on && playing ? '❚❚' : PLAY_SVG}</button>`}</div>`;
    }).join('')}</div></details>`;
}
// Blatt mit den letzten Folgen eines Podcasts (Antippen von Cover, Titel oder «Folgen»)
function renderPodSheet() {
  const dlg = $('#podDlg'), s = (pods || []).find((x) => x.id === dlg.dataset.id);
  if (!s) return;
  const a = $('#podAudio'), eps = podEps(s);
  dlg.innerHTML = `<div class="box-in"><div class="box-top pod-sh">${podImg(s, 'pod-cov lg')}<div><h2 id="podDlgTitle">${esc(s.name)}</h2><p class="box-note small">${esc(s.by)} · ${eps.length === 1 ? 'neuste Folge' : `${eps.length} letzte Folgen`}</p></div>
    <button type="button" class="box-close" data-act="pod-sheet-close" aria-label="Schliessen">×</button></div>
    <div class="pod-acts"><a class="pod-ext" href="${esc(s.spotify)}" target="_blank" rel="noopener">In Spotify öffnen ↗</a>${s.link ? `<a class="pod-ext" href="${esc(s.link)}" target="_blank" rel="noopener">${s.yt ? 'YouTube' : 'Apple Podcasts'} ↗</a>` : ''}</div>
    <ol class="pod-eps">${eps.map((e, i) => {
      const on = podState.id === s.id && podState.i === i, playing = on && !a.paused;
      const fresh = e.at && Date.now() - Date.parse(e.at) < 3 * 864e5;
      return `<li class="${on ? 'on' : ''}"><div class="pod-txt"><b>${esc(e.title)}</b><small>${fresh ? '<span class="pod-new">Neu</span> · ' : ''}${esc(podAgo(e.at))}${e.dur ? ` · ${podLen(e.dur)}` : ''}</small>${podProg(s, e)}</div>
        ${s.yt ? ytBtn(s, e) : `<button type="button" class="pm-btn${playing ? '' : ' main'}" data-act="pod-play" data-id="${esc(s.id)}" data-i="${i}" aria-label="${playing ? 'Pause' : 'Abspielen'}: ${esc(e.title)}">${playing ? '❚❚' : PLAY_SVG}</button>`}</li>`;
    }).join('')}</ol></div>`;
}
function openPodSheet(id) {
  const dlg = $('#podDlg');
  dlg.dataset.id = id;
  renderPodSheet();
  if (!dlg.open) dlg.showModal();
}
$('#podDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
// Mini-Leiste (Variante 3): Farbe des Covers, Fortschritt als Ring um Pause/Weiter, 30 s vor. Antippen öffnet das Blatt.
const POD_RING = 2 * Math.PI * 19;
function podMini() {
  const cur = podCur(), s = cur?.s, bar = $('#podMini'), a = $('#podAudio');
  if (!s || !bar) { if (bar) bar.hidden = true; document.body.classList.remove('pod-on'); return; }
  bar.hidden = false; document.body.classList.add('pod-on');
  bar.innerHTML = `<button type="button" class="pm-open" data-act="pod-now" aria-label="Player öffnen: ${esc(cur.ep.title)}">${podImg(s, 'pod-cov sm')}<span class="pm-txt"><b>${esc(cur.ep.title)}</b><small>${esc(s.name)}</small></span></button>
    <button type="button" class="pm-skip" data-act="pod-skip" data-s="30" aria-label="30 Sekunden vor"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/></svg><small>30</small></button>
    <span class="pm-ring"><svg viewBox="0 0 42 42" aria-hidden="true"><circle cx="21" cy="21" r="19" class="bg"/><circle cx="21" cy="21" r="19" class="fg" id="podRing" stroke-dasharray="${POD_RING.toFixed(1)}" stroke-dashoffset="${POD_RING.toFixed(1)}"/></svg>
      <button type="button" data-act="pod-toggle" aria-label="${a.paused ? 'Weiter' : 'Pause'}">${a.paused ? PLAY_SVG : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 4h4v16H6zM14 4h4v16h-4z"/></svg>'}</button></span>`;
  podTint(s).then((c) => { if (podCur()?.s === s) { if (c) bar.style.setProperty('--tint', c); else bar.style.removeProperty('--tint'); } });
  podTick();
}
function podTick() {
  const a = $('#podAudio');
  if (!a) return;
  const d = a.duration || podCur()?.ep.dur || 0, ring = $('#podRing');
  if (ring) ring.setAttribute('stroke-dashoffset', (POD_RING * (1 - (d ? Math.min(1, a.currentTime / d) : 0))).toFixed(1));
  const ns = $('#podNowSeek');
  if (ns) {
    if (document.activeElement !== ns) ns.value = d ? Math.round(a.currentTime / d * 1000) : 0;
    $('#podNowCur').textContent = mmss(Math.floor(a.currentTime));
    $('#podNowLeft').textContent = d ? `−${mmss(Math.max(0, Math.floor(d - a.currentTime)))}` : '';
    const sl = $('#podNowSleep'); if (sl && podSleep.until) sl.textContent = podSleepTxt();
  }
}
// ---------- «Jetzt läuft»: grosse Player-Ansicht (Mini-Player antippen) ----------
// Hintergrund in der Farbe des Covers, Tempo pro Podcast (Gerät), Schlaf-Timer, «Gehört», Teilen, danach automatisch die
// neuste ungehörte Folge. Alles auf dem Gerät gespeichert (localStorage), nichts geht an den Server.
const POD_RATES = [1, 1.25, 1.5, 2, 0.8];
const POD_SLEEP = [0, 15, 30, 60, -1]; // Minuten; -1 = am Ende der Folge
const podSleep = { m: 0, until: 0, timer: 0 };
const podJson = (k) => { try { return JSON.parse(store.get(k, '{}')) || {}; } catch { return {}; } };
const podRateOf = (id) => Number(podJson('el-pod-rate')[id]) || 1;
const podAuto = () => store.get('el-pod-auto', '1') === '1';
const podTints = new Map();
// Mittlere Farbe des Covers (mzstatic erlaubt das Auslesen), etwas abgedunkelt, damit weisse Schrift lesbar bleibt
function podTint(s) {
  if (podTints.has(s.id)) return Promise.resolve(podTints.get(s.id));
  if (!/^https:\/\/[a-z0-9-]+\.mzstatic\.com\//.test(s.art || '')) return Promise.resolve('');
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 12;
        const x = c.getContext('2d'); x.drawImage(img, 0, 0, 12, 12);
        const d = x.getImageData(0, 0, 12, 12).data; let r = 0, g = 0, b = 0;
        for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
        const n = d.length / 4, k = 0.62;
        const col = `rgb(${Math.round(r / n * k)}, ${Math.round(g / n * k)}, ${Math.round(b / n * k)})`;
        podTints.set(s.id, col); resolve(col);
      } catch { podTints.set(s.id, ''); resolve(''); }
    };
    img.onerror = () => { podTints.set(s.id, ''); resolve(''); };
    img.src = s.art.replace(/\d+x\d+bb\./, '60x60bb.');
  });
}
// Nächste Folge: die neuste noch nicht gehörte über alle Podcasts, ohne die laufende
function podQueue(n = 3) {
  const cur = podCur(), list = [];
  for (const s of pods || []) podEps(s).forEach((e, i) => { if (!(cur && cur.s === s && cur.ep === e) && !podPos(s, e)?.done && e.audio) list.push({ s, e, i }); });
  return list.sort((a, b) => Date.parse(b.e.at || 0) - Date.parse(a.e.at || 0)).slice(0, n);
}
const podNext = () => podQueue(1)[0] || null;
function podSetSleep(m) {
  clearTimeout(podSleep.timer);
  Object.assign(podSleep, { m, until: m > 0 ? Date.now() + m * 60000 : 0, timer: 0 });
  if (m > 0) podSleep.timer = setTimeout(() => { $('#podAudio').pause(); Object.assign(podSleep, { m: 0, until: 0 }); renderPodNow(); toast('Schlaf-Timer: Wiedergabe angehalten'); }, m * 60000);
}
const podSleepTxt = () => (podSleep.m === -1 ? 'Folgenende' : podSleep.until ? `${Math.max(1, Math.ceil((podSleep.until - Date.now()) / 60000))} Min.` : 'Timer');
// Grosse Ansicht (Variante C): halbes Blatt über der App. Kopf, Zeitleiste, Steuerung, Optionen in einer Reihe, «Danach»
function renderPodNow() {
  const dlg = $('#podNow'), cur = podCur(), a = $('#podAudio');
  if (!dlg?.open) return;
  if (!cur) { dlg.close(); return; }
  const { s, ep } = cur, rate = podRateOf(s.id), q = podQueue(3);
  const svg = (p, cls = '') => `<svg viewBox="0 0 24 24" aria-hidden="true"${cls ? ` class="${cls}"` : ''}>${p}</svg>`;
  dlg.innerHTML = `<div class="pn-in"><span class="pn-grab" aria-hidden="true"></span>
    <div class="pn-hd">${podImg(s, 'pn-cov')}<div class="pn-ti"><b id="podNowTitle">${esc(ep.title)}</b><small>${esc(s.name)}, ${esc(podAgo(ep.at).replace(/^[A-ZÄÖÜ]/, (c) => c.toLowerCase()))}</small></div>
      <button type="button" class="pn-x" data-act="pod-now-close" aria-label="Schliessen">${svg('<path d="M6 9l6 6 6-6"/>')}</button></div>
    <div class="pn-seek"><input type="range" id="podNowSeek" min="0" max="1000" value="0" aria-label="Position"><div class="num"><span id="podNowCur">0:00</span><span id="podNowLeft"></span></div></div>
    <div class="pn-ctrl"><button type="button" class="pn-sk" data-act="pod-skip" data-s="-15" aria-label="15 Sekunden zurück">${svg('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>')}<small>15</small></button>
      <button type="button" class="pn-play" data-act="pod-toggle" aria-label="${a.paused ? 'Weiter' : 'Pause'}">${a.paused ? PLAY_SVG : svg('<path d="M6 4h4v16H6zM14 4h4v16h-4z"/>', 'f')}</button>
      <button type="button" class="pn-sk" data-act="pod-skip" data-s="30" aria-label="30 Sekunden vor">${svg('<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>')}<small>30</small></button></div>
    <div class="pn-opts">
      <button type="button" data-act="pod-rate" aria-label="Tempo ändern">${String(rate).replace('.', ',')}×</button>
      <button type="button" data-act="pod-sleep" class="${podSleep.m ? 'on' : ''}" aria-label="Schlaf-Timer">${svg('<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>')}<span id="podNowSleep">${podSleepTxt()}</span></button>
      <button type="button" data-act="pod-done" aria-label="Als gehört markieren">${svg('<path d="M5 12l5 5 9-10"/>')}Gehört</button>
      <button type="button" data-act="pod-share" aria-label="Folge teilen">${svg('<path d="M12 3v12M7 8l5-5 5 5M5 14v5h14v-5"/>')}</button></div>
    ${q.length ? `<div class="pn-queue"><div class="pn-qh"><b>Danach</b><label><input type="checkbox" id="podAuto"${podAuto() ? ' checked' : ''}> automatisch</label></div>
      ${q.map((x) => `<button type="button" class="pn-q" data-act="pod-play" data-id="${esc(x.s.id)}" data-i="${x.i}" aria-label="Abspielen: ${esc(x.e.title)}">${podImg(x.s, 'pod-cov sm')}<span><b>${esc(x.e.title)}</b><small>${esc(x.s.name)}${x.e.dur ? `, ${podLen(x.e.dur)}` : ''}</small></span></button>`).join('')}</div>` : ''}
    <div class="pn-foot"><a href="${esc(s.spotify)}" target="_blank" rel="noopener">In Spotify öffnen</a><button type="button" data-act="pod-close">Player schliessen</button></div>
  </div>`;
  podTick();
}
function openPodNow() {
  const dlg = $('#podNow');
  if (!dlg || !podCur()) return;
  if (!dlg.open) dlg.showModal();
  renderPodNow();
}
$('#podNow')?.addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });

function podPlay(id, i = 0) {
  const a = $('#podAudio'), s = (pods || []).find((x) => x.id === id), ep = podEps(s)[i];
  if (!s || !ep || !ep.audio) return;
  if (podState.id === id && podState.i === i) { if (a.paused) a.play().catch(() => {}); else a.pause(); return; }
  podSavePos(true);
  if (brief.on) briefStop();
  Object.assign(podState, { id, i });
  a.src = ep.audio;
  const saved = podPos(s, ep);
  if (saved && !saved.done && saved.t > 10) a.addEventListener('loadedmetadata', () => { a.currentTime = Math.max(0, saved.t - 3); }, { once: true });
  a.playbackRate = a.defaultPlaybackRate = podRateOf(id);
  a.play().catch(() => {});
  if ('mediaSession' in navigator) {
    try { navigator.mediaSession.metadata = new MediaMetadata({ title: ep.title, artist: s.name, album: 'EuroLeague-Podcasts', artwork: s.art ? [{ src: s.art, sizes: '600x600' }] : [] }); } catch { /* ältere Browser */ }
  }
  podMini(); renderPods(); renderPodNow();
}
{
  const a = $('#podAudio');
  // iOS setzt das Tempo bei neuer Quelle zurück: beim Start wieder setzen
  a.addEventListener('play', () => { const r = podRateOf(podState.id); if (a.playbackRate !== r) a.playbackRate = r; });
  // Ende: Schlaf-Timer «Folgenende» stoppt; sonst (falls eingeschaltet) die nächste ungehörte Folge
  a.addEventListener('ended', () => {
    if (podSleep.m === -1) { podSetSleep(0); return; }
    if (podAuto()) { const n = podNext(); if (n) setTimeout(() => podPlay(n.s.id, n.i), 600); }
  });
  if ('mediaSession' in navigator) {
    const ms = navigator.mediaSession, set = (k, f) => { try { ms.setActionHandler(k, f); } catch { /* nicht unterstützt */ } };
    set('seekbackward', () => { a.currentTime = Math.max(0, a.currentTime - 15); });
    set('seekforward', () => { a.currentTime = Math.min(a.duration || 1e9, a.currentTime + 30); });
    set('nexttrack', () => { const n = podNext(); if (n) podPlay(n.s.id, n.i); });
  }
  ['play', 'pause', 'ended'].forEach((ev) => a.addEventListener(ev, () => { if (ev !== 'play') podSavePos(true); podMini(); renderPods(); if ($('#podDlg').open) renderPodSheet(); renderPodNow(); }));
  a.addEventListener('timeupdate', () => { podTick(); podSavePos(false); });
  window.addEventListener('pagehide', () => podSavePos(true));
  a.addEventListener('loadedmetadata', podTick);
  document.addEventListener('input', (e) => { if ((e.target.id === 'podSeek' || e.target.id === 'podNowSeek') && a.duration) a.currentTime = e.target.value / 1000 * a.duration; });
  document.addEventListener('change', (e) => { if (e.target.id === 'podAuto') { store.set('el-pod-auto', e.target.checked ? '1' : '0'); renderPodNow(); } });
}
const videosOf = (code) => (Array.isArray(videos[code]) ? videos[code] : []);
const mainVideo = (code) => videosOf(code).find((v) => v.k === 'main') || null;
const ytThumb = (id) => `https://i.ytimg.com/vi/${encodeURIComponent(id)}/mqdefault.jpg`;
const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
const VIDEO_KIND = { main: 'Highlights', last5: 'Letzte 5 Minuten', player: 'Spieler', pre: 'Vor dem Spiel', other: 'Video' };
// Videokamera vor dem Play-Symbol: zeigt in der Spielzeile, dass es die Spielzusammenfassung ist
const CAM_SVG = '<svg class="cam" viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="6" width="13" height="12" rx="2.5"/><path d="M15.5 10.5 21.5 7v10l-6-3.5z"/></svg>';
const PLAY_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z"/></svg>';

// Verletzte Spieler (injuries.json, von der täglichen News-Aufgabe gepflegt): id → Eintrag
let injuries = new Map();
async function loadInjuries() {
  try {
    const res = await fetch('../../injuries.json', { cache: 'no-cache' });
    const d = await res.json();
    if (Array.isArray(d?.players)) { injuries = new Map(d.players.map((p, k) => [p.id ? String(p.id) : `n${k}`, p])); return true; }
  } catch { /* ohne Liste weiter */ }
  return false;
}
// Zuordnung über die EuroLeague-ID oder – falls die News-Aufgabe keine ID kennt – über Team + Nachname
const lastWord = (n) => String(n || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().split(/\s+/).pop();
function injuryOf(p) {
  if (!p) return null;
  const byId = p.id && injuries.get(String(p.id));
  if (byId) return byId;
  const lw = lastWord(p.name || p.last);
  for (const i of injuries.values()) if (!i.id && lw && lastWord(i.name) === lw && (!p.team || !i.team || i.team === p.team)) return i;
  return null;
}
const injTag = (p) => { const i = injuryOf(p); return i ? `<span class="inj-tag${i.status === 'doubtful' ? ' doubt' : ''}" title="${esc(i.status === 'doubtful' ? 'Einsatz fraglich' : 'Verletzt')}: ${esc(i.note)}">${i.status === 'doubtful' ? 'Fraglich' : 'Verletzt'}</span>` : ''; };
const dmy = (iso) => { const [y, m, d] = String(iso || '').split('-'); return d ? `${Number(d)}.${Number(m)}.${y}` : ''; };

async function loadNews() {
  try {
    const res = await fetch('../../news.json', { cache: 'no-cache' });
    const n = await res.json();
    if (Array.isArray(n?.items)) { const changed = JSON.stringify(n) !== JSON.stringify(news); news = n; await loadInjuries(); return changed; }
  } catch { /* behalten, was da ist */ }
  return false;
}

function idleDelay() {
  const now = Date.now(), next = Math.min(...(data?.games || []).filter((g) => g.status === 'pre' && new Date(g.utc) > now).map((g) => new Date(g.utc) - 20 * 60000));
  return Math.max(SOON_POLL_MS, Math.min(IDLE_POLL_MS, next - now));
}
function liveSoon() {
  const now = Date.now();
  return (data?.games || []).some((g) => g.status === 'live' || (g.status === 'pre' && new Date(g.utc) - now < 20 * 60000 && now - new Date(g.utc) < 4 * 3600e3));
}

let dataTimer, newsAt = 0;
async function refresh({ withNews = false } = {}) {
  clearTimeout(dataTimer);
  const [, newsChanged] = await Promise.all([loadData(), withNews || Date.now() - newsAt > NEWS_POLL_MS ? loadNews() : Promise.resolve(false),
    Date.now() - videosAt > VIDEO_POLL_MS ? loadVideos() : null, Date.now() - podsAt > POD_POLL_MS ? loadPods() : null]);
  if (withNews || newsChanged) { newsAt = Date.now(); renderFeed(); }
  render();
  if ($('#teamDlg').open) renderTeamPage();
  if (document.visibilityState === 'visible') dataTimer = setTimeout(refresh, (data?.games || []).some((g) => g.status === 'live') ? LIVE_POLL_MS : liveSoon() ? SOON_POLL_MS : idleDelay());
}

// ---------- Bedienung ----------
document.addEventListener('click', (e) => {
  if (profileMenuOpen && !e.target.closest('#profileMenu, #profileBtn, [data-act="profile-menu"]')) { profileMenuOpen = false; renderProfileMenu(); }
  if (e.target.closest('a.el-tv')) return; // EuroLeague TV öffnen, nicht den Spielbericht
  const t = e.target.closest('[data-act], [data-team], .el-seg [data-tab]');
  if (!t) return;
  if (t.matches('.el-seg [data-tab]')) return setTab(t.dataset.tab);
  if (t.dataset.team) { sel = t.dataset.team; store.set('el-team', sel); return render(); }
  const act = t.dataset.act;
  if (act === 'toggle-table') {
    open.table = !open.table; render();
  } else if (act === 'open-next') {
    // «Spielplan» auf der Teamseite: Spieltag des nächsten Spiels in der Resultatliste zeigen
    if (t.dataset.r) roundSel = Number(t.dataset.r);
    $('#teamDlg')?.open && $('#teamDlg').close();
    setTab('spiel', false); render();
    $('.round-nav')?.scrollIntoView({ behavior: reduceMotion() ? 'auto' : 'smooth', block: 'start' });
  } else if (act === 'round') { roundSel = Number(t.dataset.r); const id = t.id; render(); const b = document.getElementById(id); (b && !b.disabled ? b : $('.round-btn:not(:disabled)'))?.focus({ preventScroll: true }); }
  else if (act === 'show-news') showNews(Number(t.dataset.i));
  else if (act === 'news-cat') { feedState.cat = t.dataset.cat; renderFeed(); }
  else if (act === 'news-search') {
    feedState.search = !feedState.search; $('#feedTools').hidden = !feedState.search;
    if (!feedState.search && feedState.q) { feedState.q = ''; $('#newsSearch').value = ''; }
    renderFeed(); if (feedState.search) $('#newsSearch').focus();
  }
  else if (act === 'news-allread') { newsMarkRead((news?.items || []).map(newsKey), true); renderFeed(); }
  else if (act === 'brief-play') briefStart();
  else if (act === 'brief-pause') briefStop();
  else if (act === 'brief-next') { if (brief.list.length) { brief.i = Math.min(brief.list.length - 1, brief.i + 1); if (brief.on) briefSpeak(); else renderFeed(); } }
  else if (act === 'brief-prev') { if (brief.list.length) { brief.i = Math.max(0, brief.i - 1); if (brief.on) briefSpeak(); else renderFeed(); } }
  else if (act === 'brief-rate') { brief.rate = BRIEF_RATES[(BRIEF_RATES.indexOf(brief.rate) + 1) % BRIEF_RATES.length]; store.set('el-brief-rate', String(brief.rate)); if (brief.on) briefSpeak(); else renderFeed(); }
  else if (act === 'more') {
    const i = Number(t.dataset.i);
    if (feedState.expanded.has(i)) feedState.expanded.delete(i); else { feedState.expanded.add(i); const it = news?.items?.[i]; if (it) newsMarkRead([newsKey(it)]); }
    renderFeed();
  } else if (act === 'share') share(Number(t.dataset.i));
  else if (act === 'box') openBox(Number(t.dataset.code));
  else if (act === 'box-video') openBox(Number(t.dataset.code), 'videos');
  else if (act === 'box-view') { boxState.view = t.dataset.v; boxState.playing = false; renderBox(); }
  else if (act === 'video-play') { boxState.vid = t.dataset.id; boxState.playing = true; renderBox(); $('#box .vstage')?.scrollIntoView({ block: 'nearest' }); }
  else if (act === 'box-close') $('#box').close();
  else if (act === 'top-team') { boxState.topTeam = Number(t.dataset.i) || 0; renderBox(); }
  else if (act === 'top-by') { boxState.topBy = topKey(t.dataset.by); renderBox(); }
  else if (act === 'box-team') { boxState.team = Number(t.dataset.i); boxState.shooter = ''; boxState.shotV = 0; renderBox(); }
  else if (act === 'shot-v' || act === 'shot-court') {
    const ns = t.dataset.ns === 'pl' ? 'pl' : 'box', st = ns === 'pl' ? playerState : boxState;
    if (act === 'shot-court') { st.court = t.dataset.k; if (st.court === 'zones') st.shotV = 0; }
    else { const v = t.dataset.v; st.shotV = st.court !== 'zones' && st.shotV === v ? 0 : v; st.court = 'dots'; } // aus der Zonen-Ansicht: zu den Würfen wechseln
    refreshShots(ns);
    $(`#${ns === 'pl' ? 'plShotBody' : 'shotBody'} [data-act="${act}"][data-${act === 'shot-v' ? 'v' : 'k'}="${act === 'shot-v' ? t.dataset.v : t.dataset.k}"]`)?.focus();
  }
  else if (act === 'team') openTeam(t.dataset.c);
  else if (act === 'team-close') $('#teamDlg').close();
  else if (act === 'facts') openFacts();
  else if (act === 'facts-close') $('#factsDlg').close();
  else if (act === 'stats') openStats();
  else if (act === 'stats-close') $('#statsDlg').close();
  else if (act === 'stat-info') openStatInfo(t.dataset.k);
  else if (act === 'info-close') $('#infoDlg').close();
  else if (act === 'facts-cat') { factsState.cat = t.dataset.cat; renderFacts(); }
  else if (act === 'player') openPlayer(t.dataset.id, t.dataset.pteam);
  else if (act === 'player-close') $('#playerDlg').close();
  else if (act === 'player-metric') { playerState.metric = t.dataset.k; renderPlayer(); }
  else if (act === 'player-bar') { playerState.sel = Number(t.dataset.i); const c = $('#pcChart'); if (c && playerState.data) c.innerHTML = playerChart(playerState.data); }
  else if (act === 'toggle-leaders') {
    open.leaders = !open.leaders; render();
    if (open.leaders && !players) loadPlayers().then(render);
  } else if (act === 'leader-cat') { leaderState.cat = t.dataset.cat; render(); }
  else if (act === 'leader-fav') { leaderState.fav = t.checked; render(); }
  else if (act === 'theme') toggleTheme();
  else if (act === 'pod-play') podPlay(t.dataset.id, Number(t.dataset.i || 0));
  else if (act === 'pod-open') openPodSheet(t.dataset.id);
  else if (act === 'pod-sheet-close') $('#podDlg').close();
  else if (act === 'pod-now') openPodNow();
  else if (act === 'pod-now-close') $('#podNow')?.close();
  else if (act === 'pod-rate') {
    const cur = podCur(); if (!cur) return;
    const all = podJson('el-pod-rate'), r = POD_RATES[(POD_RATES.indexOf(podRateOf(cur.s.id)) + 1) % POD_RATES.length];
    all[cur.s.id] = r; store.set('el-pod-rate', JSON.stringify(all)); $('#podAudio').playbackRate = r; renderPodNow();
  } else if (act === 'pod-sleep') {
    const m = POD_SLEEP[(POD_SLEEP.indexOf(podSleep.m) + 1) % POD_SLEEP.length]; podSetSleep(m); renderPodNow();
    toast(m === 0 ? 'Schlaf-Timer aus' : m === -1 ? 'Stoppt am Ende der Folge' : `Stoppt in ${m} Minuten`);
  } else if (act === 'pod-done') {
    const cur = podCur(), a = $('#podAudio'); if (!cur) return;
    const all = podPosAll(), d = Math.floor(a.duration || cur.ep.dur || 0);
    all[podKey(cur.s, cur.ep)] = { t: d, d, done: true, at: Date.now() }; store.set('el-pod-pos', JSON.stringify(all));
    const n = podAuto() ? podNext() : null;
    if (n) podPlay(n.s.id, n.i); else { a.pause(); renderPodNow(); renderPods(); }
    toast('Als gehört markiert');
  } else if (act === 'pod-share') {
    const cur = podCur(); if (!cur) return;
    const url = cur.ep.url || cur.s.link || cur.s.spotify;
    if (navigator.share) navigator.share({ title: cur.ep.title, text: cur.s.name, url }).catch(() => {});
    else navigator.clipboard?.writeText(url).then(() => toast('Link kopiert')).catch(() => {});
  }
  else if (act === 'pod-toggle') { const a = $('#podAudio'); if (a.paused) a.play().catch(() => {}); else a.pause(); }
  else if (act === 'pod-skip') { const a = $('#podAudio'); a.currentTime = Math.max(0, a.currentTime + Number(t.dataset.s)); }
  else if (act === 'pod-close') { const a = $('#podAudio'); podSavePos(true); a.pause(); a.removeAttribute('src'); a.load(); Object.assign(podState, { id: '', i: 0 }); podSetSleep(0); podMini(); renderPods(); if ($('#podDlg').open) renderPodSheet(); if ($('#podNow')?.open) $('#podNow').close(); }
  else if (act === 'search') openSearch();
  else if (act === 'search-close') $('#searchDlg').close();
  else if (act === 'search-clear') { searchState.q = ''; searchState.sel = -1; $('#psInput').value = ''; drawSearch(); $('#psInput').focus(); }
  else if (act === 'logout') logout();
  else if (act === 'page-top') scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  else if (act === 'profile-menu') { profileMenuOpen = !profileMenuOpen; renderProfileMenu(); if (profileMenuOpen) $('#profileMenu .pm-item')?.focus(); }
  else if (act === 'fav-edit') { favEdit = true; profileMenuOpen = false; profileError = ''; renderProfileMenu(); renderFavSheet(); }
  else if (act === 'fav-close') closeFavSheet();
  else if (act === 'profile-logout') { profileMenuOpen = false; renderProfileMenu(); profileLogout(); }
  else if (act === 'push-toggle') { profileMenuOpen = false; renderProfileMenu(); togglePush(); }
  else if (act === 'welcome-open') { profileMenuOpen = false; renderProfileMenu(); openWelcome(); }
  else if (act === 'welcome-close') closeWelcome();
  else if (act === 'look') { setLook(!trikot()); renderProfileMenu(); }
  else if (act === 'main-team') { store.set('el-main', t.dataset.c); applyMainKit(); renderProfileMenu(); render(); }
  else if (act === 'pf-open') { profileMenuOpen = false; renderProfileMenu(); konto.openSecurity(); }
  else if (act === 'copy-link') { profileMenuOpen = false; renderProfileMenu(); copyAccessLink(); }
  else if (act === 'fav-toggle') toggleFav(t.dataset.c);
  else if (act === 'onboarding-done') { if (!FAV.length) return; onboarding = false; introStage = true; refreshProfileUI(); }
  else if (act === 'intro-done') { introStage = false; try { sessionStorage.setItem('el-welcome-seen', '1'); } catch { /* privates Fenster */ } enterApp(); }
  else if (act === 'profile-login-go' || act === 'profile-create-go') {
    const name = profileDraft.name.trim();
    const pin = profileDraft.pin.trim();
    if (!name || !/^\d{4,8}$/.test(pin)) { profileError = 'Name und eine PIN aus 4–8 Ziffern eingeben.'; refreshProfileUI(); return; }
    if (act === 'profile-login-go') profileLogin(name, pin); else profileCreate(name, pin);
  }
});

// ---------- Abmelden ----------
// Hebt die gemerkte Freischaltung (gate.js) wieder auf und lädt die Seite mit demselben Zugangs-Link neu,
// damit sofort wieder die Codeabfrage erscheint.
function logout() {
  let key = '';
  try {
    konto.signOut(); // Token auf dem Server sperren und vom Gerät nehmen
    key = localStorage.getItem('el-gate-key') || '';
    localStorage.removeItem('el-gate-ok');
    localStorage.removeItem('el-gate-key');
    if (!key) sessionStorage.setItem('el-gate-relogin', '1');
  } catch { /* privates Fenster */ }
  const url = new URL('../../', location.href);
  url.search = key ? `?key=${encodeURIComponent(key)}` : '';
  location.href = url.toString();
}
// Spielzeilen auch mit der Tastatur öffnen
document.addEventListener('keydown', (e) => {
  if (e.target.closest?.('a.el-tv')) return; // Link selbst behandelt Enter
  const t = e.target.closest?.('[data-act="box"], article[data-act="team"], g[data-act="team"]');
  if (t && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); if (t.dataset.act === 'box') openBox(Number(t.dataset.code)); else openTeam(t.dataset.c); }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && welcomeOpen) { closeWelcome(); return; } if (e.key === 'Escape' && favEdit && document.getElementById('favSheet')) { closeFavSheet(); return; } if (e.key === 'Escape' && profileMenuOpen) { profileMenuOpen = false; renderProfileMenu(); $('#profileBtn')?.focus(); } });
$('#newsSearch').addEventListener('input', (e) => { feedState.q = e.target.value; renderFeed(); });
$('#box').addEventListener('close', () => { clearInterval(boxState.timer); boxState.code = 0; boxState.playing = false; $('#box iframe')?.remove(); });
$('#teamDlg').addEventListener('close', () => { teamCode = ''; });
$('#playerDlg').addEventListener('close', () => { playerState.id = ''; });
$('#factsDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
$('#statsDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
$('#infoDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
$('#playerDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
$('#teamDlg').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
document.addEventListener('change', (e) => {
  if (e.target.id !== 'shotPlayer') return;
  boxState.shooter = e.target.value;
  refreshShots();
});
document.addEventListener('toggle', (e) => { if (e.target.id === 'topBox') boxState.topOpen = e.target.open; if (e.target.id === 'pppInfo') boxState.pppOpen = e.target.open; if (e.target.id === 'podsCard') podsOpen = e.target.open; }, true);
document.addEventListener('submit', (e) => { if (e.target.id === 'profileForm') e.preventDefault(); });
document.addEventListener('input', (e) => {
  if (e.target.id === 'profName') profileDraft.name = e.target.value;
  else if (e.target.id === 'profPin') profileDraft.pin = e.target.value;
});

// ---------- Spielersuche (Lupe oben) ----------
// Sucht nur Spieler, im Browser über die schon geladene Saison-Spielerliste (?players=1): keine Anfrage pro Tastendruck.
// Treffer am Namensanfang zuerst, dann nach PIR; ohne Eingabe: zuletzt gesucht und die Besten nach PIR.
const searchState = { q: '', sel: -1 };
const normTxt = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const recentIds = () => { try { return JSON.parse(store.get('el-search-recent', '[]')) || []; } catch { return []; } };
function searchHits(q) {
  const list = players?.players || [];
  q = normTxt(q.trim());
  if (!q) return [];
  const m = model();
  const score = (p) => {
    const n = normTxt(p.name);
    if (n.startsWith(q)) return 0;
    if (n.split(/[\s-]+/).some((w) => w.startsWith(q))) return 1;
    if (n.includes(q)) return 2;
    if (q.length >= 3 && normTxt(`${m?.teams?.[p.team]?.name || ''} ${short(p.team)} ${p.team}`).includes(q)) return 3;
    return 9;
  };
  return list.map((p) => [score(p), p]).filter((x) => x[0] < 9).sort((a, b) => a[0] - b[0] || b[1].pir - a[1].pir).slice(0, 8).map((x) => x[1]);
}
function searchMark(name, q) {
  const n = normTxt(name), k = normTxt(q.trim()), i = k ? n.indexOf(k) : -1;
  return i < 0 ? esc(name) : `${esc(name.slice(0, i))}<mark>${esc(name.slice(i, i + k.length))}</mark>${esc(name.slice(i + k.length))}`;
}
function searchListHtml() {
  if (!players) return `<li class="ps-empty">${esc(playersError || 'Lade Spieler …')}</li>`;
  const m = model(), q = searchState.q;
  const row = (p, i) => `<li role="option" id="ps-o${i}" data-i="${i}" aria-selected="${i === searchState.sel}">${playerImg(p, 'pimg sm')}<span class="ps-nm"><b>${searchMark(p.name, q)}</b><small>${esc(m?.teams?.[p.team]?.name || short(p.team))} · ${p.gp} ${p.gp === 1 ? 'Spiel' : 'Spiele'}</small></span><span class="ps-v num"><b>${de1(p.pts)}</b>Pkt.</span></li>`;
  let groups;
  if (q.trim()) {
    const hits = searchHits(q);
    searchState.items = hits;
    if (!hits.length) return '<li class="ps-empty">Kein Spieler gefunden. Gesucht wird nach Vor- und Nachname, ohne Akzente.</li>';
    groups = [['Spieler', hits]];
  } else {
    const all = players.players || [];
    const rec = recentIds().map((id) => all.find((p) => p.id === id)).filter(Boolean);
    const top = [...qualified()].sort((a, b) => b.pir - a.pir).filter((p) => !rec.includes(p)).slice(0, 3);
    groups = [['Zuletzt gesucht', rec], ['Beste nach PIR', top]].filter((g) => g[1].length);
    searchState.items = groups.flatMap((g) => g[1]);
  }
  let i = 0;
  return groups.map(([h, l]) => `<li class="ps-hd" role="presentation">${h}</li>${l.map((p) => row(p, i++)).join('')}`).join('');
}
function drawSearch() {
  const ul = $('#psList');
  if (!ul) return;
  ul.innerHTML = searchListHtml();
  const inp = $('#psInput');
  inp.setAttribute('aria-activedescendant', searchState.sel >= 0 ? `ps-o${searchState.sel}` : '');
  $('#psClear').hidden = !searchState.q;
  ul.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
}
function openSearch() {
  const dlg = $('#searchDlg');
  Object.assign(searchState, { q: '', sel: -1 });
  dlg.innerHTML = `<div class="box-in"><div class="ps-row"><label class="ps-field">${icon('search')}<span class="sr-only">Spieler suchen</span>
    <input id="psInput" type="search" placeholder="Spieler suchen …" autocomplete="off" autocapitalize="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="psList" aria-autocomplete="list" enterkeyhint="go">
    <button type="button" class="ps-clear" id="psClear" data-act="search-clear" aria-label="Eingabe löschen" hidden>×</button></label>
    <button type="button" class="ps-cancel" data-act="search-close">Abbrechen</button></div>
    <ul class="ps-list" id="psList" role="listbox" aria-label="Vorschläge"></ul>
    <p class="box-note small ps-hint">Auch ein Teamname geht: «Real» zeigt Spieler von Real Madrid. Am Computer öffnet die Taste «/» die Suche.</p></div>`;
  dlg.showModal();
  drawSearch();
  $('#psInput').focus();
  if (!players) loadPlayers().then(() => { if (dlg.open) drawSearch(); });
}
function pickSearch(i) {
  const p = searchState.items?.[i];
  if (!p) return;
  store.set('el-search-recent', JSON.stringify([p.id, ...recentIds().filter((x) => x !== p.id)].slice(0, 4)));
  $('#searchDlg').close();
  openPlayer(p.id, p.team);
}
$('#searchDlg').addEventListener('input', (e) => { if (e.target.id === 'psInput') { searchState.q = e.target.value; searchState.sel = -1; drawSearch(); } });
$('#searchDlg').addEventListener('keydown', (e) => {
  if (e.target.id !== 'psInput') return;
  const n = searchState.items?.length || 0;
  if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && n) { e.preventDefault(); searchState.sel = (searchState.sel + (e.key === 'ArrowDown' ? 1 : -1) + n) % n; drawSearch(); }
  else if (e.key === 'Enter') { e.preventDefault(); pickSearch(Math.max(0, searchState.sel)); }
});
$('#searchDlg').addEventListener('click', (e) => {
  if (e.target === e.currentTarget) { e.currentTarget.close(); return; }
  const li = e.target.closest('#psList [role="option"]');
  if (li) pickSearch(Number(li.dataset.i));
});
document.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey || document.querySelector('dialog[open]') || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable) return;
  if (document.body.classList.contains('needs-profile')) return;
  e.preventDefault(); openSearch();
});

// ---------- Hell / Dunkel ----------
// Ohne eigene Wahl folgt die Seite dem iPhone; theme-boot.js setzt eine gespeicherte Wahl schon vor dem ersten Zeichnen
const currentTheme = () => document.documentElement.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
function themeUi() {
  const dark = currentTheme() === 'dark';
  const btn = $('#themeBtn');
  btn.innerHTML = icon(dark ? 'sun' : 'moon');
  btn.setAttribute('aria-label', dark ? 'Hellen Modus einschalten' : 'Dunklen Modus einschalten');
  const bg = getComputedStyle(document.documentElement).getPropertyValue(trikot() ? '--mc' : '--bg').trim();
  document.querySelectorAll('meta[name="theme-color"]').forEach((mt) => { mt.content = bg; });
}
function toggleTheme() {
  const next = currentTheme() === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = next;
  store.set('el-theme', next);
  themeUi();
}
matchMedia('(prefers-color-scheme: light)').addEventListener?.('change', themeUi);
themeUi();
// Klick neben das Fenster schliesst es
$('#box').addEventListener('click', (e) => { if (e.target === e.currentTarget) e.currentTarget.close(); });
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !document.body.classList.contains('needs-profile')) refresh();
  else clearTimeout(dataTimer);
});

// Ganz oben nach unten ziehen lädt die Seite neu (wie in iPhone-Apps) – vor allem für die Web-App vom
// Home-Bildschirm, die keinen Neu-laden-Knopf hat. Bringt neueste Spielstände, News und Version der Seite.
function setupPullToRefresh() {
  const THRESHOLD = 70, MAX = 110;
  const ind = el('div', 'ptr', icon('refresh'));
  ind.setAttribute('aria-hidden', 'true');
  document.body.append(ind);
  let startY = null, startX = 0, dy = 0, busy = false;
  const show = (d) => {
    const pos = Math.min(d, MAX);
    ind.style.transform = `translate(-50%, ${pos - 50}px) rotate(${pos * 3}deg)`;
    ind.style.opacity = String(Math.min(pos / THRESHOLD, 1));
    ind.classList.toggle('is-ready', d >= THRESHOLD);
  };
  const reset = () => { ind.style.transform = ''; ind.style.opacity = ''; ind.classList.remove('is-ready'); };
  window.addEventListener('touchstart', (e) => {
    if (busy || e.touches.length !== 1 || window.scrollY > 0 || favEdit || $('#box').open || $('#teamDlg').open || $('#playerDlg').open || $('#factsDlg').open || $('#statsDlg').open || $('#infoDlg').open || $('#searchDlg').open || $('#podDlg').open) return;
    startY = e.touches[0].clientY; startX = e.touches[0].clientX; dy = 0;
  }, { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (startY == null) return;
    const y = e.touches[0].clientY - startY, x = e.touches[0].clientX - startX;
    // Seitwärts wischen (Spiele von heute) oder nach oben scrollen: kein Aktualisieren
    if (y <= 0 || Math.abs(x) > y || window.scrollY > 0) { startY = null; reset(); return; }
    dy = y * 0.6; // etwas Widerstand, wie bei iOS
    show(dy);
  }, { passive: true });
  window.addEventListener('touchend', () => {
    if (startY == null) return;
    startY = null;
    if (dy < THRESHOLD) return reset();
    busy = true;
    ind.classList.add('is-loading');
    ind.style.transform = 'translate(-50%, 20px)';
    ind.style.opacity = '1';
    location.reload();
  });
  window.addEventListener('touchcancel', () => { startY = null; reset(); });
}

function boot() {
  setTab(tab, false);
  setupPullToRefresh();
  refresh({ withNews: true }).then(openFromLink).then(() => loadPlayers()).then(render);
  // Willkommens-Hinweis (ersetzt den früheren Wisch-Toast)
  maybeWelcome();
}

// Aus «Mein Sport»: direkt in einen Spielbericht, eine Teamseite oder die Teamwahl
function openFromLink() {
  const game = Number(params.get('game')), team = params.get('team');
  if (game && data?.games?.some((g) => g.code === game)) openBox(game);
  else if (team && data?.teams?.[team]) openTeam(team);
  else if (params.get('fav') === '1') { favEdit = true; renderFavSheet(); }
  if (game || team || params.has('fav')) history.replaceState(null, '', location.pathname);
}

// Teamdaten (für die Logos in der Favoriten-Auswahl) schon vor der Anmeldung laden, unabhängig vom Profilstatus.
// Nur die Teamwahl neu zeichnen, falls sie gerade offen ist – das Anmelde-/Anlege-Formular soll dabei nicht stören.
loadData().then(() => { if (onboarding) renderOnboarding(); window.dispatchEvent(new Event('app-ready')); });

// Ohne Profil geht es nicht weiter: zuerst ein vorhandenes Profil auf diesem Gerät prüfen, sonst das Pflicht-Fenster zeigen
(async () => {
  const state = await ensureProfile();
  if (state === 'in') { enterApp(); return; }
  document.body.classList.add('needs-profile');
  if (state === 'onboarding') { onboarding = true; renderOnboarding(); } else renderProfileGate();
})();

// ---------- Hinweis „App auf Homebildschirm speichern“ ----------
// Nur im Browser (nicht in der Web-App vom Home-Bildschirm) und nur auf Handy/Tablet. „Später“ oder × blendet ihn für
// zwei Wochen aus. Android-Browser bieten das Installieren selbst an (beforeinstallprompt) – dann direkt ein Knopf.
const INSTALL_KEY = 'el-install-later';
const INSTALL_PAUSE_MS = 14 * 864e5;
let installEvent = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
window.addEventListener('appinstalled', () => $('#install')?.remove());
function standalone() {
  return matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
}
function setupInstallHint() {
  const force = params.get('install') === '1'; // zum Ausprobieren: ?install=1 zeigt den Hinweis immer
  if (standalone() && !force) return;
  if (!force && !matchMedia('(pointer: coarse)').matches) return; // nur Handy/Tablet
  if (!force && Date.now() - Number(store.get(INSTALL_KEY, 0)) < INSTALL_PAUSE_MS) return;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const shareIcon = '<svg class="ins-ico" viewBox="0 0 24 24" aria-label="Teilen"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-8a1 1 0 0 0-1-1h-1"/></svg>';
  setTimeout(() => {
    if ((standalone() && !force) || $('#box').open || $('#teamDlg').open || $('#playerDlg').open || $('#factsDlg').open || $('#statsDlg').open || $('#infoDlg').open || $('#searchDlg').open || $('#podDlg').open) return;
    const howto = ios
      ? `Tippe in Safari auf ${shareIcon} <b>Teilen</b> (bei neueren iPhones im Menü <b>«…»</b>) und dann auf <b>«Zum Home-Bildschirm»</b>. Danach öffnet sich die Seite wie eine App – ohne Adresszeile.`
      : installEvent ? 'Mit einem Tipp auf «Installieren» liegt die Seite wie eine App auf deinem Startbildschirm.'
      : 'Öffne im Browser das Menü <b>⋮</b> und wähle <b>«App installieren»</b> bzw. <b>«Zum Startbildschirm hinzufügen»</b>.';
    const box = el('section', 'install', `<img src="../../icon-180.png" alt="" width="44" height="44">
      <div class="ins-text"><h2>App auf Homebildschirm speichern</h2><p>${howto}</p>
        <div class="ins-acts">${!ios && installEvent ? '<button type="button" class="ins-go" data-ins="go">Installieren</button>' : ''}<button type="button" class="ins-later" data-ins="later">Später</button></div></div>
      <button type="button" class="ins-close" data-ins="later" aria-label="Hinweis schliessen">×</button>`);
    box.id = 'install'; box.setAttribute('role', 'region'); box.setAttribute('aria-label', 'Hinweis: App auf Homebildschirm speichern');
    box.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-ins]'); if (!b) return;
      if (b.dataset.ins === 'go' && installEvent) { installEvent.prompt(); await installEvent.userChoice.catch(() => null); installEvent = null; }
      else store.set(INSTALL_KEY, String(Date.now()));
      box.classList.add('is-gone');
      setTimeout(() => box.remove(), 250);
    });
    document.body.append(box);
  }, 2500);
}
setupInstallHint();

// Offline-Modus: sw.js hält den letzten Stand bereit (nur über https bzw. localhost)
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('../../sw.js', { scope: '../../' }).catch(() => {});
}
