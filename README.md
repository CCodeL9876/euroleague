# Sport-News Euroleague

Euroleague-Tagesüberblick als eigene Website: News, Resultate, Tabelle, nächste Spiele und Live-Spielstände.
Läuft auf GitHub Pages, ohne Build-Schritt (reines HTML/CSS/JavaScript).


## Aufbau

Drei gleichgestellte Bereiche: `/` ist «Mein Sport» (`index.html`, `meinsport/`), dazu `basketball/euroleague/` und `fussball/`. Gemeinsam im Hauptordner liegen `gate.js`, `config.js`, `style.css`, `sw.js`, `news.json` und `injuries.json`. Die Anmeldung läuft über `basketball/euroleague/`. `basketball/` selbst hat keinen Inhalt und leitet dorthin weiter.

## Woher die Daten kommen

| Teil | Quelle | Aktualisierung |
|---|---|---|
| Resultate, Spielplan, Tabelle, Live-Stände | Supabase-Funktion `euroleague` (holt sie von den öffentlichen Schnittstellen der EuroLeague) | bei jedem Öffnen; während eines Spiels jede Minute |
| Spielbericht (Antippen eines Spiels: Viertel, Teamvergleich, Spielerstatistik) | Supabase-Funktion `euroleague` mit `?game=…` (Boxscore der EuroLeague) | beim Öffnen; während eines Spiels alle 30 Sekunden |
| Wurfkarte (im Spielbericht) | Supabase-Funktion `euroleague` mit `?game=…` (Würfe mit Koordinaten) | wie der Spielbericht |
| Bestenlisten, Kader, Top-Spieler der Vorschau | Supabase-Funktion `euroleague` mit `?players=1` (Saisonwerte pro Spiel aller Spieler) | höchstens alle 30 Minuten neu |
| Spielerseite (Antippen eines Spielernamens: Steckbrief, Stationen, Formkurve, Spiel für Spiel, Karriere) | Supabase-Funktion `euroleague` mit `?player=…&team=…` (Personen-, Kader-, Statistik- und Wurfdaten der EuroLeague; alle früheren Vereine aus der englischen Wikipedia, Liga/Land aus Wikidata) | beim Öffnen, höchstens alle 10 Minuten neu |
| Statistiken & Fakten (Kachel „Fakten“: NBA-Erfahrung, ewige Bestenlisten, Kader-Fakten) | Supabase-Funktion `euroleague` mit `?facts=1` (Kader und ewige Statistik der EuroLeague, Vereinsgeschichten aus Wikipedia/Wikidata) | höchstens alle 12 Stunden neu; der erste Abruf dauert bis ~30 s |
| Highlights-Videos (Leiste über den Resultaten, ▶ in der Spielzeile, Reiter „Videos“ im Spielbericht) | Supabase-Funktion `euroleague` mit `?videos=1` (Uploads des YouTube-Kanals «EUROLEAGUE BASKETBALL», über die Teamnamen im Titel den Spielen zugeordnet; Secret `YOUTUBE_KEY`) | höchstens alle 30 Minuten neu |
| Podcasts (Leiste «Neu zum Hören» über den News, eigener Player) | Supabase-Funktion `euroleague` mit `?podcasts=1` (Feed-Adresse über die Apple-Suche, dann der öffentliche RSS-Feed; Liste `PODCASTS` in der Funktion) | stündlich, die Seite fragt alle 30 Minuten |
| News (16 Meldungen) | `news.json` in diesem Repository | täglich um 07:15 durch eine Claude-Aufgabe |
| Lieblingsteams | ohne Profil: nur lokal auf dem Gerät (`localStorage`); mit Profil (Name+PIN): Tabelle `el_profiles`, über die Funktion `euroleague` | bei jeder Änderung |

Die Tabelle, die Form der Teams und die Kurve werden auf der Seite aus allen Resultaten der Saison berechnet.
Ebenso Heim-/Auswärtsbilanz, Serie und die Vorschau vor einem Spiel (Form, Tabellenplatz, Duelle dieser Saison).

**Offline:** `sw.js` hält Seite und letzten Datenstand bereit; ohne Netz steht „Offline – angezeigt wird der Stand von …“.
**Hell/Dunkel:** folgt dem iPhone; der Knopf oben rechts legt es fest (nur auf diesem Gerät, `theme-boot.js`).
**Ansicht Trikot/Klassisch:** Schalter im Profil-Menü der EuroLeague und unter «Ich» auf Mein Sport (nur auf diesem Gerät, `el-look`). `trikot.css` liegt als Schicht über `style.css` und gilt nur mit `data-look="trikot"`; bisher nur auf der EuroLeague-Seite. Vereinsfarben: `KIT` in `basketball/euroleague/app.js`, Kopf in der Farbe des Hauptteams (`el-main`).

