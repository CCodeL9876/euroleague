// Alte Adresse /euroleague/… → gleiche Seite unter /sport/… (Pfad, ?key=, ?game= usw. bleiben erhalten).
// Als App vom Home-Bildschirm geöffnet: zuerst zeigen, wie man das neue Symbol anlegt, denn das alte zeigt dauerhaft hierher.
(function () {
  var to = location.pathname.replace(/^\/euroleague(?=\/|$)/, '/sport').replace(/^\/sport$/, '/sport/') + location.search + location.hash;
  if (to.indexOf('/sport/') !== 0) to = '/sport/';
  var app = navigator.standalone === true || matchMedia('(display-mode: standalone)').matches;
  if (!app) { location.replace(to); return; }
  addEventListener('DOMContentLoaded', function () {
    var ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    var key = ''; try { key = localStorage.getItem('el-gate-key') || ''; } catch (e) { /* privates Fenster */ }
    var link = location.origin + '/sport/' + (key ? '?key=' + encodeURIComponent(key) : '');
    document.getElementById('steps').innerHTML = (ios
      ? ['Unten auf «Link kopieren» tippen.', 'Safari öffnen, den Link einfügen und die Seite öffnen.', 'Teilen, dann «Zum Home-Bildschirm».', 'Neues Symbol öffnen, den Link nochmals einfügen, mit Code, Name und PIN anmelden und die Mitteilungen einschalten.', 'Das alte Symbol löschen, sonst kommen Mitteilungen doppelt.']
      : ['Unten auf «Link kopieren» tippen und den Link im Browser öffnen.', 'Im Menü des Browsers «App installieren» oder «Zum Startbildschirm hinzufügen» wählen.', 'Die alte App entfernen.']).map(function (s) { return '<li>' + s + '</li>'; }).join('');
    var b = document.getElementById('copy');
    b.onclick = function () {
      navigator.clipboard.writeText(link).then(function () { b.textContent = 'Link kopiert'; }, function () { prompt('Link kopieren:', link); });
    };
    document.getElementById('go').href = to;
    document.getElementById('app').hidden = false; document.getElementById('web').hidden = true;
  });
})();
