// Alte Adresse: Dieser Service Worker zeigt nur noch Mitteilungen von Abos, die noch hier hängen, und öffnet sie unter /sport/.
// Sobald jemand die neue App im selben Browser öffnet, zieht profil.js (movePush) das Abo um und meldet ihn ab. Kein Zwischenspeicher mehr.
const NEW = new URL('/sport/', self.location.origin).href;
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const name of await caches.keys()) if (/^euroleague-v\d+$/.test(name)) await caches.delete(name);
  await self.clients.claim();
})()));
// Tor-Mitteilungen: Die Funktion „fussball“ stösst das Gerät ohne Inhalt an; hier die Meldungen abholen und zeigen
const FB_FN = 'https://vbipkljatgandplwould.supabase.co/functions/v1/fussball';
const FB_ANON = 'sb_publishable_dg4tPjjsYOGRHxuf0Is43Q_LZRRzfs4';
self.addEventListener('push', (e) => {
  e.waitUntil((async () => {
    // Meldungen abholen; klappt es nicht gleich (Handy eben erst aufgewacht, Netz langsam), bis zu dreimal kurz warten und neu versuchen,
    // damit der richtige Text («⚽ Vamooooos! - Tor für …») kommt statt der allgemeinen Meldung
    let list = [];
    const sub = await self.registration.pushManager.getSubscription().catch(() => null);
    for (let i = 0; i < 4 && !list.length; i++) {
      if (i) await new Promise((r) => setTimeout(r, 1500 * i));
      try {
        const res = await fetch(`${FB_FN}?fbpushmsg=${encodeURIComponent(sub?.endpoint || '')}`, { headers: { apikey: FB_ANON }, cache: 'no-store', signal: AbortSignal.timeout(8000) });
        const msgs = await res.json();
        list = (Array.isArray(msgs) ? msgs : []).filter((m) => Date.now() - m.at < 30 * 60 * 1000);
      } catch { /* ohne Netz: nochmals versuchen, sonst allgemeine Meldung */ }
    }
    // Nur die neueste Meldung pro Spiel (bei mehreren Toren kurz hintereinander) – Testmeldungen nur die letzte
    const byGame = new Map(list.map((m) => [`${m.kind || 'goal'}:${m.id || 'test'}`, m]));
    const fresh = [...byGame.values()].slice(-3);
    if (!fresh.length) return self.registration.showNotification('⚽ Vamooooos!', { body: 'Neues von deinen Teams – tippen für den Spielstand.', tag: 'fb-goal', icon: NEW + 'fussball/icon-180.png', data: { url: 'fussball/' } });
    // Gleiche Meldung (tag = Spiel + Stand) ersetzt sich selbst, darum keine Doppelten
    await Promise.all(fresh.map((m) => self.registration.showNotification(m.title, { body: m.body, tag: m.tag, icon: NEW + (m.kind === 'el' ? 'icon-180.png' : 'fussball/icon-180.png'), data: { url: /^(fussball\/\?m=[\w%-]+(&tab=lineup)?|basketball\/euroleague\/\?game=\d{1,3})$/.test(m.url || '') ? m.url : m.id ? `fussball/?m=${encodeURIComponent(m.id)}` : 'fussball/' } })));
  })());
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || 'fussball/', NEW).href;
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Fenster des passenden Bereichs weiterverwenden (EuroLeague-Mitteilung → EuroLeague-Seite)
    const dir = url.includes('/basketball/') ? '/basketball/euroleague/' : '/fussball/';
    const w = wins.find((c) => c.url.includes(dir));
    if (w) { await w.navigate(url).catch(() => {}); return w.focus(); }
    return self.clients.openWindow(url);
  })());
});
