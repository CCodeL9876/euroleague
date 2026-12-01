// Opener beim Öffnen der App (Variante A+): «MEIN SPORT» als Fallblatt, darunter ein drehender Ball (Basketball ↔ Fussball).
// Nur beim ersten Seitenaufruf einer Sitzung (Kaltstart der Home-App bzw. neuer Tab), nicht beim Wechsel zwischen den Bereichen.
// Verschwindet, sobald die Seite ihre Daten hat (Ereignis «app-ready»), frühestens nach 3 s, spätestens nach 5 s; Antippen überspringt.
// Kein Opener ohne Freischaltung/Profil (dann kommt die Anmeldung), bei «Bewegung reduzieren» und vor einer Weiterleitung.
(function () {
  try {
    if (window.__elRedirect || sessionStorage.getItem('el-opener')) return;
    sessionStorage.setItem('el-opener', '1');
    if (localStorage.getItem('el-gate-ok') !== '1' || !localStorage.getItem('el-profile-name')) return;
    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  } catch (e) { return; }
  var MIN = 3000, MAX = 5000, start = 0, ready = false, gone = false;
  var BB = '<svg viewBox="0 0 100 100" class="op-bb" aria-hidden="true"><circle cx="50" cy="50" r="46" fill="#F47B20"/><g fill="none" stroke="#3A1606" stroke-width="3.2"><path d="M4 50h92M50 4v92"/><path d="M18 17c14 12 14 54 0 66M82 17c-14 12-14 54 0 66"/></g></svg>';
  // Fussball: klassischer Ball (Fünfecke, Nähte), selbst gezeichnet
  var FB = '<svg viewBox="0 0 100 100" class="op-fb" aria-hidden="true"><defs><clipPath id="opfbc"><circle cx="50" cy="50" r="46"/></clipPath></defs><circle cx="50" cy="50" r="46" fill="#F4F5FB"/><g clip-path="url(#opfbc)"><g fill="#1B1C33"><polygon points="50.0,35.0 64.3,45.4 58.8,62.1 41.2,62.1 35.7,45.4"/><polygon points="50.0,23.0 36.7,13.3 41.8,-2.3 58.2,-2.3 63.3,13.3"/><polygon points="75.7,41.7 80.8,26.0 97.2,26.0 102.3,41.7 89.0,51.3"/><polygon points="65.9,71.8 82.3,71.8 87.4,87.5 74.1,97.2 60.8,87.5"/><polygon points="34.1,71.8 39.2,87.5 25.9,97.2 12.6,87.5 17.7,71.8"/><polygon points="24.3,41.7 11.0,51.3 -2.3,41.7 2.8,26.0 19.2,26.0"/></g><path d="M50.0 35.0L50.0 23.0 M64.3 45.4L75.7 41.7 M58.8 62.1L65.9 71.8 M41.2 62.1L34.1 71.8 M35.7 45.4L24.3 41.7 M36.7 13.3L76.5 13.5 M63.3 13.3L23.5 13.5 M80.8 26.0L92.9 63.9 M89.0 51.3L76.5 13.5 M82.3 71.8L50.0 95.1 M60.8 87.5L92.9 63.9 M39.2 87.5L7.1 63.9 M17.7 71.8L50.0 95.1 M11.0 51.3L23.5 13.5 M19.2 26.0L7.1 63.9" stroke="#1B1C33" stroke-width="2.2" fill="none" stroke-linecap="round"/></g><circle cx="50" cy="50" r="45" fill="none" stroke="#1B1C33" stroke-opacity=".25" stroke-width="2"/></svg>';
  var words = ['MEIN', 'SPORT'], RAND = 'ABCDEFGHIJKLMNOPRSTUVWXYZ0123456789';
  var row = function (w) { var s = ''; for (var i = 0; i < w.length; i++) s += '<span class="op-fl"></span>'; return '<span class="op-w">' + s + '</span>'; };
  var el = document.createElement('div');
  el.className = 'app-opener';
  el.setAttribute('aria-hidden', 'true');
  el.innerHTML = '<div class="op-in"><div class="op-flaps">' + row(words[0]) + row(words[1]) + '<small>BASKETBALL · FUSSBALL</small></div>'
    + '<div class="op-ball"><div class="op-spin">' + BB + FB + '</div></div></div>';
  (document.body || document.documentElement).appendChild(el);
  var cells = el.querySelectorAll('.op-fl'), target = (words[0] + words[1]).split('');
  // Uhr und Animation erst ab dem ersten wirklich gezeichneten Bild: Beim Kaltstart der Home-App liegt anfangs noch der
  // Startbildschirm von iOS darüber – sonst liefe ein Teil der 3 Sekunden unsichtbar ab
  function begin() {
  if (start) return;
  start = Date.now();
  Array.prototype.forEach.call(cells, function (c, i) {
    var steps = 5 + i;
    for (var s = 0; s <= steps; s++) (function (s) {
      setTimeout(function () {
        c.textContent = s === steps ? target[i] : RAND.charAt(Math.floor(Math.random() * RAND.length));
        c.classList.remove('tick'); void c.offsetWidth; c.classList.add('tick');
        if (s === steps) c.classList.add('done');
      }, s * 70 + i * 30);
    })(s);
  });
  setTimeout(function () { el.querySelector('.op-flaps').classList.add('fin'); }, 900);
  setTimeout(hide, MAX);
  maybe();
  }
  function hide() {
    if (gone) return; gone = true;
    el.classList.add('out');
    setTimeout(function () { el.remove(); }, 600);
  }
  function maybe() {
    if (!start || !ready) return;
    var left = MIN - (Date.now() - start);
    if (left <= 0) hide(); else setTimeout(maybe, left + 10);
  }
  window.addEventListener('app-ready', function () { ready = true; maybe(); });
  // Erst sichtbar, dann los (zwei Bilder abwarten); im Hintergrund geöffnet: beim Sichtbarwerden
  function go() { requestAnimationFrame(function () { requestAnimationFrame(begin); }); }
  if (document.visibilityState === 'hidden') document.addEventListener('visibilitychange', function v() { if (document.visibilityState !== 'hidden') { document.removeEventListener('visibilitychange', v); go(); } });
  else go();
  // Sicherheitsnetz, falls nie ein Bild gezeichnet wird
  setTimeout(begin, 2500);
  el.addEventListener('click', hide);
})();
