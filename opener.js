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
  var FB = '<svg viewBox="0 0 100 100" class="op-fb" aria-hidden="true"><circle cx="50" cy="50" r="46" fill="#F4F5FB"/><g fill="#1B1C33"><polygon points="50,32 66,44 60,63 40,63 34,44"/><path d="M50 4 62 12 50 20 38 12zM92 40l-4 15-10-6 2-13zM8 40l10-4 2 13-10 6zM24 86l4-14 12 3-2 11zM76 86l-14 0-2-11 12-3z"/></g><g stroke="#1B1C33" stroke-width="2.4"><path d="M50 20v12M66 44l14-6M60 63l8 10M40 63l-8 10M34 44l-14-6"/></g></svg>';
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