## Einrichtung

### 1. GitHub Pages

Repository-Einstellungen → **Pages** → Source **Deploy from a branch**, Branch `main`, Ordner `/ (root)` → Save.
Die Seite ist danach unter `https://ccodel9876.github.io/euroleague/` erreichbar.

### 2. Supabase-Funktion `euroleague`

Im selben Supabase-Projekt wie die Haushalt-App:

1. Supabase-Dashboard → **Edge Functions** → **Deploy a new function** → **Via Editor**.
2. Als Namen genau `euroleague` eintragen, den Inhalt von
   [supabase/functions/euroleague/index.ts](supabase/functions/euroleague/index.ts) hineinkopieren → **Deploy function**.
3. Bei der Funktion die **JWT-Prüfung ausschalten** (Verify JWT aus).

Die Funktion braucht keine Anmeldung: Sie liefert nur öffentliche EuroLeague-Daten und antwortet nur der eigenen
Seite (`ALLOWED_ORIGINS` oben in der Datei). Sie speichert nichts und hält Spielplan (2 Minuten) und Spielstände
(20 Sekunden) kurz im Arbeitsspeicher, damit viele Aufrufe die EuroLeague nicht mehrfach abfragen.

### 3. Zugriffsschutz (`gate.js`)

Die Seite ist für einen eingeladenen Kreis gedacht, kein öffentliches Angebot: Ohne einen geheimen Link-Parameter
bleibt sie leer; mit dem Parameter erscheint ein Eingabefeld für einen gemeinsamen Code. Beide Werte liegen als
**Secrets derselben Supabase-Funktion** (nicht im Repository, nicht im Quelltext):

1. Supabase-Dashboard → Edge Functions → `euroleague` → **Secrets** → zwei Werte setzen:
   - `GATE_KEY` – der geheime Teil der Link-URL
   - `GATE_CODE` – der Code, den alle berechtigten Personen eingeben
2. Der Zugangslink lautet dann `https://ccodel9876.github.io/euroleague/?key=<GATE_KEY>` – den Link **und** den
   Code getrennt weitergeben (z. B. Link per Nachricht, Code mündlich).
3. Nach richtigem Code merkt sich das Gerät den Zugang (`localStorage`), der `?key=…`-Teil wird aus der
   Adressleiste entfernt.

Das ist bewusst **keine echte Benutzerverwaltung** – nur eine Hürde gegen zufällige Besucher:innen.

### 4. Profile (Name + PIN) für geräteübergreifende Lieblingsteams

Nach dem Zugriffsschutz (Abschnitt 3) verlangt die Seite zusätzlich ein eigenes, leichtes Profil (Name + 4- bis
8-stellige PIN, keine E-Mail) – ohne Profil bleibt das Dashboard verborgen. Damit sehen alle ihre Lieblingsteams
auf mehreren Geräten gleich. Die PIN wird nur gehasht gespeichert, die Prüfung läuft in der Funktion `euroleague`
– die Tabelle selbst ist für alle anderen gesperrt. Einmalig einrichten:

1. **Tabelle anlegen** – Supabase-Dashboard → **SQL Editor** → Neue Abfrage → diesen SQL-Code ausführen:
   ```sql
   create table if not exists el_profiles (
     key text primary key,          -- Name klein geschrieben, zum Nachschlagen
     name text not null,            -- Name wie eingegeben, zur Anzeige
     pin_hash text not null,
     favorites text[] not null default '{}',
     updated_at timestamptz not null default now()
   );
   alter table el_profiles enable row level security;
   ```
   Die Tabelle bleibt ohne eigene RLS-Regeln für `anon`/`authenticated` komplett gesperrt; nur die Funktion kommt
   mit dem Service-Role-Key daran vorbei.
   Danach `supabase/el_sessions.sql` ausführen (Anmelde-Token pro Gerät). PIN vergessen: im SQL Editor
   `select public.el_pin_reset('Name', '482915');` setzt eine neue PIN und meldet alle Geräte ab, die Teams bleiben.
2. **Service-Role-Key als Secret setzen** – Supabase-Dashboard → **Project Settings** → **API** → **service_role**
   Key kopieren (⚠️ nicht mit dem `anon`-Key verwechseln – dieser Key umgeht alle Zugriffsregeln). Dann unter
   **Edge Functions** → **Secrets** einen neuen Eintrag `SUPABASE_SERVICE_ROLE_KEY` mit diesem Wert anlegen.
