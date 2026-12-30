// Anmeldung für alle Bereiche (Mein Sport, EuroLeague, Fussball). Name + PIN braucht es nur einmal pro Gerät: Der Server gibt dafür
// ein Token zurück (el-token), danach wird die PIN hier nicht mehr gespeichert. Geräte aus der Zeit davor haben noch die PIN
// (el-profile-pin); sie wird beim nächsten Öffnen von selbst gegen ein Token getauscht und gelöscht.
// Gibt der Server kein Token zurück (Funktion noch nicht aktualisiert), bleibt es bei Name + PIN.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

const FN = `${SUPABASE_URL}/functions/v1/`;
const get = (k) => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const put = (k, v) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* privates Fenster */ } };
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function post(fn, body, opt = {}) {
  try {
    const res = await fetch(FN + fn, { method: 'POST', headers: { apikey: SUPABASE_ANON_KEY, 'content-type': 'application/json' }, body: JSON.stringify(body),
      ...(opt.keepalive ? { keepalive: true } : { signal: AbortSignal.timeout(opt.ms || 12000) }) });
    return (await res.json().catch(() => null)) || { ok: false, error: 'antwort' };
  } catch { return { ok: false, error: 'netzwerk' }; }
}
// Womit sich dieses Gerät ausweist: Token, sonst Name + PIN; null = nicht angemeldet
const auth = () => (get('el-token') ? { token: get('el-token') } : get('el-profile-name') && get('el-profile-pin') ? { gate: get('el-gate-key'), name: get('el-profile-name'), pin: get('el-profile-pin') } : null);
export const signedIn = () => Boolean(get('el-profile-name') && auth());
export function forget() { for (const k of ['el-token', 'el-profile-pin', 'el-profile-name']) put(k, ''); }

const DEVICE = (() => {
  const u = navigator.userAgent, touchMac = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
  const os = /iPhone/.test(u) ? 'iPhone' : /iPad/.test(u) || touchMac ? 'iPad' : /Android/.test(u) ? 'Android' : /Mac/.test(u) ? 'Mac' : /Windows/.test(u) ? 'Windows' : 'Gerät';
  const app = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  return `${os}, ${app ? 'App' : /Edg\//.test(u) ? 'Edge' : /Firefox|FxiOS/.test(u) ? 'Firefox' : /Chrome|CriOS/.test(u) ? 'Chrome' : /Safari/.test(u) ? 'Safari' : 'Browser'}`;
})();
function keep(name, pin, res) {
  put('el-profile-name', name);
  if (res.token) { put('el-token', res.token); put('el-profile-pin', ''); } else put('el-profile-pin', pin);
}
// Mitteilungen dieses Geräts mit dem Token verbinden: wird das Gerät abgemeldet, enden sie auch
async function linkPush() {
  try {
    const sub = await (await navigator.serviceWorker?.getRegistration(new URL('./', import.meta.url).href))?.pushManager.getSubscription();
    if (sub && get('el-token')) await post('fussball', { kind: 'push-sub', endpoint: sub.endpoint, token: get('el-token') });
  } catch { /* ohne Mitteilungen */ }
}
export async function login(name, pin) {
  const res = await post('euroleague', { kind: 'profile-login', session: true, device: DEVICE, gate: get('el-gate-key'), name, pin });
  if (res.ok) { keep(name, pin, res); linkPush(); }
  return res;
}
export async function create(name, pin) {
  const res = await post('euroleague', { kind: 'profile-create', session: true, device: DEVICE, gate: get('el-gate-key'), name, pin, favorites: [] });
  if (res.ok) keep(name, pin, res);
  return res;
}
// Profil laden (Teams, gesehene Resultate); tauscht dabei eine noch gespeicherte PIN gegen das Token. Gleichzeitige Aufrufe teilen sich eine Anfrage
let loading = null;
export function load() {
  loading ||= (async () => {
    if (!get('el-token')) {
      if (!auth()) return { ok: false, error: 'abgemeldet' };
      const res = await login(get('el-profile-name'), get('el-profile-pin'));
      // Gespeicherte PIN gilt nicht mehr (inzwischen geändert oder zurückgesetzt): neu anmelden
      return checked(['pin', 'unbekannt'].includes(res.error) ? { ok: false, error: 'abgemeldet' } : res);
    }
    return checked(await post('euroleague', { kind: 'profile-get', token: get('el-token') }));
  })().finally(() => { loading = null; });
  return loading;
}
// Der Server kennt das Token nicht mehr (auf einem anderen Gerät abgemeldet, PIN geändert, 180 Tage unbenutzt)
function checked(res) { if (res.error === 'abgemeldet') forget(); return res; }
export async function call(kind, data = {}, opt) {
  if (loading && !opt?.keepalive) await loading;
  const a = auth();
  return a ? checked(await post('euroleague', { kind, ...a, ...data }, opt)) : { ok: false, error: 'abgemeldet' };
}
export const pushCall = (body) => post('fussball', { ...(auth() || {}), ...body }, { ms: 30000 });
export async function signOut() {
  const token = get('el-token');
  forget();
  if (token) await post('euroleague', { kind: 'profile-logout', token }, { keepalive: true });
}
export const loginError = (e) => ({ pin: 'Falsche PIN.', unbekannt: 'Unbekannter Name – «Neu anlegen» verwenden.', gesperrt: 'Zu viele Versuche – in 15 Minuten nochmals versuchen.',
  vergeben: 'Dieser Name ist schon vergeben – stattdessen anmelden?', kurz: 'Eine neue PIN braucht 6 bis 8 Ziffern.', einfach: 'Diese PIN ist zu leicht zu erraten.', netzwerk: 'Keine Verbindung. Bitte nochmals versuchen.' }[e] || 'Das hat gerade nicht geklappt.');

// ---------- Fenster «PIN und Geräte» ----------
const day = (iso) => { const d = Math.floor((new Date().setHours(0, 0, 0, 0) - new Date(iso).setHours(0, 0, 0, 0)) / 864e5); return d <= 0 ? 'heute' : d === 1 ? 'gestern' : d < 30 ? `vor ${d} Tagen` : new Date(iso).toLocaleDateString('de-CH'); };
let dlg = null, sent = false;
export async function openSecurity() {
  if (!dlg) {
    dlg = document.createElement('dialog'); dlg.className = 'pf-dlg'; dlg.setAttribute('aria-labelledby', 'pfT');
    document.body.append(dlg);
    dlg.addEventListener('click', onClick); dlg.addEventListener('submit', onSubmit);
  }
  dlg.innerHTML = `<h2 id="pfT" tabindex="-1" autofocus>PIN und Geräte</h2><p class="pf-p">Die PIN brauchst du nur, um ein Gerät anzumelden.</p>
    <h3>PIN ändern</h3>
    <form id="pfForm"><label for="pfOld">Jetzige PIN</label><input id="pfOld" type="password" inputmode="numeric" maxlength="8" autocomplete="current-password" required>
      <label for="pfNew">Neue PIN, 6 bis 8 Ziffern</label><input id="pfNew" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" required>
      <label for="pfRep">Neue PIN wiederholen</label><input id="pfRep" type="password" inputmode="numeric" maxlength="8" autocomplete="new-password" required>
      <p class="pf-msg" id="pfMsg" role="status">Deine anderen Geräte werden dabei abgemeldet.</p>
      <button type="submit" class="pf-go">PIN ändern</button></form>
    <h3>Deine Geräte</h3><div id="pfDev"><p class="pf-msg">Lade …</p></div>
    <button type="button" class="pf-x" data-pf="close">Schliessen</button>`;
  dlg.showModal();
  if (get('el-profile-pin')) await load(); // noch mit PIN gespeichert: zuerst tauschen
  await devices();
}
const msg = (t, cls = '') => { const m = dlg.querySelector('#pfMsg'); m.textContent = t; m.className = `pf-msg ${cls}`; };
function out() { location.href = new URL('basketball/euroleague/', new URL('./', import.meta.url)).href; } // dort steht das Anmeldefenster
async function devices() {
  const res = await call('profile-devices'), box = dlg.querySelector('#pfDev');
  if (res.error === 'abgemeldet') return out();
  box.innerHTML = !res.ok ? '<p class="pf-msg">Die Geräte sind gerade nicht erreichbar.</p>'
    : `<ul>${res.devices.map((d) => `<li><span><b>${esc(d.device || 'Gerät')}</b><small>${d.me ? 'Dieses Gerät' : `Zuletzt ${esc(day(d.used))}`}</small></span>${d.me ? '' : `<button type="button" data-pf="del" data-id="${esc(d.id)}">Abmelden</button>`}</li>`).join('')}</ul>`;
}
async function onClick(e) {
  const b = e.target.closest('[data-pf]');
  if (e.target === dlg || b?.dataset.pf === 'close') { dlg.close(); return; }
  if (b?.dataset.pf !== 'del') return;
  // Zweimal tippen statt Rückfrage-Fenster
  if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = 'Wirklich abmelden?'; return; }
  b.disabled = true;
  await call('profile-device-del', { id: b.dataset.id });
  await devices();
}
async function onSubmit(e) {
  e.preventDefault();
  if (sent) return;
  const v = (id) => dlg.querySelector(id).value.trim(), newPin = v('#pfNew');
  if (!/^\d{6,8}$/.test(newPin)) return msg('Die neue PIN braucht 6 bis 8 Ziffern.', 'err');
  if (newPin !== v('#pfRep')) return msg('Die beiden neuen PINs sind verschieden.', 'err');
  sent = true; msg('Ändere …');
  const res = await call('profile-pin', { pin: v('#pfOld'), newPin });
  sent = false;
  if (res.error === 'abgemeldet') return out();
  if (!res.ok) return msg(res.error === 'pin' ? 'Die jetzige PIN stimmt nicht.' : loginError(res.error), 'err');
  e.target.reset();
  msg('PIN geändert. Deine anderen Geräte sind abgemeldet.', 'ok');
  await linkPush();
  await devices();
}