3. Die Funktion `euroleague` wie gewohnt mit dem aktuellen Code neu deployen (sie enthält jetzt auch die
   Profil-Routen).

**Wichtig:** Ohne diese Einrichtung (Tabelle fehlt) kann niemand ein Profil anlegen – und damit auch niemand die
Seite öffnen, da das Profil jetzt Pflicht ist. Schritt 1 ist also nicht optional.

### 5. News-Aufgabe

Eine geplante Claude-Aufgabe sucht täglich neue Meldungen (Sportando, Eurohoops, BasketNews, RealGM), fasst sie auf
Deutsch zusammen und schreibt sie in `news.json`:

```json
{ "issue": 31, "updated": "30. Oktober 2026 · 07:17 Uhr (CH)",
  "items": [{ "tag": "Resultat · Zalgiris", "title": "…", "text": "…", "time": "28.10.2026 · 22:49",
              "source": "Sportando", "url": "https://…", "firstShown": "29.10.2026" }] }
```

`firstShown` (TT.MM.JJJJ) bestimmt, welche Meldungen unter „Neu heute“ und welche unter „Frühere Meldungen“ stehen.

## Lokal testen

Im Ordner einen einfachen Webserver starten (z. B. `python3 -m http.server`) und `http://localhost:8000/` öffnen –
die Funktion antwortet auch `localhost`. Ohne eingerichtete Funktion: `?data=datei.json` lädt eine Datei mit
Testdaten im selben Format statt der Funktion.

## Kosten

Keine: GitHub Pages ist für öffentliche Repositories gratis; die Aufrufe der Supabase-Funktion liegen weit im
kostenlosen Rahmen (während eines Spiels ein Aufruf pro Minute und offenem Gerät).

## 6. Fussball-Bereich (`/fussball/`)

Ein Tipp aufs EuroLeague-Logo oben links öffnet die Fussball-Spielübersicht (Resultate und anstehende Spiele pro Tag,
nach Liga gruppiert, eigene Teams oben); das Fussball-Symbol führt zurück. Zugang und Profil wie im Basketball-Bereich.

| Liga | Quelle |
|---|---|
| Champions League, Bundesliga, La Liga, Serie A, Ligue 1, Nationalteam-Wettbewerbe | Big Balls; Sportradar ergänzt Live-Stände, Aufstellungen und Live-Statistik für UCL/PL |
| Premier League | Big Balls (Spielplan, Tabelle); live über Fantasy Premier League (gratis), Sportradar als Ersatz |
| Championship, Super League, Challenge League | Sportradar |
| 2. Bundesliga | OpenLigaDB |

Daten über die **eigene** Supabase-Funktion `fussball` (`supabase/functions/fussball/index.ts`), getrennt von `euroleague`.

Einrichtung (einmalig):
1. Supabase → Edge Functions → Secrets: `BIGBALLS_KEY`, `BIGBALLS_DAILY` (Tagesgrenze), `SPORTRADAR_KEY`, `SPORTRADAR_LEVEL`, `SPORTRADAR_DAILY`;
   für Mitteilungen `VAPID_PUBLIC`, `VAPID_PRIVATE` und `VAPID_SUBJECT` (`mailto:…` – ohne dieses Secret steht die Adresse der Seite als Absender).
2. Supabase → SQL Editor, damit der Zwischenspeicher Neustarts der Funktion übersteht (spart API-Abfragen):
   ```sql
   create table if not exists el_fb_cache (key text primary key, data jsonb, at timestamptz default now());
   alter table el_fb_cache enable row level security;   -- keine Policies: nur die Funktion (Service-Role) darf lesen/schreiben
   ```
3. Neue Funktion `fussball` anlegen (Edge Functions → Deploy a new function → Via Editor, Name `fussball`), Code aus
   `supabase/functions/fussball/index.ts` einfügen, **„Verify JWT“ ausschalten** (wie bei `euroleague`) und deployen.

Der vorhandene `pg_cron`-Zeitplan muss mindestens jede Minute `?fbpushtick=1` auf der Funktion `fussball` aufrufen.
Der Fussball-Teil des Ticks schläft wie der EuroLeague-Teil bis 100 Minuten vor dem nächsten Spiel eines Lieblingsteams und arbeitet dann jede Minute bis etwa 2½ Stunden nach Anpfiff; spätestens alle 3 Stunden wacht er kurz auf (`fbtick` in `el_fb_cache`, wacht sofort auf, wenn sich die Lieblingsteams ändern). Der Cache wird zuerst nur über den Zeitstempel geprüft, um Egress zu sparen (Gratis-Plan: 5 GB pro Monat).
Dieser Tick prüft nun auch fällige Vor-/Nach-Spiel-Aktualisierungen: Aufstellungen bis 90 Minuten vor Anpfiff,
Statistiken nach Spielende sowie Tabellen und Torschützenlisten nach dem letzten beendeten Spiel der Liga am lokalen Tag.
Teamstatistiken kommen nach Spielende von Big Balls (dauerhaft im Cache); während des Spiels liefert Sportradar sie für UCL, Premier League und Championship.

Versionsabgleich: Jede Funktion antwortet auf `?version=1` mit `{ fn, version }` (Konstante `FN_VERSION` im Code, bei jeder Änderung erhöhen). So lässt sich prüfen, ob die bei Supabase laufende Version dem Repository entspricht.

Tests der reinen Funktionen (ohne Netz): `/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m supabase/functions/tests.mjs`
Spielpläne werden täglich zwischengespeichert; Live-Spielstände behalten ihre eigenen kürzeren Intervalle.

Lieblingsteams (vorerst lokal, Stichwörter im Teamnamen): Liverpool, Chelsea, Basel, Mainz.

## 7. Highlights-Videos (YouTube)

Nach Spielende zeigt die Seite die Videos des offiziellen Kanals «EUROLEAGUE BASKETBALL»: Highlights, letzte 5 Minuten,
Spieler-Highlights, Stimmung vor dem Spiel. Der Player kommt von `youtube-nocookie.com` und lädt erst beim Antippen.
Die Funktion `euroleague` liest dafür die Uploads-Liste des Kanals über die YouTube Data API v3 (1 Einheit pro 50 Videos,
alle 30 Minuten; das Gratis-Kontingent liegt bei 10'000 Einheiten pro Tag) und speichert die Zuordnung in `el_fb_cache`
(siehe Abschnitt 6), damit auch ältere Spieltage ihre Videos behalten.

Einrichtung (einmalig):
1. console.cloud.google.com → Projekt anlegen → **APIs & Dienste** → **Bibliothek** → «YouTube Data API v3» aktivieren.
2. **Anmeldedaten** → **Anmeldedaten erstellen** → **API-Schlüssel**; den Schlüssel auf «YouTube Data API v3» beschränken.
3. Supabase → Edge Functions → Secrets: `YOUTUBE_KEY` = dieser Schlüssel.
4. Die Funktion `euroleague` mit dem aktuellen Code neu deployen.

Ohne Schlüssel bleibt alles wie bisher, nur ohne Videos.


## 8. Schweizer Basketball (`/basketball/sbl/`, `/basketball/2liga/`)

Umschalter oben auf allen Basketball-Seiten: EuroLeague · SB League · 2. Liga. Beide neuen Seiten nutzen `basketball/regio.js`
und `basketball/regio.css`; `<body data-league="sbl|h2l">` wählt den Wettbewerb.

- **SB League (Männer):** Spielplan von swiss.basketball (`app-basketball/schedule?widget=2`), Live-Stände, Viertel, Box-Score
  und letzte Körbe von FIBA LiveStats (Genius Sports, öffentliche `data.json`). Der Spielplan enthält nur Spiele ab heute; beendete
  Spiele speichert die Funktion in `el_fb_cache` (Schlüssel `sbl-results`), daraus entstehen Resultate und Tabelle.
- **2. Liga Herren (BVN):** offene BVN-API (`api.bvn.ch/v1/matches.php`, `ranking.php`), Spielplan, Resultate, Tabelle.
  Standard-Team BC Arlesheim 2 (Tipp auf ein Team in der Tabelle wählt ein anderes, gespeichert pro Gerät). Keine Live-Stände.

Supabase-Funktion **`basket`** (`supabase/functions/basket/index.ts`): im Dashboard neu anlegen, Name genau `basket`,
Code einfügen, «Verify JWT» aus. Keine Secrets nötig. Abfragen: `?sbl=1`, `?sblgame=<Spiel-Nr.>`, `?bvn=h2l`.

Mein Sport zeigt SB League und 2. Liga mit: Live-Tafeln, «Heute», «Als Nächstes», verpasste Resultate und Teamkarten.
Schweizer Teams wählt man im Teamwahl-Dialog (Suche, z. B. «Arlesheim») oder per Tipp in der Tabelle der Liga-Seite;
gespeichert unter `el-ch-fav` und im Profil (`ms_state.ch`, braucht die aktuelle Funktion `euroleague`). Standard: BC Arlesheim 2.
