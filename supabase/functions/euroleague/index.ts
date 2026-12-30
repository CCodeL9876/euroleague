// Supabase Edge Function „euroleague“: alle Spiele der laufenden EuroLeague-Saison mit Resultaten und Live-Ständen –
// Datenquelle der Euroleague-Seite (index.html, app.js). Der Browser darf die EuroLeague nicht selbst abfragen,
// darum diese Funktion.
//
//   GET (ohne Anmeldung; antwortet nur Seiten von ALLOWED_ORIGINS)
//   → { updated, season,
//       teams: { CODE: { name, short, crest } },
//       games: [{ code, round, ph, utc, home, away, hs, as, status, period, clock }] }
//     ph: Phase ('RS' Hauptrunde, 'PI' Play-In, 'PO' Playoffs, 'FF' Final Four) – nur 'RS' zählt für die Tabelle
//     status: 'pre' (noch nicht begonnen), 'live' (läuft), 'final' (beendet); period: Viertel, clock: Restzeit
//
//   GET ?game=83  → Spielbericht eines Spiels (auch während es läuft):
//   → { code, live, quarters: [[…Heim], […Gast]], teams: [{ code, name, coach, totals, players: [{ no, name, start, on,
//       min, pts, fg2, fg3, ft, oreb, dreb, reb, ast, stl, tov, blk, pf, pir, pm }] }],
//       shots: [{ t: Team, p: Spieler, x, y, m: getroffen, v: 2|3 }],   (fg2/fg3/ft: [Treffer, Versuche];
//       x/y in cm vom Korb aus, y Richtung Mittellinie)
//       flow: { end, ev: [[Sekunde, Heim, Gast]], runs: [{ s: 1 Heim | -1 Gast, t0, t1, f: [Heim, Gast], to: [Heim, Gast],
//       ra, rb, who: [Werfer] }], dec: Index des entscheidenden Laufs oder -1 } }
//
//   GET ?teamstats=1 → Teamwerte und Liga-Quoten für Team-Analyse, Teamprofil und Wurfzonen:
//   → { updated, pending, teams: { CODE: { gp, ortg, drtg, net, pace, efg, p3, tov, oreb, ftr, bench, start, share } },
//       zones: { rim|short|m2l|m2c|m2r|c3l|c3r|w3l|w3r|t3: [Treffer, Versuche] } }
//     (bench/start: Punkte pro Spiel; pending: Spiele, die noch nicht ausgewertet sind. Einmal ausgewertete Spiele
//     bleiben in der Tabelle el_fb_cache, jeder Abruf arbeitet nur die neuen ab.)
//
//   GET ?players=1 → Saisonwerte aller Spieler (pro Spiel) für Bestenlisten, Kader und Vorschau:
//   → { updated, players: [{ id, name, team, img, gp, gs, min, pts, reb, oreb, ast, stl, blk, tov, pir, fg2p, fg3p, ftp, fg3m }] }
//
//   GET ?player=003112&team=IST → Spielerseite: Steckbrief, Saison Spiel für Spiel, Karriere (alle Wettbewerbe)
//   → { id, first, last, no, pos, team, img, country, height, weight, birth, lastTeam, since,
//       avg: { gp, gs, min, pts, reb, oreb, ast, stl, tov, blk, fd, pir, pm, fg2, fg3, ft, fga, fta, fg2p, fg3p, ftp },
//       games: [{ r, utc, home, away, hs, as, team, start, min, pts, reb, ast, stl, tov, pir, pm }],
//       career: [{ comp, season, year, team, teamName, logo, gp, min, pts, reb, ast, pir }],
//       history: [{ from, to, team, loan, league, country }],   (alle Vereine laut Wikipedia; to: null = aktuell)
//       shots: [{ x, y, m, v, r }] }                             (alle Würfe der Saison, r = Spieltag)
//     (career: Summen pro Saison; min in Minuten; team darf fehlen – dann aus den Spielen)
//
//   GET ?facts=1 → „Statistiken & Fakten“: ewige Bestenlisten (seit 2000/01), NBA-Erfahrung der aktuellen Spieler
//   (aus Wikipedia), Kader-Fakten (älteste, jüngste, grösste … Spieler, Nationen, Durchschnittsalter pro Team)
//   → { updated, total, alltime: { gp|pts|reb|ast|pir|fg3m|blk|stl: [{ id, name, team, value, active }] },
//       nba: { count, known, players: [{ id, name, team, nba: [Teams] }] },
//       roster: { players: [{ id, name, team, birth, height, country, countryName, img }] } }
//
//   POST { key, code } → Zugriffsschutz der Seite (gate.js): prüft gegen die Secrets GATE_KEY/GATE_CODE dieser
//   Funktion (Supabase-Dashboard → Edge Functions → euroleague → Secrets), damit die Werte nicht im Repo/Quelltext
//   stehen. → { ok: true|false }. Ohne gesetzte Secrets immer { ok: false }.
//
//   POST { kind: 'profile-create', name, pin, favorites? } → legt ein Profil an (Name frei wählbar, einmalig;
//   PIN 4–8 Ziffern). → { ok, name, favorites } oder { ok:false, error:'vergeben' }.
//   POST { kind: 'profile-login', name, pin } → meldet an einem Profil an (auch auf einem anderen Gerät).
//   → { ok, name, favorites } oder { ok:false, error:'unbekannt'|'pin' }.
//   POST { kind: 'profile-save', name, pin, favorites } → speichert die Lieblingsteams des Profils.
//   → { ok, favorites } oder { ok:false, error:'unbekannt'|'pin' }.
//   POST { kind: 'profile-mssave', name, pin, msState: { seen, since, spoiler } } → speichert den Stand von «Mein Sport».
//   Profile liegen in der Tabelle „el_profiles“ (PIN nur als Hash); Zugriff ausschliesslich über diese Funktion
//   mit dem Secret SUPABASE_SERVICE_ROLE_KEY (Tabelle selbst bleibt per RLS für alle anderen gesperrt).
//   Einrichtung: README.md.
//
//   GET ?podcasts=1 → neuste Folge je Podcast aus PODCASTS: { updated, shows: [{ id, name, by, art, link, spotify, ep, eps: [bis 4 Folgen, neuste zuerst; ep = eps[0]] }] }
//     ep/eps: { title, at, dur, audio, url }
//     Feed-Adresse über die öffentliche Apple-Suche (itunes.apple.com/lookup, einmal pro Tag), dann der RSS-Feed des Podcasts (stündlich).
//     Kein Spotify-Konto, kein Schlüssel. Weitere Podcasts: Eintrag in PODCASTS mit der Apple-Podcasts-Nummer.
//   GET ?videos=1 → Videos des offiziellen YouTube-Kanals «EUROLEAGUE BASKETBALL», den Spielen zugeordnet:
//   → { updated, games: { "86": [{ id, t: Titel, k: 'main'|'last5'|'player'|'pre'|'other', d: Sekunden, at }] } }
//     Braucht das Secret YOUTUBE_KEY (YouTube Data API v3); ohne Schlüssel { games: {} }. Liest die Uploads-Liste
//     des Kanals (1 Einheit pro 50 Videos, nur bis zum zuletzt gesehenen Upload) und hält die Zuordnung in der Tabelle el_fb_cache (wie die Funktion fussball),
//     damit auch ältere Spieltage ihre Videos behalten.
//
// Quelle sind die öffentlichen Schnittstellen der EuroLeague: der Spielplan der Saison (api-live.euroleague.net) und
// pro laufendem Spiel der aktuelle Stand (live.euroleague.net). Nur öffentliche Daten, keine Anmeldung nötig.
// Speichert und protokolliert nichts; der Spielplan bleibt 2 Minuten, ein Spielstand 20 Sekunden im Arbeitsspeicher,
// damit viele Aufrufe die EuroLeague nicht mehrfach abfragen. Einrichtung: README.md (JWT-Prüfung aus).
//
// Bewusst eine einzige Datei in reinem JavaScript (gültiges TypeScript) zum Einfügen im Supabase-Dashboard;
// buildPayload() hat keine Abhängigkeiten und lässt sich im Browser testen.

const ALLOWED_ORIGINS = ['https://ccodel9876.github.io'];
const TIMEOUT_MS = 10000;
const SCHEDULE_MS = 2 * 60 * 1000;
const LIVE_MS = 20 * 1000;
const BOX_LIVE_MS = 20 * 1000;
const BOX_FINAL_MS = 60 * 60 * 1000;
const PLAYERS_MS = 30 * 60 * 1000;
const PLAYER_MS = 10 * 60 * 1000;
const ROSTER_MS = 6 * 3600 * 1000;
const HISTORY_MS = 24 * 3600 * 1000;
const FACTS_MS = 12 * 3600 * 1000;
const POINTS_MS = 30 * 60 * 1000;
const TEAMSTATS_MS = 10 * 60 * 1000;
const WIKI_UA = 'euroleague-pwa/1.0 (https://github.com/CCodeL9876/euroleague)';
// Stand abfragen ab 5 Minuten vor dem angesetzten Beginn bis 4 Stunden danach (solange nicht „played“)
const EARLY_MS = 5 * 60 * 1000;
const LATE_MS = 4 * 3600 * 1000;

// Saison „E2026“ läuft von Herbst 2026 bis Frühling 2027
export function seasonCode(now) {
  const y = now.getUTCFullYear();
  return `E${now.getUTCMonth() + 1 >= 7 ? y : y - 1}`;
}

const roundOf = (g) => Number(g.round?.round ?? (/\d+/.exec(String(g.roundName || g.roundAlias || '')) || [])[0]) || 0;

// Spielplan der EuroLeague (v2, „data“) → kompakte Daten für die Seite; liveOf(code) liefert für Spiele, die gerade
// laufen könnten, { live, hs, as, period, clock } oder null (nicht erreichbar)
export async function buildPayload(schedule, now, liveOf) {
  const t = now.getTime();
  const teams = {};
  const addTeam = (side) => {
    const c = side?.club || {};
    const code = String(c.code || '');
    if (code && !teams[code]) teams[code] = { name: String(c.name || code), short: String(c.abbreviatedName || c.editorialName || c.name || code), crest: String(c.images?.crest || '') };
    return code;
  };
  const list = (schedule?.data || [])
    .map((g) => {
      const utc = String(g.utcDate || '');
      return { code: Number(g.gameCode), round: roundOf(g), ph: String(g.phaseType?.code || 'RS'), at: Date.parse(utc.endsWith('Z') ? utc : `${utc}Z`), played: Boolean(g.played),
        home: addTeam(g.local), away: addTeam(g.road), hs: Number(g.local?.score) || 0, as: Number(g.road?.score) || 0 };
    })
    .filter((g) => g.code > 0 && Number.isFinite(g.at) && g.home && g.away)
    .sort((a, b) => a.at - b.at || a.code - b.code);
  const games = await Promise.all(list.map(async (g) => {
    const out = { code: g.code, round: g.round, ph: g.ph, utc: new Date(g.at).toISOString(), home: g.home, away: g.away, hs: 0, as: 0, status: 'pre', period: '', clock: '' };
    if (g.played) return { ...out, hs: g.hs, as: g.as, status: 'final' };
    if (g.at > t + EARLY_MS || g.at < t - LATE_MS) return out;
    const s = await liveOf(g.code);
    if (!s) return out;
    if (s.live) return { ...out, hs: s.hs, as: s.as, status: 'live', period: s.period, clock: s.clock };
    // Nicht mehr live, aber Punkte und Beginn vorbei: beendet (der Spielplan trägt „played“ erst später nach)
    if (s.hs + s.as > 0 && g.at < t) return { ...out, hs: s.hs, as: s.as, status: 'final' };
    return out;
  }));
  return { updated: now.toISOString(), season: '', teams, games };
}

// „LUWAWU-CABARROT, TIMOTHE“ → „T. Luwawu-Cabarrot“
function playerName(raw) {
  const [last, first] = String(raw || '').split(',').map((x) => x.trim());
  const nice = (w) => w.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
  return first ? `${first.charAt(0).toUpperCase()}. ${nice(last)}` : nice(last || '');
}

const statLine = (p) => ({
  min: String(p?.Minutes || '').trim(), pts: Number(p?.Points) || 0,
  fg2: [Number(p?.FieldGoalsMade2) || 0, Number(p?.FieldGoalsAttempted2) || 0],
  fg3: [Number(p?.FieldGoalsMade3) || 0, Number(p?.FieldGoalsAttempted3) || 0],
  ft: [Number(p?.FreeThrowsMade) || 0, Number(p?.FreeThrowsAttempted) || 0],
  oreb: Number(p?.OffensiveRebounds) || 0, dreb: Number(p?.DefensiveRebounds) || 0, reb: Number(p?.TotalRebounds) || 0,
  ast: Number(p?.Assistances) || 0, stl: Number(p?.Steals) || 0, tov: Number(p?.Turnovers) || 0,
  blk: Number(p?.BlocksFavour) || 0, pf: Number(p?.FoulsCommited) || 0, pir: Number(p?.Valuation) || 0,
});

// Boxscore der EuroLeague → kompakter Spielbericht. Reihenfolge der Teams: Heim, Gast.
export function buildBox(code, box) {
  const quarter = (q) => {
    const keys = Object.keys(q || {}).filter((k) => /^Quarter\d+$|^Extra/i.test(k));
    return keys.map((k) => (q[k] == null ? null : Number(q[k]) || 0));
  };
  const teams = (box?.Stats || []).slice(0, 2).map((t) => {
    const players = (t.PlayersStats || []).map((p) => ({
      id: String(p.Player_ID || '').trim().replace(/^P/, ''), no: String(p.Dorsal || '').trim(), name: playerName(p.Player), start: Boolean(p.IsStarter), on: Boolean(p.IsPlaying),
      ...statLine(p), pm: Number(p.Plusminus) || 0,
    }));
    const code = String((t.PlayersStats || [])[0]?.Team || t.tmr?.Team || '').trim();
    return { code, name: String(t.Team || ''), coach: playerName(t.Coach), players, totals: statLine(t.totr) };
  });
  return { code, live: box?.Live === true, quarters: (box?.ByQuarter || []).slice(0, 2).map(quarter), teams };
}

// Würfe aus dem Feld (ohne Freiwürfe) für die Wurfkarte
export function buildShots(points) {
  const kinds = { '2FGM': [2, true], '2FGA': [2, false], '3FGM': [3, true], '3FGA': [3, false] };
  return (points?.Rows || []).filter((r) => kinds[String(r.ID_ACTION || '').trim()]).map((r) => {
    const [v, m] = kinds[String(r.ID_ACTION).trim()];
    return { t: String(r.TEAM || '').trim(), p: playerName(r.PLAYER), id: String(r.ID_PLAYER || '').trim().replace(/^P/, ''), x: Number(r.COORD_X) || 0, y: Number(r.COORD_Y) || 0, m, v };
  });
}

// Spielverlauf aus dem Play-by-Play: Stand nach jedem Korb und alle Läufe. Ein Lauf ist ein Abschnitt von höchstens
// 4:30 Minuten, der mit einem Korb des Teams beginnt und endet und den es mit mindestens 8 Punkten gewinnt.
const RUN_SECONDS = 270, RUN_MIN = 8;
export function buildFlow(pbp, live) {
  if (!pbp) return null;
  const ev = [];
  let a = 0, b = 0, last = 0;
  const walk = (rows, base, len) => {
    for (const r of rows) {
      const c = /^(\d+):(\d+)$/.exec(String(r.MARKERTIME || '').trim());
      if (c) last = Math.max(last, base + len - (Number(c[1]) * 60 + Number(c[2])));
      if (r.POINTS_A == null && r.POINTS_B == null) continue;
      const pa = r.POINTS_A ?? a, pb = r.POINTS_B ?? b;
      if (pa === a && pb === b) continue;
      ev.push({ t: last, a: pa, b: pb, da: pa - a, db: pb - b, p: playerName(r.PLAYER).replace(/^.\. /, '').replace(/ (Iv|Iii|Ii|Jr\.?)$/, '') });
      a = pa; b = pb;
    }
  };
  [['FirstQuarter', 0], ['SecondQuarter', 600], ['ThirdQuarter', 1200], ['ForthQuarter', 1800]].forEach(([k, base]) => walk(pbp[k] || [], base, 600));
  // Alle Verlängerungen stehen in derselben Liste, jede beginnt mit „BP“
  const parts = [];
  for (const r of pbp.ExtraTime || []) {
    if (String(r.PLAYTYPE).trim() === 'BP' || !parts.length) parts.push([]);
    parts.at(-1).push(r);
  }
  parts.forEach((rows, i) => walk(rows, 2400 + 300 * i, 300));
  const end = 2400 + 300 * parts.length;
  const net = (e, s) => (e.da - e.db) * s;
  const free = ev.map(() => true), runs = [];
  for (;;) {
    let best = null;
    for (const s of [1, -1]) {
      for (let i = 0; i < ev.length; i++) {
        if (!free[i] || net(ev[i], s) <= 0) continue;
        let sum = 0;
        for (let j = i; j < ev.length && free[j] && ev[j].t - ev[i].t <= RUN_SECONDS; j++) {
          sum += net(ev[j], s);
          if (net(ev[j], s) > 0 && (!best || sum > best.sum)) best = { sum, i, j, s };
        }
      }
    }
    if (!best || best.sum < RUN_MIN) break;
    const part = ev.slice(best.i, best.j + 1);
    for (let k = best.i; k <= best.j; k++) free[k] = false;
    const who = new Map();
    for (const e of part) if (net(e, best.s) > 0 && e.p) who.set(e.p, (who.get(e.p) || 0) + e.da + e.db);
    const first = part[0], lastEv = part.at(-1);
    runs.push({ s: best.s, t0: first.t, t1: lastEv.t, f: [first.a - first.da, first.b - first.db], to: [lastEv.a, lastEv.b],
      ra: part.reduce((x, e) => x + e.da, 0), rb: part.reduce((x, e) => x + e.db, 0),
      who: [...who].sort((x, y) => y[1] - x[1]).slice(0, 3).map((x) => x[0]) });
  }
  runs.sort((x, y) => x.t0 - y.t0);
  return { end, ev: ev.map((e) => [e.t, e.a, e.b]), runs, dec: live ? -1 : decisiveRun(ev, runs) };
}

// Der Lauf des Siegers, in dem er die Führung für immer übernommen hat. Wenn das in keinen Lauf fällt und das Spiel klar
// ausging: sein grösster Lauf. Enge Spiele ohne solchen Lauf haben keine entscheidende Phase.
function decisiveRun(ev, runs) {
  const end = ev.at(-1);
  if (!end || end.a === end.b) return -1;
  const w = end.a > end.b ? 1 : -1;
  let take = 0;
  ev.forEach((e, i) => { if ((e.a - e.b) * w <= 0) take = i + 1; });
  const at = ev[Math.min(take, ev.length - 1)].t;
  const mine = runs.filter((r) => r.s === w);
  const hit = mine.find((r) => r.t0 <= at && at <= r.t1);
  if (hit) return runs.indexOf(hit);
  if (Math.abs(end.a - end.b) < 10 || !mine.length) return -1;
  const size = (r) => Math.abs(r.ra - r.rb);
  return runs.indexOf(mine.reduce((x, y) => (size(y) > size(x) ? y : x)));
}

// Team-Kennzahlen pro 100 Ballbesitze. Die Schnittstelle liefert keine Ballbesitze für Teams, darum die übliche Schätzung.
export function buildTeamStats(trad, adv, oppTrad, oppAdv) {
  const byCode = (raw) => new Map((raw?.teams || []).map((t) => [String(t.team?.code || ''), t]));
  const a = byCode(adv), o = byCode(oppTrad), oa = byCode(oppAdv);
  const poss = (t) => (Number(t.twoPointersAttempted) || 0) + (Number(t.threePointersAttempted) || 0) + 0.44 * (Number(t.freeThrowsAttempted) || 0)
    - (Number(t.offensiveRebounds) || 0) + (Number(t.turnovers) || 0);
  const teams = {};
  for (const t of trad?.teams || []) {
    const code = String(t.team?.code || ''), op = o.get(code), ad = a.get(code);
    if (!code || !op || !ad || !oa.get(code)) continue;
    const p = poss(t), q = poss(op);
    if (!p || !q) continue;
    const ortg = r1(t.pointsScored / p * 100), drtg = r1(op.pointsScored / q * 100);
    teams[code] = { gp: Number(t.gamesPlayed) || 0, ortg, drtg, net: r1(ortg - drtg), pace: r1((p + q) / 2), efg: pctNum(ad.effectiveFieldGoalPercentage),
      p3: pctNum(t.threePointersPercentage), tov: pctNum(ad.turnoversRatio), oreb: pctNum(ad.offensiveReboundsPercentage), ftr: pctNum(ad.freeThrowsRate) };
  }
  return teams;
}

// Wurfzone wie auf der Spielerseite (app.js, shotZone): Würfe von weit hinter der Mittellinie und ohne Ort zählen nicht
export function shotZone(x, y, v) {
  if (y > 900 || (x === 0 && y === 0)) return '';
  const side = x < 0 ? 'l' : 'r', angle = Math.atan2(Math.abs(x), y) * 180 / Math.PI;
  if (v === 3) return y < 141.5 ? `c3${side}` : angle < 22 ? 't3' : `w3${side}`;
  const d = Math.hypot(x, y);
  return d <= 150 ? 'rim' : d <= 300 ? 'short' : angle < 30 ? 'm2c' : `m2${side}`;
}

// Saisonwerte (pro Spiel) der EuroLeague → kompakte Liste. Bei Wechseln („BAS;TEL“) zählt das letzte Team.
const pctNum = (v) => { const n = parseFloat(String(v ?? '').replace('%', '')); return Number.isFinite(n) ? n : 0; };
const r1 = (v) => Math.round((Number(v) || 0) * 10) / 10;
export function buildPlayers(stats) {
  return (stats?.players || []).map((s) => {
    const pl = s.player || {};
    const team = String(pl.team?.code || '').split(';').pop().trim();
    return { id: String(pl.code || ''), name: playerName(pl.name), team, img: String(pl.imageUrl || ''),
      gp: Number(s.gamesPlayed) || 0, gs: Number(s.gamesStarted) || 0, min: r1(s.minutesPlayed), pts: r1(s.pointsScored),
      reb: r1(s.totalRebounds), oreb: r1(s.offensiveRebounds), ast: r1(s.assists), stl: r1(s.steals), blk: r1(s.blocks),
      tov: r1(s.turnovers), pir: r1(s.pir), fg2p: pctNum(s.twoPointersPercentage), fg3p: pctNum(s.threePointersPercentage),
      ftp: pctNum(s.freeThrowsPercentage), fg3m: r1(s.threePointersMade),
      // True Shooting in %: Punkte / (2 × (Würfe + 0,44 × Freiwürfe)); Grundlage für TS% und Effizienz-Wert der Bestenlisten
      ts: (() => { const v = (Number(s.twoPointersAttempted) || 0) + (Number(s.threePointersAttempted) || 0) + 0.44 * (Number(s.freeThrowsAttempted) || 0);
        return v > 0 ? r1((Number(s.pointsScored) || 0) / (2 * v) * 100) : 0; })() };
  }).filter((p) => p.id && p.team);
}

let players = { at: 0, season: '', data: null };
async function playersOf(season) {
  if (players.season === season && players.data && Date.now() - players.at < PLAYERS_MS) return players.data;
  const raw = await getJson(`https://api-live.euroleague.net/v3/competitions/E/statistics/players/traditional?seasonMode=Single&seasonCode=${season}&statisticMode=PerGame&limit=500`);
  const data = { updated: new Date().toISOString(), players: buildPlayers(raw) };
  players = { at: Date.now(), season, data };
  return data;
}

// ---------- Spielerseite ----------
const nice = (w) => String(w || '').toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
const rosters = new Map(), clubNames = new Map(), playerPages = new Map();

// Kader eines Teams (Rückennummer, Position, letzter Verein, Fotos) – ändert sich selten
async function rosterOf(season, team) {
  const hit = rosters.get(team);
  if (hit && Date.now() - hit.at < ROSTER_MS) return hit.data;
  const data = await getJson(`https://api-live.euroleague.net/v2/competitions/E/seasons/${season}/clubs/${team}/people`);
  rosters.set(team, { at: Date.now(), data });
  return data;
}
// Name eines (auch früheren) Vereins, z. B. „ZAG“ → „KK Zagreb“
// Die Karriere nennt Vereine teils mit TV-Kürzel („EFS“ statt „IST“): dann über die Vereine der Saison suchen
let seasonClubs = { at: 0, season: '', data: [] };
async function clubName(code, season) {
  if (!code) return '';
  if (clubNames.has(code)) return clubNames.get(code);
  let name = await getJson(`https://api-live.euroleague.net/v2/clubs/${code}`).then((c) => String(c?.name || '')).catch(() => '');
  if (!name) {
    if (seasonClubs.season !== season || Date.now() - seasonClubs.at > ROSTER_MS) {
      const list = await getJson(`https://api-live.euroleague.net/v2/competitions/E/seasons/${season}/clubs`).catch(() => null);
      seasonClubs = { at: Date.now(), season, data: Array.isArray(list?.data) ? list.data : [] };
    }
    name = String(seasonClubs.data.find((c) => c.tvCode === code || c.code === code)?.name || '');
  }
  if (name) clubNames.set(code, name);
  return name;
}

export function buildPlayerPage(id, season, bio, entry, seasonStats, careerRaw) {
  const a = seasonStats?.averagePerGame || {};
  const pr = (v) => pctNum(v);
  const avg = { gp: Number(a.gamesPlayed) || 0, gs: Number(a.totalGamesStarted) || 0, min: r1((Number(a.timePlayed) || 0) / 60),
    pts: r1(a.points), reb: r1(a.totalRebounds), oreb: r1(a.offensiveRebounds), ast: r1(a.assistances), stl: r1(a.steals), tov: r1(a.turnovers),
    blk: r1(a.blocksFavour), fd: r1(a.foulsReceived), pir: r1(a.valuation), pm: r1(a.plusMinus),
    fg2: [r1(a.fieldGoalsMade2), r1(a.fieldGoalsAttempted2)], fg3: [r1(a.fieldGoalsMade3), r1(a.fieldGoalsAttempted3)], ft: [r1(a.freeThrowsMade), r1(a.freeThrowsAttempted)],
    fga: r1(a.fieldGoalsAttemptedTotal), fta: r1(a.freeThrowsAttempted),
    fg2p: pr(a.twoPointShootingPercentage), fg3p: pr(a.threePointShootingPercentage), ftp: pr(a.freeThrowShootingPercentage) };
  const games = (seasonStats?.games || []).map((x) => {
    const g = x.game || {}, st = x.stats || {};
    return { r: Number(g.round) || 0, utc: String(g.utcDate || ''), home: String(g.local?.club?.code || ''), away: String(g.road?.club?.code || ''),
      hs: Number(g.local?.score) || 0, as: Number(g.road?.score) || 0, team: String(x.playerClubCode || ''), start: Boolean(st.startFive),
      min: Math.round((Number(st.timePlayed) || 0) / 60), pts: Number(st.points) || 0, reb: Number(st.totalRebounds) || 0, ast: Number(st.assistances) || 0,
      stl: Number(st.steals) || 0, tov: Number(st.turnovers) || 0, pir: Number(st.valuation) || 0, pm: Number(st.plusMinus) || 0 };
  }).filter((g) => g.r).sort((x, y) => x.utc.localeCompare(y.utc));
  const career = [];
  for (const comp of Array.isArray(careerRaw) ? careerRaw : []) {
    for (const s of comp.seasons || []) {
      const st = s.stats || {};
      career.push({ comp: String(comp.competitionAlias || comp.competitionCode || ''), season: String(s.seasonAlias || ''),
        year: Number((/\d{4}/.exec(String(s.seasonAlias || '')) || [])[0]) || 0, team: s.teamCode ? String(s.teamCode) : '', teamName: '',
        logo: String(s.teamLogo || ''), gp: Number(st.gamesPlayed) || 0, min: Math.round((Number(st.timePlayed) || 0) / 60),
        pts: Number(st.points) || 0, reb: Number(st.totalRebounds) || 0, ast: Number(st.assistances) || 0, pir: Number(st.valuation) || 0 });
    }
  }
  // Ohne Teamcode (z. B. Nachwuchsturnier): über das gleiche Logo einem bekannten Verein zuordnen
  for (const c of career) if (!c.team && c.logo) c.team = career.find((x) => x.team && x.logo === c.logo)?.team || '';
  career.sort((x, y) => x.year - y.year || x.comp.localeCompare(y.comp));
  const person = bio || entry?.person || {};
  const [last, first] = String(person.name || '').split(',').map((x) => x.trim());
  const img = entry?.images?.headshot || entry?.images?.action || '';
  return { id, first: nice(first), last: nice(last), no: String(entry?.dorsal || '').trim(), pos: String(entry?.positionName || ''),
    team: String(entry?.club?.code || games.at(-1)?.team || ''), img: /^https:\/\/media-cdn\.(incrowdsports\.com|cortextech\.io)\//.test(img) ? img : '',
    country: String(person.country?.name || ''), countryCode: String(person.country?.code || ''), height: Number(person.height) || 0,
    weight: Number(person.weight) || 0, birth: String(person.birthDate || '').slice(0, 10), lastTeam: nice(entry?.lastTeam || ''),
    since: String(entry?.startDate || '').slice(0, 10), avg, games, career };
}

// ---------- Beendete Spiele sofort im Spielerprofil ----------
// Die Saisonstatistik der EuroLeague (people/<id>/stats) kommt erst nach Abschluss der Runde. Spiele, die schon beendet sind,
// aber dort noch fehlen, nimmt die Funktion aus dem Boxscore: als Zeile in der Spielliste (prov: true = vorläufig) und im Schnitt.
// extra: [{ r, utc, home, away, hs, as, team, p }] mit p = Spielerzeile aus buildBox
const mmssMin = (v) => { const m = /^(\d+):(\d+)$/.exec(String(v || '').trim()); return m ? Number(m[1]) + Number(m[2]) / 60 : 0; };
export function mergeLatestGames(data, extra) {
  const add = (extra || []).filter((x) => x?.p && mmssMin(x.p.min) > 0);
  if (!add.length) return data;
  const a = data.avg, n0 = a.gp || 0, n = n0 + add.length;
  const sum = (k, f) => (a[k] || 0) * n0 + add.reduce((t, x) => t + f(x.p), 0);
  const avg1 = (k, f) => r1(sum(k, f) / n);
  const pair = (k) => [r1(((a[k]?.[0] || 0) * n0 + add.reduce((t, x) => t + x.p[k][0], 0)) / n), r1(((a[k]?.[1] || 0) * n0 + add.reduce((t, x) => t + x.p[k][1], 0)) / n)];
  const fg2 = pair('fg2'), fg3 = pair('fg3'), ft = pair('ft');
  const pct = (x) => (x[1] ? r1(x[0] / x[1] * 100) : 0);
  const avg = { ...a, gp: n, gs: (a.gs || 0) + add.filter((x) => x.p.start).length, min: avg1('min', (p) => mmssMin(p.min)),
    pts: avg1('pts', (p) => p.pts), reb: avg1('reb', (p) => p.reb), oreb: avg1('oreb', (p) => p.oreb), ast: avg1('ast', (p) => p.ast),
    stl: avg1('stl', (p) => p.stl), tov: avg1('tov', (p) => p.tov), blk: avg1('blk', (p) => p.blk), pir: avg1('pir', (p) => p.pir), pm: avg1('pm', (p) => p.pm),
    fd: r1(((a.fd || 0) * n0) / n), fg2, fg3, ft, fga: r1(fg2[1] + fg3[1]), fta: ft[1], fg2p: pct(fg2), fg3p: pct(fg3), ftp: pct(ft), prov: add.length };
  const games = [...data.games, ...add.map((x) => ({ r: x.r, utc: x.utc, home: x.home, away: x.away, hs: x.hs, as: x.as, team: x.team, start: Boolean(x.p.start),
    min: Math.round(mmssMin(x.p.min)), pts: x.p.pts, reb: x.p.reb, ast: x.p.ast, stl: x.p.stl, tov: x.p.tov, pir: x.p.pir, pm: x.p.pm, prov: true }))]
    .sort((x, y) => x.utc.localeCompare(y.utc));
  return { ...data, avg, games };
}
const utcMs = (v) => { const t = String(v || ''); return Date.parse(t.endsWith('Z') ? t : `${t}Z`) || 0; };
// Beendete Spiele eines Teams: als gespielt markiert oder Anpfiff vor über 2 Std.
async function finishedGames(season, team) {
  if (!team) return [];
  const sched = await loadSchedule(season), now = Date.now();
  return (sched?.data || []).filter((g) => {
    const at = utcMs(g.utcDate);
    return Number(g.gameCode) > 0 && at > 0 && at < now && (g.local?.club?.code === team || g.road?.club?.code === team) && (g.played || now - at > 2 * 3600e3);
  }).sort((a, b) => utcMs(a.utcDate) - utcMs(b.utcDate));
}

// ---------- Würfe der Saison (für die Wurfkarte der Spielerseite) ----------
const pointsCache = new Map();
async function pointsOf(season, code) {
  const hit = pointsCache.get(code);
  if (hit && Date.now() - hit.at < POINTS_MS) return hit.data;
  const data = buildShots(await getJson(`https://live.euroleague.net/api/Points?gamecode=${code}&seasoncode=${season}`));
  pointsCache.set(code, { at: Date.now(), data });
  if (pointsCache.size > 400) pointsCache.delete(pointsCache.keys().next().value);
  return data;
}
async function seasonShots(season, id, seasonStats) {
  const games = (seasonStats?.games || []).map((x) => ({ code: Number(x.game?.gameCode) || 0, r: Number(x.game?.round) || 0 })).filter((g) => g.code);
  const lists = await Promise.all(games.map((g) => pointsOf(season, g.code).then((l) => l.filter((s) => s.id === id).map(({ x, y, m, v }) => ({ x, y, m, v, r: g.r }))).catch(() => [])));
  return lists.flat();
}

// ---------- Vereinsgeschichte aus Wikipedia (Infobox „years/team“), Liga und Land aus Wikidata ----------
const histories = new Map();
const plain = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
async function sparql(q) {
  const res = await fetch(`https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(q)}`, { headers: { accept: 'application/sparql-results+json', 'user-agent': WIKI_UA }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`sparql ${res.status}`);
  return (await res.json())?.results?.bindings || [];
}
const titleOf = (url) => decodeURIComponent(String(url || '').split('/wiki/')[1] || '').replace(/_/g, ' ');
// Englischer Wikipedia-Artikel: über die EuroLeague-ID (Wikidata P3536), sonst Basketballer mit gleichem Geburtsdatum und Namen
async function wikiArticle(id, first, last, birth) {
  const byId = await sparql(`SELECT ?a WHERE { ?p wdt:P3536 "${id}" . ?a schema:about ?p ; schema:isPartOf <https://en.wikipedia.org/> }`);
  if (byId[0]) return titleOf(byId[0].a.value);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birth)) return '';
  const rows = await sparql(`SELECT ?l ?a WHERE { ?p wdt:P106 wd:Q3665646 ; wdt:P569 ?b . FILTER(?b = "${birth}T00:00:00Z"^^xsd:dateTime) ?p rdfs:label ?l . FILTER(LANG(?l) = "en") ?a schema:about ?p ; schema:isPartOf <https://en.wikipedia.org/> }`);
  const want = plain(`${first} ${last}`), lastN = plain(last);
  const hit = rows.find((r) => plain(r.l.value) === want) || rows.find((r) => plain(r.l.value).split(' ').includes(lastN.split(' ').pop()));
  return hit ? titleOf(hit.a.value) : '';
}
// Wikitext aufräumen: [[Ziel|Text]] → Text, {{nbay|2016|start}} → 2016, Fussnoten weg
function wikiClean(v) {
  return String(v || '').replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/g, '').replace(/<[^>]+>/g, '')
    .replace(/\{\{\s*nbay\s*\|\s*(\d{4})[^}]*\}\}/gi, '$1').replace(/\{\{[^{}]*\}\}/g, '')
    .replace(/\[\[([^\]|]*)\|([^\]]*)\]\]/g, '$2').replace(/\[\[([^\]]*)\]\]/g, '$1').replace(/'{2,}/g, '').replace(/&nbsp;/g, ' ').trim();
}
export function parseCareer(wikitext) {
  const box = String(wikitext || '');
  const fields = {};
  const re = /\|\s*(years|team)(\d+)\s*=\s*((?:\[\[[^\]]*\]\]|\{\{[^}]*\}\}|<ref[\s\S]*?<\/ref>|[^|\n])*)/g;
  let m;
  while ((m = re.exec(box))) (fields[m[2]] ||= {})[m[1]] = m[3];
  return Object.keys(fields).map(Number).sort((a, b) => a - b).map((k) => {
    const raw = fields[k], teamRaw = String(raw.team || '').trim();
    const link = /\[\[([^\]|]+)/.exec(teamRaw);
    const yrs = wikiClean(raw.years);
    const y = /(\d{4})(?:\s*[–—-]\s*(\d{4}|present))?/i.exec(yrs);
    if (!y) return null;
    return { from: Number(y[1]), to: y[2] ? (/present/i.test(y[2]) ? null : Number(y[2])) : Number(y[1]),
      team: wikiClean(teamRaw).replace(/^→\s*/, ''), article: link ? link[1].trim() : '', loan: teamRaw.startsWith('→') };
  }).filter((h) => h && h.team);
}
// College aus der Infobox (Feld „college“): Listen als {{plainlist}}, {{ubl}}, * oder <br>, je Eintrag Name und Jahre in Klammern
export function parseCollege(wikitext) {
  const lines = String(wikitext || '').split('\n');
  const i = lines.findIndex((l) => /^\s*\|\s*college\s*=/.test(l));
  if (i < 0) return [];
  let v = lines[i].replace(/^\s*\|\s*college\s*=/, '');
  for (let j = i + 1; j < lines.length && !/^\s*(\|\s*\w+\s*=|\}\})/.test(lines[j]); j++) v += `\n${lines[j]}`;
  v = v.replace(/<ref[^>]*\/>|<ref[^>]*>[\s\S]*?<\/ref>/g, '').replace(/\{\{\s*(nowrap|plainlist|flatlist|ubl|unbulleted list|hlist)\s*\|?/gi, '\n').replace(/\}\}|<br\s*\/?>|\*/g, '\n');
  const out = [];
  const re = /(?:\[\[([^\]|]+)(?:\|([^\]]+))?\]\]|([A-Z][^()[\]{}|\n<]*?))\s*\((\d{4})(?:\s*[–—-]\s*(\d{4}))?\)/g;
  let m;
  while ((m = re.exec(v))) {
    const team = (m[2] || m[1] || m[3] || '').replace(/'{2,}/g, '').trim();
    if (team) out.push({ from: Number(m[4]), to: Number(m[5] || m[4]), team, article: m[1] ? m[1].trim() : '', college: true, league: 'College' });
  }
  return out;
}
async function historyOf(id, first, last, birth) {
  const hit = histories.get(id);
  if (hit && Date.now() - hit.at < HISTORY_MS) return hit.data;
  let data = [], ok = true;
  try {
    const title = await wikiArticle(id, first, last, birth);
    if (title) {
      const wp = await fetch(`https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&rvsection=0&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(title)}`,
        { headers: { 'user-agent': WIKI_UA }, signal: AbortSignal.timeout(TIMEOUT_MS) }).then((r) => r.json());
      const wt = wp?.query?.pages?.[0]?.revisions?.[0]?.slots?.main?.content;
      data = parseCareer(wt);
      const colleges = parseCollege(wt);
      // Liga (ohne Europacups) und Land der Vereine; Weiterleitungen der Artikelnamen zuerst auflösen
      const arts = [...new Set(data.map((h) => h.article).filter(Boolean))].slice(0, 50);
      const canon = {};
      if (arts.length) {
        const rq = await fetch(`https://en.wikipedia.org/w/api.php?action=query&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(arts.join('|'))}`,
          { headers: { 'user-agent': WIKI_UA }, signal: AbortSignal.timeout(TIMEOUT_MS) }).then((r) => r.json()).catch(() => null);
        for (const a of arts) canon[a] = a.replace(/_/g, ' ');
        for (const n of rq?.query?.normalized || []) for (const a of arts) if (canon[a] === n.from) canon[a] = n.to;
        for (const r of rq?.query?.redirects || []) for (const a of arts) if (canon[a] === r.from) canon[a] = r.to;
        const iri = (t) => `<https://en.wikipedia.org/wiki/${encodeURIComponent(t.replace(/ /g, '_')).replace(/%2C/g, ',').replace(/%3A/g, ':')}>`;
        const rows = await sparql(`SELECT ?a ?lgLabel ?cLabel WHERE { VALUES ?a { ${[...new Set(Object.values(canon))].map(iri).join(' ')} } ?a schema:about ?t .
          OPTIONAL { ?t wdt:P118 ?lg } OPTIONAL { ?t wdt:P17 ?c } SERVICE wikibase:label { bd:serviceParam wikibase:language "de,en". } }`).catch(() => []);
        const info = {};
        for (const r of rows) {
          const t = titleOf(r.a.value), e = (info[t] ||= { leagues: [], country: '' });
          const lg = r.lgLabel?.value || '';
          if (lg && !/^Q\d+$/.test(lg) && !e.leagues.includes(lg)) e.leagues.push(lg);
          if (!e.country && r.cLabel?.value && !/^Q\d+$/.test(r.cLabel.value)) e.country = r.cLabel.value;
        }
        for (const h of data) {
          const e = info[canon[h.article]] || {};
          h.league = (e.leagues || []).find((l) => !/euroleague|eurocup|champions league|europe cup|fiba|basketball league europe/i.test(l)) || '';
          h.country = e.country || '';
        }
      }
      // Artikelname behalten (Link auf Wikipedia in den Stationen), Weiterleitungen aufgelöst
      for (const h of data) h.article = h.article ? (canon[h.article] || h.article) : '';
      // College-Jahre vor den Profi-Vereinen (Liga «College», keine Wikidata-Abfrage nötig)
      if (data.length || colleges.length) data = [...colleges, ...data].sort((a, b) => a.from - b.from || (b.college ? 1 : 0) - (a.college ? 1 : 0));
    }
  } catch { ok = false; /* Wikipedia nicht erreichbar: nur EuroLeague-Stationen */ }
  // Einen Ausfall nur 5 Min. merken, nicht den ganzen Tag
  histories.set(id, { at: ok ? Date.now() : Date.now() - HISTORY_MS + 5 * 60 * 1000, data });
  return data;
}

// ---------- Statistiken & Fakten ----------
const NBA_TEAMS = new Set(['Atlanta Hawks', 'Boston Celtics', 'Brooklyn Nets', 'New Jersey Nets', 'Charlotte Hornets', 'Charlotte Bobcats', 'Chicago Bulls',
  'Cleveland Cavaliers', 'Dallas Mavericks', 'Denver Nuggets', 'Detroit Pistons', 'Golden State Warriors', 'Houston Rockets', 'Indiana Pacers',
  'Los Angeles Clippers', 'LA Clippers', 'Los Angeles Lakers', 'Memphis Grizzlies', 'Vancouver Grizzlies', 'Miami Heat', 'Milwaukee Bucks',
  'Minnesota Timberwolves', 'New Orleans Pelicans', 'New Orleans Hornets', 'New Orleans/Oklahoma City Hornets', 'New York Knicks', 'Oklahoma City Thunder',
  'Seattle SuperSonics', 'Orlando Magic', 'Philadelphia 76ers', 'Phoenix Suns', 'Portland Trail Blazers', 'Sacramento Kings', 'San Antonio Spurs',
  'Toronto Raptors', 'Utah Jazz', 'Washington Wizards', 'Washington Bullets']);
let facts = { at: 0, season: '', data: null };
async function wikiBatch(titles) {
  const out = {};
  for (let i = 0; i < titles.length; i += 50) {
    const part = titles.slice(i, i + 50);
    const d = await fetch(`https://en.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&rvsection=0&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(part.join('|'))}`,
      { headers: { 'user-agent': WIKI_UA }, signal: AbortSignal.timeout(TIMEOUT_MS * 2) }).then((r) => r.json()).catch(() => null);
    const map = {};
    for (const t of part) map[t] = t;
    for (const n of d?.query?.normalized || []) for (const t of part) if (map[t] === n.from) map[t] = n.to;
    for (const r of d?.query?.redirects || []) for (const t of part) if (map[t] === r.from) map[t] = r.to;
    const text = {};
    for (const pg of d?.query?.pages || []) text[pg.title] = pg.revisions?.[0]?.slots?.main?.content || '';
    for (const t of part) if (text[map[t]]) out[t] = text[map[t]];
  }
  return out;
}
async function factsOf(season) {
  if (facts.season === season && facts.data && Date.now() - facts.at < FACTS_MS) return facts.data;
  const clubs = await getJson(`https://api-live.euroleague.net/v2/competitions/E/seasons/${season}/clubs`);
  const codes = (Array.isArray(clubs?.data) ? clubs.data : []).map((c) => String(c.code || '')).filter(Boolean);
  const rosters = await Promise.all(codes.map((c) => rosterOf(season, c).then((r) => ({ c, r })).catch(() => ({ c, r: [] }))));
  const roster = [];
  for (const { c, r } of rosters) for (const e of Array.isArray(r) ? r : []) {
    if (e?.typeName !== 'Player' || e.active === false || !e.person?.code) continue;
    const pr = e.person, [last, first] = String(pr.name || '').split(',').map((x) => x.trim());
    const img = e.images?.headshot || '';
    roster.push({ id: pr.code, name: playerName(pr.name), first: nice(first), last: nice(last), team: c, birth: String(pr.birthDate || '').slice(0, 10),
      height: Number(pr.height) || 0, country: String(pr.country?.code || ''), countryName: String(pr.country?.name || ''),
      img: /^https:\/\/media-cdn\.(incrowdsports\.com|cortextech\.io)\//.test(img) ? img : '' });
  }
  const active = new Set(roster.map((p) => p.id));
  // Ewige Bestenlisten (alle Spieler seit 2000/01, Summen)
  const all = await fetch('https://api-live.euroleague.net/v3/competitions/E/statistics/players/traditional?seasonMode=All&statisticMode=Accumulated&limit=5000',
    { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS * 3) }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const rows = (all?.players || []).map((s) => ({ id: String(s.player?.code || ''), name: playerName(s.player?.name), team: String(s.player?.team?.code || '').split(';').pop().trim(),
    gp: Number(s.gamesPlayed) || 0, pts: Number(s.pointsScored) || 0, reb: Number(s.totalRebounds) || 0, ast: Number(s.assists) || 0, pir: Number(s.pir) || 0,
    fg3m: Number(s.threePointersMade) || 0, blk: Number(s.blocks) || 0, stl: Number(s.steals) || 0 }));
  const alltime = {};
  for (const k of ['gp', 'pts', 'reb', 'ast', 'pir', 'fg3m', 'blk', 'stl']) {
    alltime[k] = [...rows].sort((a, b) => b[k] - a[k]).slice(0, 10).map((r) => ({ id: r.id, name: r.name, team: r.team, value: r[k], active: active.has(r.id) }));
  }
  // NBA-Erfahrung: Wikipedia-Artikel über die EuroLeague-ID, sonst über Geburtsdatum + Name; Infobox nach NBA-Teams durchsuchen
  const article = {};
  try {
    const ids = roster.map((p) => `"${p.id}"`).join(' ');
    for (const r of await sparql(`SELECT ?id ?a WHERE { VALUES ?id { ${ids} } ?p wdt:P3536 ?id . ?a schema:about ?p ; schema:isPartOf <https://en.wikipedia.org/> }`)) article[r.id.value] = titleOf(r.a.value);
    const rest = roster.filter((p) => !article[p.id] && /^\d{4}-\d{2}-\d{2}$/.test(p.birth));
    if (rest.length) {
      const dates = [...new Set(rest.map((p) => `"${p.birth}T00:00:00Z"^^xsd:dateTime`))].join(' ');
      const cand = await sparql(`SELECT ?b ?l ?a WHERE { VALUES ?b { ${dates} } ?p wdt:P106 wd:Q3665646 ; wdt:P569 ?b ; rdfs:label ?l . FILTER(LANG(?l) = "en") ?a schema:about ?p ; schema:isPartOf <https://en.wikipedia.org/> }`);
      for (const p of rest) {
        const want = plain(`${p.first} ${p.last}`);
        const hit = cand.find((c) => c.b.value.startsWith(p.birth) && plain(c.l.value) === want);
        if (hit) article[p.id] = titleOf(hit.a.value);
      }
    }
  } catch { /* Wikidata nicht erreichbar */ }
  const texts = await wikiBatch([...new Set(Object.values(article))]).catch(() => ({}));
  const nbaPlayers = [];
  let known = 0;
  for (const p of roster) {
    const w = texts[article[p.id]];
    if (!w) continue;
    known++;
    const teams = [...new Set(parseCareer(w).filter((h) => !h.loan && NBA_TEAMS.has(h.team)).map((h) => h.team))];
    if (teams.length) nbaPlayers.push({ id: p.id, name: p.name, team: p.team, nba: teams });
  }
  const data = { updated: new Date().toISOString(), total: roster.length, alltime,
    nba: { count: nbaPlayers.length, known, players: nbaPlayers },
    roster: { players: roster.map(({ first, last, ...r }) => r) } };
  facts = { at: Date.now(), season, data };
  return data;
}

// Spielerseiten dauerhaft in el_fb_cache «pl:<Saison>:<id>:<team>»: Supabase startet die Funktion oft neu, dann wäre der
// Arbeitsspeicher leer und jede Seite bräuchte wieder 2–10 Sekunden (EuroLeague, Wurfdaten jedes Spiels, Wikipedia).
// Ist der gespeicherte Stand älter als 3 Std., kommt er trotzdem sofort; die neue Seite entsteht im Hintergrund.
const PLAYER_DB_MS = 3 * 3600 * 1000;
const playerRefreshing = new Set();
async function playerOf(season, id, team) {
  const key = `${id}:${team}`;
  const hit = playerPages.get(key);
  if (hit && Date.now() - hit.at < PLAYER_MS) return hit.data;
  const dk = `pl:${season}:${key}`;
  const stored = await videoCacheGet(dk).catch(() => null);
  // Gespeicherte Seite, aber das Team hat seither ein Spiel beendet: gleich neu bauen. «checked» = letztes schon berücksichtigtes
  // Teamspiel, auch ohne Einsatz – sonst würde die Seite verletzter Spieler bei jedem Öffnen neu gebaut (2–10 Sekunden)
  if (stored?.data?.id) {
    const upTo = Math.max(stored.data.checked || 0, utcMs(stored.data.games?.at(-1)?.utc));
    const newer = Date.now() - (stored.at || 0) > PLAYER_MS && (await finishedGames(season, stored.data.team).catch(() => [])).some((g) => utcMs(g.utcDate) > upTo);
    if (newer) return playerFresh(season, id, team).catch(() => stored.data);
    playerPages.set(key, { at: Date.now(), data: stored.data });
    // Mit vorläufigen Spielen (aus dem Spielbericht) schon nach 30 Min. neu bauen: sobald die EuroLeague die Runde abgeschlossen
    // hat, ersetzen ihre offiziellen Werte die vorläufigen
    const maxAge = stored.data.avg?.prov ? 30 * 60 * 1000 : PLAYER_DB_MS;
    if (Date.now() - (stored.at || 0) > maxAge && !playerRefreshing.has(dk)) {
      playerRefreshing.add(dk);
      const p = playerFresh(season, id, team).catch(() => null).finally(() => playerRefreshing.delete(dk));
      if (globalThis.EdgeRuntime?.waitUntil) globalThis.EdgeRuntime.waitUntil(p);
    }
    return stored.data;
  }
  return playerFresh(season, id, team);
}
async function playerFresh(season, id, team) {
  const key = `${id}:${team}`;
  const base = 'https://api-live.euroleague.net/v2';
  const [bio, seasonStats, careerRaw] = await Promise.all([
    getJson(`${base}/people/${id}`).catch(() => null),
    getJson(`${base}/competitions/E/seasons/${season}/people/${id}/stats`).catch(() => null),
    getJson(`${base}/people/${id}/stats`).catch(() => []),
  ]);
  if (!bio && !seasonStats) throw new Error('unbekannt');
  const club = team || String(seasonStats?.games?.at?.(-1)?.playerClubCode || '');
  const roster = club ? await rosterOf(season, club).catch(() => []) : [];
  const entry = (Array.isArray(roster) ? roster : []).find((p) => p?.person?.code === id) || null;
  let data = buildPlayerPage(id, season, bio, entry, seasonStats, careerRaw);
  const known = new Set((seasonStats?.games || []).map((x) => Number(x.game?.gameCode) || 0));
  // Nur Spiele nach dem letzten offiziellen (frühere ohne Eintrag hat der Spieler ausgelassen)
  const lastOfficial = utcMs(data.games.at(-1)?.utc);
  const finished = await finishedGames(season, data.team).catch(() => []);
  const miss = finished.filter((g) => !known.has(Number(g.gameCode)) && utcMs(g.utcDate) > lastOfficial).slice(-4);
  let checked = lastOfficial;
  const extra = [];
  for (const g of miss) {
    const box = await boxOf(season, Number(g.gameCode)).catch(() => null);
    if (!box || box.live || !box.teams.some((t) => t.players.length)) continue;
    checked = Math.max(checked, utcMs(g.utcDate));
    const ti = box.teams.findIndex((t) => t.players.some((p) => p.id === id));
    if (ti < 0) continue;
    const utc = String(g.utcDate || '');
    extra.push({ code: Number(g.gameCode), r: roundOf(g), utc, home: String(g.local?.club?.code || ''), away: String(g.road?.club?.code || ''),
      hs: Number(g.local?.score) || 0, as: Number(g.road?.score) || 0, team: box.teams[ti].code || data.team, p: box.teams[ti].players.find((p) => p.id === id) });
  }
  data = { ...mergeLatestGames(data, extra), checked };
  const allCodes = { games: [...(seasonStats?.games || []), ...extra.map((x) => ({ game: { gameCode: x.code, round: x.r } }))] };
  const [history, shots] = await Promise.all([
    historyOf(id, data.first, data.last, data.birth).catch(() => []),
    seasonShots(season, id, allCodes).catch(() => []),
    Promise.all(data.career.map(async (c) => { c.teamName = await clubName(c.team, season); })),
  ]);
  data.history = history; data.shots = shots;
  playerPages.set(key, { at: Date.now(), data });
  if (playerPages.size > 300) playerPages.delete(playerPages.keys().next().value);
  await videoCacheSet(`pl:${season}:${key}`, { at: Date.now(), data }).catch(() => {});
  return data;
}

const boxes = new Map();
async function boxOf(season, code) {
  const hit = boxes.get(code);
  if (hit && Date.now() - hit.at < (hit.data.live ? BOX_LIVE_MS : BOX_FINAL_MS)) return hit.data;
  const [raw, points, plays] = await Promise.all([
    getJson(`https://live.euroleague.net/api/Boxscore?gamecode=${code}&seasoncode=${season}`),
    getJson(`https://live.euroleague.net/api/Points?gamecode=${code}&seasoncode=${season}`).catch(() => null),
    getJson(`https://live.euroleague.net/api/PlaybyPlay?gamecode=${code}&seasoncode=${season}`).catch(() => null),
  ]);
  const box = buildBox(code, raw);
  const data = { ...box, shots: buildShots(points), flow: buildFlow(plays, box.live) };
  // Noch ohne Spieler (Spiel nicht begonnen): nur kurz merken
  boxes.set(code, { at: data.teams.some((t) => t.players.length) ? Date.now() : Date.now() - BOX_FINAL_MS + BOX_LIVE_MS, data });
  return data;
}

// ---------- Spannungs-Bewertung der beendeten Spiele („Spiel des Tages") ----------
// Aus dem Play-by-Play jedes Spiels (eine Abfrage, danach dauerhaft in el_fb_cache): Führungswechsel, Gleichstände,
// Comeback (grösster aufgeholter Rückstand des Siegers), später Krimi (Führungswechsel in den letzten 2 Min.),
// Verlängerung und knapper Endstand ergeben eine Punktzahl (höher = spannender) und einen kurzen Grund.
export function gameExcitement(pbp) {
  const flow = buildFlow(pbp, false);
  if (!flow || !flow.ev.length) return null;
  const end = flow.end, final = flow.ev.at(-1);
  const fa = final[1], fb = final[2], margin = Math.abs(fa - fb);
  const ot = Math.max(0, Math.round((end - 2400) / 300));
  const winSign = fa === fb ? 0 : fa > fb ? 1 : -1;
  let lc = 0, ties = 0, lateLc = 0, prevSign = 0, maxDeficit = 0;
  for (const [t, a, b] of flow.ev) {
    const d = a - b, sign = d > 0 ? 1 : d < 0 ? -1 : 0;
    if (sign !== 0 && prevSign !== 0 && sign !== prevSign) { lc++; if (t >= end - 120) lateLc++; }
    if (sign !== 0) prevSign = sign;
    if (d === 0 && a + b > 0) ties++;
    if (winSign !== 0) { const behind = -d * winSign; if (behind > maxDeficit) maxDeficit = behind; }
  }
  const score = Math.round(lc * 3 + ties * 1.5 + Math.max(0, 20 - margin) * 1.2 + ot * 25 + maxDeficit * 0.8 + lateLc * 6);
  let why = '';
  if (ot > 0) why = ot > 1 ? `${ot}× Verlängerung` : 'Verlängerung';
  else if (maxDeficit >= 12) why = `Comeback aus ${maxDeficit} Punkten Rückstand`;
  else if (lateLc > 0 && margin <= 4) why = 'Krimi bis zur Schlusssirene';
  else if (lc >= 8) why = `${lc} Führungswechsel`;
  else if (margin <= 3) why = 'Bis zum Schluss offen';
  return { score, why };
}
const EXC_BUDGET_MS = 10000, EXC_BATCH = 6;
let excMem = { season: '', at: 0, store: null };
async function exciteStore(season) {
  if (excMem.season === season && excMem.store && Date.now() - excMem.at < 30 * 1000) return excMem.store;
  const store = (await videoCacheGet(`el-excite:${season}`)) || { done: {}, score: {}, why: {} };
  excMem = { season, at: Date.now(), store };
  return store;
}
// Im Hintergrund die neuesten noch nicht bewerteten Spiele nachrechnen (begrenzt pro Aufruf), dauerhaft speichern
async function exciteBackfill(season) {
  const store = await exciteStore(season);
  const schedule = await loadSchedule(season);
  const todo = (schedule?.data || []).filter((g) => g.played && !store.done[g.gameCode])
    .sort((a, b) => String(b.utcDate || '').localeCompare(String(a.utcDate || '')));
  if (!todo.length) return;
  const stop = Date.now() + EXC_BUDGET_MS, before = Object.keys(store.done).length;
  for (let i = 0; i < todo.length && Date.now() < stop; i += EXC_BATCH) {
    const read = await Promise.all(todo.slice(i, i + EXC_BATCH).map(async (g) => {
      const old = Date.now() - Date.parse(`${String(g.utcDate || '').replace(' ', 'T')}Z`) > 3 * 3600 * 1000;
      try { return { code: g.gameCode, r: gameExcitement(await getJson(`https://live.euroleague.net/api/PlaybyPlay?gamecode=${g.gameCode}&seasoncode=${season}`)), old }; }
      catch { return { code: g.gameCode, r: null, old }; }
    }));
    for (const x of read) {
      if (x.r) { store.done[x.code] = 1; store.score[x.code] = x.r.score; if (x.r.why) store.why[x.code] = x.r.why; }
      else if (x.old) store.done[x.code] = 1; // altes Spiel ohne Play-by-Play: nicht erneut versuchen
    }
  }
  if (Object.keys(store.done).length !== before) { await videoCacheSet(`el-excite:${season}`, store); excMem = { season, at: Date.now(), store }; }
}


// Bankpunkte und Liga-Quoten: beendete Spiele ändern sich nicht mehr, darum wird jedes nur einmal gelesen und
// das Ergebnis in el_fb_cache gesammelt. Pro Abruf höchstens rund 12 Sekunden Arbeit, den Rest holt der nächste Abruf.
const EXTRAS_BUDGET_MS = 12000, EXTRAS_BATCH = 8;
async function extrasOf(season) {
  const key = `el-extras:${season}`;
  const store = (await videoCacheGet(key)) || { done: {}, bench: {}, zones: {} };
  const schedule = await loadSchedule(season);
  const todo = (schedule?.data || []).filter((g) => g.played && !store.done[g.gameCode]);
  const stop = Date.now() + EXTRAS_BUDGET_MS;
  const before = Object.keys(store.done).length;
  for (let i = 0; i < todo.length && Date.now() < stop; i += EXTRAS_BATCH) {
    const read = await Promise.all(todo.slice(i, i + EXTRAS_BATCH).map(async (g) => {
      try {
        const q = `gamecode=${g.gameCode}&seasoncode=${season}`;
        const [cmp, points] = await Promise.all([getJson(`https://live.euroleague.net/api/Comparison?${q}`), getJson(`https://live.euroleague.net/api/Points?${q}`)]);
        return cmp.PointsBenchA == null || cmp.PointsBenchB == null ? null : { g, cmp, shots: buildShots(points) };
      } catch { return null; }
    }));
    for (const r of read) {
      if (!r) continue;
      store.done[r.g.gameCode] = 1;
      for (const [club, side] of [[r.g.local?.club?.code, 'A'], [r.g.road?.club?.code, 'B']]) {
        const b = (store.bench[club] ||= [0, 0, 0]);
        b[0] += Number(r.cmp[`PointsBench${side}`]) || 0; b[1] += Number(r.cmp[`PointsStarters${side}`]) || 0; b[2]++;
      }
      for (const s of r.shots) {
        const z = shotZone(s.x, s.y, s.v);
        if (!z) continue;
        const c = (store.zones[z] ||= [0, 0]);
        c[1]++; if (s.m) c[0]++;
      }
    }
  }
  if (Object.keys(store.done).length !== before) await videoCacheSet(key, store);
  return { ...store, pending: (schedule?.data || []).filter((g) => g.played && !store.done[g.gameCode]).length };
}

let teamStats = { at: 0, season: '', data: null };
async function teamStatsOf(season) {
  if (teamStats.season === season && teamStats.data && Date.now() - teamStats.at < TEAMSTATS_MS) return teamStats.data;
  const url = (k) => `https://api-live.euroleague.net/v3/competitions/E/statistics/teams/${k}?seasonMode=Single&seasonCode=${season}&statisticMode=PerGame&limit=40`;
  const [trad, adv, oppTrad, oppAdv, extras] = await Promise.all([getJson(url('traditional')), getJson(url('advanced')), getJson(url('opponentsTraditional')), getJson(url('opponentsAdvanced')), extrasOf(season)]);
  const teams = buildTeamStats(trad, adv, oppTrad, oppAdv);
  for (const [code, t] of Object.entries(teams)) {
    const [bench, start, n] = extras.bench[code] || [0, 0, 0];
    if (n) Object.assign(t, { bench: r1(bench / n), start: r1(start / n), share: r1(bench / ((bench + start) || 1) * 100) });
  }
  const data = { updated: new Date().toISOString(), pending: extras.pending, teams, zones: extras.zones };
  // Solange Spiele fehlen, nicht merken: der nächste Abruf arbeitet weiter
  teamStats = { at: extras.pending ? 0 : Date.now(), season, data };
  return data;
}

async function getJson(url) {
  const res = await fetch(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

let schedule = { at: 0, season: '', data: null };
const lives = new Map();

async function loadSchedule(season) {
  if (schedule.season === season && schedule.data && Date.now() - schedule.at < SCHEDULE_MS) return schedule.data;
  const data = await getJson(`https://api-live.euroleague.net/v2/competitions/E/seasons/${season}/games`);
  schedule = { at: Date.now(), season, data };
  return data;
}

// Stand eines Spiels; TeamA ist die Heimmannschaft
async function liveOf(season, code) {
  const hit = lives.get(code);
  if (hit && Date.now() - hit.at < LIVE_MS) return hit.data;
  try {
    const h = await getJson(`https://live.euroleague.net/api/Header?gamecode=${code}&seasoncode=${season}`);
    const data = { live: h?.Live === true, hs: Number(h?.ScoreA) || 0, as: Number(h?.ScoreB) || 0,
      period: String(h?.Quarter ?? '').trim(), clock: String(h?.RemainingPartialTime ?? '').trim() };
    lives.set(code, { at: Date.now(), data });
    return data;
  } catch {
    // Einmal nicht erreichbar: den letzten Stand (bis 5 Min. alt) behalten, sonst spränge ein laufendes Spiel auf «nicht begonnen»
    return hit && Date.now() - hit.at < 5 * 60 * 1000 ? hit.data : null;
  }
}

// ---------- Videos (YouTube-Kanal der EuroLeague) ----------
const YT_UPLOADS = 'UUGr3nR_XH9r6E5b09ZJAT9w'; // Uploads-Liste des Kanals UCGr3nR_XH9r6E5b09ZJAT9w
const VIDEOS_MS = 30 * 60 * 1000;
const KIND_ORDER = { main: 0, last5: 1, player: 2, pre: 3, other: 4 };
// Wörter in Vereinsnamen, die mehrere Teams teilen oder in Titeln sonst vorkommen
const NAME_STOP = new Set(['basketball', 'basket', 'club', 'istanbul', 'belgrade', 'aviv', 'real']);
// Titel/Namen vergleichbar machen, mit Ziffern (für „R9“, „last 5“) und Leerzeichen an beiden Enden
const words = (s) => ` ${String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;

export function videoKind(title) {
  const t = words(title);
  if (/ (last|ultimi|ultimos) 5 /.test(t)) return 'last5';
  if (/ player highlights | highlights giocatore | jugador /.test(t)) return 'player';
  if (/ pregame | atmosphere | warm up /.test(t)) return 'pre';
  if (/ highlights /.test(t) && / r\d+ | round /.test(t)) return 'main';
  return 'other';
}

// ISO-8601-Dauer („PT8M27S“) → Sekunden
export function isoSeconds(s) {
  const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(s || ''));
  return m ? ((Number(m[1]) || 0) * 86400) + ((Number(m[2]) || 0) * 3600) + ((Number(m[3]) || 0) * 60) + (Number(m[4]) || 0) : 0;
}

// Videos ({ id, title, at: ms, d }) → { Spielcode: [Video] }. Ein Video gehört zu einem Spiel, wenn im Titel beide
// Teams vorkommen und es zwischen 6 Stunden vor und 6 Tagen nach dem Beginn erschien (bei zwei Duellen derselben
// Teams entscheidet das nähere). Kurzvideos (bis 60 s) bleiben weg.
export function matchVideos(videos, payload) {
  const tokens = {};
  for (const [code, t] of Object.entries(payload?.teams || {})) {
    tokens[code] = [...new Set(words(`${t.name} ${t.short}`).trim().split(' ').filter((w) => w.length >= 4 && !NAME_STOP.has(w)))];
  }
  const has = (title, code) => (tokens[code] || []).some((w) => title.includes(` ${w}`));
  const games = (payload?.games || []).map((g) => ({ ...g, at: Date.parse(g.utc) }));
  const out = {};
  for (const v of videos) {
    if (!v.id || v.d <= 60) continue;
    const title = words(v.title);
    let best = null;
    for (const g of games) {
      if (v.at < g.at - 6 * 3600e3 || v.at > g.at + 6 * 864e5) continue;
      if (!has(title, g.home) || !has(title, g.away)) continue;
      if (!best || Math.abs(v.at - g.at) < Math.abs(v.at - best.at)) best = g;
    }
    if (!best) continue;
    (out[best.code] ||= []).push({ id: v.id, t: v.title, k: videoKind(v.title), d: v.d, at: new Date(v.at).toISOString() });
  }
  return out;
}

// Neue Zuordnung in die gespeicherte einfügen (ein Video nur einmal), pro Spiel nach Art und Zeit sortiert
export function mergeVideos(old, add) {
  const games = { ...(old || {}) };
  for (const [code, list] of Object.entries(add || {})) {
    const byId = new Map((games[code] || []).map((v) => [v.id, v]));
    for (const v of list) byId.set(v.id, v);
    games[code] = [...byId.values()].sort((a, b) => (KIND_ORDER[a.k] ?? 9) - (KIND_ORDER[b.k] ?? 9) || a.at.localeCompare(b.at)).slice(0, 8);
  }
  return games;
}

async function ytGet(path, key) {
  // Der Schlüssel steht in der Adresse, und Netzfehler nennen die ganze Adresse: eigene Meldung statt der ursprünglichen
  const res = await fetch(`https://www.googleapis.com/youtube/v3/${path}&key=${encodeURIComponent(key)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => { throw new Error('YouTube nicht erreichbar'); });
  if (!res.ok) throw new Error(`YouTube ${res.status}`);
  return res.json();
}

const videoMem = new Map();
async function videoCacheGet(key) {
  if (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) {
    try {
      const r = await fetch(`${SUPABASE_URL}/rest/v1/el_fb_cache?key=eq.${encodeURIComponent(key)}&select=data`, { headers: serviceHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (r.ok) return (await r.json())[0]?.data || null;
    } catch { /* Tabelle fehlt: Arbeitsspeicher */ }
  }
  return videoMem.get(key) || null;
}
async function videoCacheSet(key, data) {
  videoMem.set(key, data);
  if (!Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) return;
  await fetch(`${SUPABASE_URL}/rest/v1/el_fb_cache?on_conflict=key`, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ key, data, at: new Date().toISOString() }), signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {});
}

let videoLoading = null;
// ---------- Podcasts (Leiste «Neu zum Hören» über den News) ----------
// apple = Nummer aus der Apple-Podcasts-Adresse (…/id1783605539). spotify (optional) = Show-Nummer aus open.spotify.com/show/…
const PODCASTS = [
  { id: 'elf', apple: '1783605539', name: 'EuroLeague & Friends', by: 'EuroLeague' },
  { id: 'urbonus', apple: '1575852310', name: 'URBONUS', by: 'BasketNews', spotify: '67Qozfzo6tbAg8KOppRSP9' },
  { id: 'fantasy', apple: '1718246437', name: 'Fantasy Challenge', by: 'EuroLeague', spotify: '0yyAMe3GurZaEZZiGX3F2R' },
  { id: 'bbde', apple: '1042941282', name: '#BasketballDeutschland', by: 'MagentaSport', spotify: '6zXZbwojTZCBdDVCG7VvTA' },
  { id: 'coast', apple: '1830461736', name: 'Coast To Coast', by: 'BasketNews' },
  // Nur auf YouTube und Spotify (kein Audio-Feed): öffentlicher YouTube-Kanal-Feed, ganze Folgen ohne Shorts; Abspielen in YouTube
  { id: 'euroins', yt: 'UC1xu2s58RjMNmOBRFyc_EDg', handle: 'EUROINSIDERS', name: 'EURO INSIDERS', by: 'YouTube', spotify: '1ECyd5p6VubjlbWOAzUsks' },
];
const podMem = new Map();
const xmlTxt = (s) => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, '')
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&quot;/g, '"').replace(/&apos;|&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&').trim();
const xmlTag = (s, tag) => { const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i').exec(s); return m ? xmlTxt(m[1]) : ''; };
const xmlAttr = (s, tag, attr) => { const m = new RegExp(`<${tag}\\s[^>]*${attr}="([^"]+)"`, 'i').exec(s); return m ? xmlTxt(m[1]) : ''; };
// Dauer «3125», «52:05» oder «1:02:05» → Sekunden
const podDur = (s) => { const p = String(s || '').split(':').map(Number); return p.some((x) => !Number.isFinite(x)) ? 0 : p.reduce((a, b) => a * 60 + b, 0); };
// YouTube-Kanal: Feed youtube.com/feeds/videos.xml (offiziell, ohne Schlüssel, die 15 neusten Videos). Kurze Clips (/shorts/) weg.
async function ytShow(pc, now) {
  const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${pc.yt}`, { headers: { accept: 'application/atom+xml, application/xml' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  const items = (xml.match(/<entry>[\s\S]*?<\/entry>/gi) || []).map((it) => ({
    title: xmlTag(it, 'title'), at: Date.parse(xmlTag(it, 'published')) || 0, url: xmlAttr(it, 'link', 'href'), vid: xmlTag(it, 'yt:videoId') }))
    .filter((e) => e.title && /^https:\/\/www\.youtube\.com\/watch\?v=[\w-]{6,20}$/.test(e.url) && /^[\w-]{6,20}$/.test(e.vid)).sort((a, b) => b.at - a.at);
  const eps = items.slice(0, 4).map((e) => ({ title: e.title, at: e.at ? new Date(e.at).toISOString() : '', dur: 0, audio: '', url: e.url, yt: true }));
  const data = { id: pc.id, name: pc.name, by: pc.by, yt: true, art: items[0] ? `https://i.ytimg.com/vi/${items[0].vid}/hqdefault.jpg` : '',
    link: `https://www.youtube.com/@${pc.handle}`, spotify: `https://open.spotify.com/show/${pc.spotify}`, ep: eps[0] || null, eps };
  podMem.set(pc.id, { at: now, data });
  return data;
}
async function podShow(pc, now) {
  const hit = podMem.get(pc.id);
  if (hit && now - hit.at < 60 * 60 * 1000) return hit.data;
  if (pc.yt) return ytShow(pc, now);
  let meta = hit?.meta;
  if (!meta || now - hit.metaAt > 24 * 3600 * 1000) {
    const r = await getJson(`https://itunes.apple.com/lookup?id=${pc.apple}&entity=podcast`);
    const x = r?.results?.[0] || {};
    meta = { feed: String(x.feedUrl || ''), art: String(x.artworkUrl600 || x.artworkUrl100 || ''), link: String(x.collectionViewUrl || '').split('?')[0] };
  }
  if (!/^https:\/\//.test(meta.feed)) throw new Error('kein Feed');
  const res = await fetch(meta.feed, { headers: { accept: 'application/rss+xml, application/xml, text/xml' }, signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const xml = await res.text();
  // Neuste Folge mit Audiodatei (Feeds sind fast immer neu → alt, zur Sicherheit nach Datum)
  const items = (xml.match(/<item[\s>][\s\S]*?<\/item>/gi) || []).slice(0, 15).map((it) => ({
    title: xmlTag(it, 'title'), at: Date.parse(xmlTag(it, 'pubDate')) || 0, dur: podDur(xmlTag(it, 'itunes:duration')),
    audio: xmlAttr(it, 'enclosure', 'url'), url: xmlTag(it, 'link'), img: xmlAttr(it, 'itunes:image', 'href') }))
    .filter((e) => e.title && /^https:\/\//.test(e.audio)).sort((a, b) => b.at - a.at);
  const epOf = (e) => ({ title: e.title, at: e.at ? new Date(e.at).toISOString() : '', dur: e.dur, audio: e.audio, url: /^https:\/\//.test(e.url) ? e.url : '' });
  const eps = items.slice(0, 4).map(epOf);
  const data = { id: pc.id, name: pc.name, by: pc.by, art: meta.art, link: meta.link,
    spotify: pc.spotify ? `https://open.spotify.com/show/${pc.spotify}` : `https://open.spotify.com/search/${encodeURIComponent(pc.name)}`,
    ep: eps[0] || null, eps };
  podMem.set(pc.id, { at: now, data, meta, metaAt: hit?.meta === meta ? hit.metaAt : now });
  return data;
}
async function podcastsOf(now) {
  const t = now.getTime();
  const shows = await Promise.all(PODCASTS.map((pc) => podShow(pc, t).catch(() => podMem.get(pc.id)?.data || null)));
  return { updated: new Date().toISOString(), shows: shows.filter((s) => s?.ep) };
}

async function videosOf(season, now) {
  const key = Deno.env.get('YOUTUBE_KEY') || '';
  if (!key) return { updated: now.toISOString(), games: {} };
  const ck = `el-videos:${season}`;
  const stored = await videoCacheGet(ck);
  if (stored && Date.now() - Date.parse(stored.updated) < VIDEOS_MS) return stored;
  // Gleichzeitige Aufrufe teilen sich einen Abruf
  videoLoading ||= (async () => {
    try {
      // Neuste Uploads zuerst; weiterblättern, bis ein schon bekanntes Video kommt (seen = jüngster Upload beim letzten
      // Abruf), höchstens 4 Seiten = 200 Uploads (rund zwei Wochen). So fehlt auch nach Tagen ohne Aufruf nichts.
      const seen = Date.parse(stored?.seen || '') || 0;
      const uploadAt = (it) => Date.parse(it.contentDetails?.videoPublishedAt || it.snippet?.publishedAt || '') || 0;
      const items = [];
      let token = '';
      for (let i = 0; i < 4; i++) {
        const d = await ytGet(`playlistItems?part=contentDetails,snippet&maxResults=50&playlistId=${YT_UPLOADS}${token ? `&pageToken=${token}` : ''}`, key);
        const page = d.items || [];
        items.push(...page.filter((it) => uploadAt(it) > seen));
        token = d.nextPageToken || '';
        if (!token || page.some((it) => uploadAt(it) <= seen)) break;
      }
      const ids = items.map((it) => it.contentDetails?.videoId).filter(Boolean);
      const dur = new Map();
      for (let i = 0; i < ids.length; i += 50) {
        const d = await ytGet(`videos?part=contentDetails&id=${ids.slice(i, i + 50).join(',')}`, key);
        for (const v of d.items || []) dur.set(v.id, isoSeconds(v.contentDetails?.duration));
      }
      const videos = items.map((it) => ({ id: it.contentDetails?.videoId, title: String(it.snippet?.title || ''),
        at: Date.parse(it.contentDetails?.videoPublishedAt || it.snippet?.publishedAt || ''), d: dur.get(it.contentDetails?.videoId) || 0 }))
        .filter((v) => v.id && Number.isFinite(v.at));
      const payload = await buildPayload(await loadSchedule(season), now, async () => null);
      const newest = Math.max(seen, ...videos.map((v) => v.at));
      const data = { updated: new Date().toISOString(), seen: newest ? new Date(newest).toISOString() : '', games: mergeVideos(stored?.games, matchVideos(videos, payload)) };
      await videoCacheSet(ck, data);
      return data;
    } catch (err) {
      if (stored) return stored;
      throw err;
    } finally {
      videoLoading = null;
    }
  })();
  return videoLoading;
}

// Nur die eigene Seite (und zum Testen localhost) darf die Antwort lesen
function corsFor(req) {
  const origin = req.headers.get('origin') || '';
  const ok = ALLOWED_ORIGINS.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return ok ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'apikey, authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', Vary: 'Origin' } : { Vary: 'Origin' };
}

// Gleich lang vergleichen (kein Rückschluss aus der Antwortzeit auf richtige/falsche Zeichen)
function sameString(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Sperren gegen Durchprobieren. Jeder Versuch wird VOR der Prüfung atomar gezählt (SQL-Funktion el_fb_incr) und nach einem richtigen
// Versuch zurückgesetzt. Früher wurde erst nach einem Fehlversuch gezählt: viele gleichzeitige Anfragen kamen so an der Sperre vorbei.
async function countTry(k, lim) {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/rpc/el_fb_incr`, { method: 'POST', headers: serviceHeaders(), body: JSON.stringify({ k, lim }), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`zähler ${r.status}`); // im Zweifel nicht prüfen statt ungezählt prüfen
  return (await r.json()) === true;
}
const bucket = (ms) => Math.floor(Date.now() / ms);
// Adresse des Aufrufers: zuerst die von Cloudflare gesetzte Kopfzeile, x-forwarded-for kann der Aufrufer selbst mitschicken.
// Gespeichert wird nur eine Prüfsumme
async function ipHash(req) {
  const ip = String(req.headers.get('cf-connecting-ip') || req.headers.get('x-real-ip') || req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || 'unbekannt';
  return (await sha256Hex(`gate:${ip}`)).slice(0, 24);
}
// Anfrageinhalt lesen, höchstens 64 KB
async function readJson(req) {
  const t = await req.text();
  if (t.length > 64 * 1024) throw new Error('zu gross');
  return JSON.parse(t);
}
// Zugang: 10 Versuche pro Adresse in 15 Min., dazu höchstens 300 pro Tag über alle Adressen (gegen wechselnde Adressen)
const GATE_TRIES = 10, GATE_DAY = 300, TRY_MS = 15 * 60 * 1000;
async function handleGate(body, cors, req) {
  const headers = { ...cors, 'Content-Type': 'application/json' };
  const gateKey = Deno.env.get('GATE_KEY') || '';
  const gateCode = Deno.env.get('GATE_CODE') || '';
  const key = String(body?.key ?? '');
  const code = String(body?.code ?? '');
  const fk = `gatetry:${await ipHash(req)}:${bucket(TRY_MS)}`;
  let free;
  try { free = await countTry(fk, GATE_TRIES) && await countTry(`gateall:${bucket(864e5)}`, GATE_DAY); }
  catch { return new Response(JSON.stringify({ ok: false }), { status: 502, headers }); }
  if (!free) return new Response(JSON.stringify({ ok: false, locked: true }), { status: 429, headers });
  const ok = Boolean(gateKey) && Boolean(gateCode) && sameString(key, gateKey) && sameString(code, gateCode);
  if (ok) await videoCacheSet(fk, 0).catch(() => {});
  return new Response(JSON.stringify({ ok }), { status: ok ? 200 : 401, headers });
}

// ---------- Profile (Name + PIN, geräteübergreifende Lieblingsteams) ----------
const SUPABASE_URL = 'https://vbipkljatgandplwould.supabase.co';
const PROFILES_URL = `${SUPABASE_URL}/rest/v1/el_profiles`;
const TEAM_CODE_RE = /^[A-Z]{2,4}$/;

async function sha256Hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function serviceHeaders() {
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
  return { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
}

function cleanFavorites(favorites) {
  if (!Array.isArray(favorites)) return [];
  return [...new Set(favorites.map((f) => String(f || '').trim().toUpperCase()).filter((f) => TEAM_CODE_RE.test(f)))].slice(0, 14);
}

// Fussball-Lieblingsteams: genaue Teamnamen (Spalte fb_favorites, jsonb; null = noch nie gespeichert)
function cleanFbFavorites(list) {
  if (!Array.isArray(list)) return [];
  return [...new Set(list.map((n) => String(n || '').trim().slice(0, 60)).filter(Boolean))].slice(0, 40);
}

// Stand von «Mein Sport» (Spalte ms_state, jsonb): gesehene Resultate, Beginn der Zählung, Spoilerschutz
function cleanMsState(v) {
  const seen = Array.isArray(v?.seen) ? [...new Set(v.seen.map((k) => String(k || '').slice(0, 60)).filter(Boolean))].slice(-300) : [];
  const since = Number(v?.since);
  // ch: Schweizer Basketball-Teams (Mein Sport, Seiten basketball/sbl/ und basketball/2liga/), z. B. „h2l:h2l-bc-arlesheim-2“
  const ch = Array.isArray(v?.ch) ? [...new Set(v.ch.map((k) => String(k || '')).filter((k) => /^(sbl|h2l):[\w-]{1,60}$/.test(k)))].slice(0, 20) : undefined;
  return { seen, since: Number.isFinite(since) && since > 0 ? since : Date.now(), spoiler: v?.spoiler !== false, ...(ch ? { ch } : {}) };
}
async function findProfile(key) {
  // select=* statt fester Spalten: funktioniert auch, solange die Spalte fb_favorites noch nicht angelegt ist
  const res = await fetch(`${PROFILES_URL}?key=eq.${encodeURIComponent(key)}&select=*`, { headers: serviceHeaders() });
  if (!res.ok) throw new Error(`profiles ${res.status}`);
  const rows = await res.json();
  return rows[0] || null;
}

// Kommt die Anfrage von einem freigeschalteten Gerät? Die App schickt den Zugangsschlüssel aus dem geheimen Link mit (body.gate)
const trusted = (body) => { const k = Deno.env.get('GATE_KEY') || ''; return Boolean(k) && sameString(String(body?.gate ?? ''), k); };
// PIN prüfen (Zählung wie oben, die Funktion fussball zählt im selben Eintrag mit). Freigeschaltete Geräte: 10 Versuche in 15 Min.
// Alle anderen: 5 pro Tag, in einem eigenen Zähler – Fremde können so weder PINs durchprobieren noch jemanden aussperren.
// → '' (richtig), 'pin' (falsch), 'gesperrt' oder 'unbekannt' (nur für freigeschaltete Geräte, sonst liessen sich Namen erraten)
async function pinGuard(key, pin, row, inside) {
  const k = inside ? `pintry:in:${key}:${bucket(TRY_MS)}` : `pintry:ext:${key}:${bucket(864e5)}`;
  if (!(await countTry(k, inside ? 10 : 5))) return 'gesperrt';
  // Ohne Profil gleich lang rechnen, sonst verrät die Antwortzeit, ob es den Namen gibt
  if (!row) { await pinHash(pin, key); return inside ? 'unbekannt' : 'pin'; }
  if (!(await pinOk(pin, key, row.pin_hash))) return 'pin';
  await videoCacheSet(k, 0).catch(() => {});
  if (!row.pin_hash.startsWith('p2$')) await patchProfile(key, { pin_hash: await pinHash(pin, key) }).catch(() => {});
  return '';
}

// ---------- PIN-Prüfsumme und Anmelde-Token (gleich in den Funktionen euroleague und fussball) ----------
// PIN: PBKDF2 mit Zufallswert («p2$<Runden>$<Zufallswert>$<Prüfsumme>»), absichtlich langsam. Ältere Profile haben noch SHA-256;
// sie werden bei der nächsten richtigen Anmeldung umgestellt.
const PIN_ROUNDS = 200000;
const b64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function pinHash(pin, key, salt = b64(crypto.getRandomValues(new Uint8Array(16))), rounds = PIN_ROUNDS) {
  const k = await crypto.subtle.importKey('raw', new TextEncoder().encode(`${pin}:${key}`), 'PBKDF2', false, ['deriveBits']);
  return `p2$${rounds}$${salt}$${b64(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: rounds }, k, 256))}`;
}
async function pinOk(pin, key, stored) {
  const [v, rounds, salt] = String(stored || '').split('$');
  if (v === 'p2') return sameString(await pinHash(pin, key, salt, Number(rounds)), stored);
  return sameString(await sha256Hex(`${pin}:${key}`), String(stored || ''));
}
// Token: 32 Zufallsbytes pro Gerät, in der Tabelle el_sessions nur als SHA-256. 180 Tage unbenutzt = abgelaufen.
const SESSIONS_URL = `${SUPABASE_URL}/rest/v1/el_sessions`, SESSION_MS = 180 * 864e5, TOKEN_RE = /^[\w-]{43}$/;
// → { hash, key } oder null (unbekannt, abgelaufen, abgemeldet). Datenbankfehler werfen: das Gerät darf dadurch nicht abgemeldet wirken
async function sessionOf(token) {
  if (!TOKEN_RE.test(String(token || ''))) return null;
  const hash = await sha256Hex(token);
  const r = await fetch(`${SESSIONS_URL}?token_hash=eq.${hash}&select=profile_key,last_used`, { headers: serviceHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`sessions ${r.status}`);
  const row = (await r.json())[0];
  if (!row) return null;
  const idle = Date.now() - Date.parse(row.last_used);
  if (idle > SESSION_MS) return null;
  if (idle > 6 * 3600e3) await fetch(`${SESSIONS_URL}?token_hash=eq.${hash}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ last_used: new Date().toISOString() }), signal: AbortSignal.timeout(TIMEOUT_MS) }).catch(() => {});
  return { hash, key: row.profile_key };
}
async function patchProfile(key, data) {
  const r = await fetch(`${PROFILES_URL}?key=eq.${encodeURIComponent(key)}`, { method: 'PATCH', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify({ ...data, updated_at: new Date().toISOString() }), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`profil ${r.status}`);
}
const listSessions = async (key) => {
  const r = await fetch(`${SESSIONS_URL}?profile_key=eq.${encodeURIComponent(key)}&select=token_hash,device,created_at,last_used&order=last_used.desc`, { headers: serviceHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`sessions ${r.status}`);
  return r.json();
};
const dropSession = async (hash) => {
  const r = await fetch(`${SESSIONS_URL}?token_hash=eq.${hash}`, { method: 'DELETE', headers: serviceHeaders(), signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`sessions ${r.status}`);
};
// Neues Gerät anmelden; höchstens 20 pro Profil, das am längsten unbenutzte fällt weg. Fehlt die Tabelle noch (el_sessions.sql nicht
// ausgeführt), kommt '' zurück und die App bleibt bei Name + PIN
async function newSession(key, device) {
  try {
    const token = b64(crypto.getRandomValues(new Uint8Array(32)));
    const r = await fetch(SESSIONS_URL, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'return=minimal' },
      body: JSON.stringify({ token_hash: await sha256Hex(token), profile_key: key, device: String(device || '').replace(/[^\p{L}\p{N} .,()-]/gu, '').slice(0, 40) }), signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return '';
    for (const x of (await listSessions(key)).slice(20)) await dropSession(x.token_hash);
    return token;
  } catch { return ''; }
}
// Zu leicht zu erraten: lauter gleiche Ziffern oder auf-/absteigende Reihe
export const pinWeak = (p) => /^(\d)\1+$/.test(p) || '01234567890123456789'.includes(p) || '98765432109876543210'.includes(p);
// Ältere App-Versionen schicken beim Speichern noch Name + PIN statt des Tokens: bis zu diesem Tag erlaubt
const PIN_DIRECT_UNTIL = Date.parse('2027-02-01T00:00:00Z');

// Anfragen: { kind, token } bzw. { kind, name, pin, gate }. Mit session: true gibt es bei Anmeldung und Neuanlage ein Token zurück.
async function handleProfile(body, cors) {
  const headers = { ...cors, 'Content-Type': 'application/json' };
  const out = (data, status = 200) => new Response(JSON.stringify(data), { status, headers });
  const fail = (error, status) => out({ ok: false, error }, status);
  if (!Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')) return fail('nicht eingerichtet', 500);
  const view = (row) => ({ ok: true, name: row.name, favorites: row.favorites || [], fbFavorites: Array.isArray(row.fb_favorites) ? row.fb_favorites : null, msState: row.ms_state || null });
  const pin = String(body?.pin ?? '').trim();
  try {
    let key, row, ses = null;
    if (body.token != null) {
      ses = await sessionOf(body.token);
      if (!ses) return fail('abgemeldet', 401);
      key = ses.key;
    } else {
      const name = String(body?.name ?? '').trim().slice(0, 40);
      key = name.toLowerCase();
      if (!key || !/^\d{4,8}$/.test(pin)) return fail('ungültig', 400);
      const inside = trusted(body);
      if (body.kind === 'profile-create') {
        if (body.session && pin.length < 6) return fail('kurz', 400);
        if (body.session && pinWeak(pin)) return fail('einfach', 400);
        // Neue Profile: höchstens 20 pro Tag, ohne Zugangsschlüssel 3 (sonst liesse sich die Tabelle von aussen füllen)
        if (!(await countTry(`newprofil:${inside ? 'in' : 'ext'}:${bucket(864e5)}`, inside ? 20 : 3))) return fail('gesperrt', 429);
        if (await findProfile(key)) return fail('vergeben', 409);
        const favorites = cleanFavorites(body.favorites);
        const res = await fetch(PROFILES_URL, { method: 'POST', headers: { ...serviceHeaders(), Prefer: 'return=minimal' }, body: JSON.stringify([{ key, name, pin_hash: await pinHash(pin, key), favorites }]) });
        if (!res.ok) throw new Error(`create ${res.status}`);
        const token = body.session ? await newSession(key, body.device) : '';
        return out({ ok: true, name, favorites, ...(token ? { token } : {}) });
      }
      if (body.kind !== 'profile-login' && Date.now() > PIN_DIRECT_UNTIL) return fail('veraltet', 401);
      row = await findProfile(key);
      const bad = await pinGuard(key, pin, row, inside);
      if (bad) return fail(bad, bad === 'gesperrt' ? 429 : bad === 'unbekannt' ? 404 : 401);
      if (body.kind === 'profile-login') {
        const token = body.session ? await newSession(key, body.device) : '';
        return out({ ...view(row), ...(token ? { token } : {}) });
      }
    }
    switch (body.kind) {
      case 'profile-save': { const favorites = cleanFavorites(body.favorites); await patchProfile(key, { favorites }); return out({ ok: true, favorites }); }
      case 'profile-fbsave': { const fb_favorites = cleanFbFavorites(body.fbFavorites); await patchProfile(key, { fb_favorites }); return out({ ok: true, fbFavorites: fb_favorites }); }
      case 'profile-mssave': await patchProfile(key, { ms_state: cleanMsState(body.msState) }); return out({ ok: true });
    }
    if (!ses) return fail('unbekannte Aktion', 400);
    switch (body.kind) {
      case 'profile-get': { row = await findProfile(key); return row ? out(view(row)) : fail('abgemeldet', 401); }
      case 'profile-logout': await dropSession(ses.hash); return out({ ok: true });
      case 'profile-devices':
        return out({ ok: true, devices: (await listSessions(key)).map((x) => ({ id: x.token_hash.slice(0, 16), device: x.device, since: x.created_at, used: x.last_used, me: x.token_hash === ses.hash })) });
      case 'profile-device-del': {
        const x = (await listSessions(key)).find((d) => d.token_hash.slice(0, 16) === String(body.id || ''));
        if (x) await dropSession(x.token_hash);
        return out({ ok: true });
      }
      case 'profile-pin': {
        // Neue PIN: alte PIN nötig (sonst könnte jemand mit einem fremden, offenen Handy das Profil übernehmen); andere Geräte abmelden
        const next = String(body.newPin ?? '').trim();
        if (!/^\d{6,8}$/.test(next)) return fail('kurz', 400);
        if (pinWeak(next)) return fail('einfach', 400);
        const bad = await pinGuard(key, pin, await findProfile(key), true);
        if (bad) return fail(bad, bad === 'gesperrt' ? 429 : 401);
        await patchProfile(key, { pin_hash: await pinHash(next, key) });
        for (const x of await listSessions(key)) if (x.token_hash !== ses.hash) await dropSession(x.token_hash);
        // Mitteilungen von Geräten aus der Zeit vor dem Token (die App meldet dieses Gerät danach selbst wieder an)
        await fetch(`${SUPABASE_URL}/rest/v1/el_fb_push?profile_key=eq.${encodeURIComponent(key)}&session=is.null`, { method: 'DELETE', headers: serviceHeaders() }).catch(() => {});
        return out({ ok: true });
      }
    }
    return fail('unbekannte Aktion', 400);
  } catch (e) {
    console.error('profil', String(e?.message || e));
    return fail('serverfehler', 502);
  }
}

// Versionsangabe für den Abgleich mit dem Repository: bei jeder Änderung dieser Funktion erhöhen. Abruf: ?version=1
const FN_VERSION = '2026-12-30t';
async function handle(req) {
  const cors = corsFor(req);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method === 'POST') {
    let body;
    try { body = await readJson(req); } catch { return new Response(JSON.stringify({ ok: false }), { status: 400, headers: { ...cors, 'Content-Type': 'application/json' } }); }
    if (body && typeof body.kind === 'string' && body.kind.startsWith('profile-')) return handleProfile(body, cors);
    return handleGate(body, cors, req);
  }
  if (req.method !== 'GET') return new Response(JSON.stringify({ error: 'nur GET oder POST' }), { status: 405, headers: { ...cors, 'Content-Type': 'application/json' } });
  const now = new Date();
  const season = seasonCode(now);
  const params = new URL(req.url).searchParams;
  if (params.has('version')) return new Response(JSON.stringify({ fn: 'euroleague', version: FN_VERSION }), { headers: { ...cors, 'Content-Type': 'application/json' } });
  if (params.has('players')) {
    const headers = { ...cors, 'Content-Type': 'application/json' };
    try {
      return new Response(JSON.stringify(await playersOf(season)), { headers: { ...headers, 'Cache-Control': 'public, max-age=600' } });
    } catch {
      return new Response(JSON.stringify({ error: 'Die Spielerstatistik ist gerade nicht erreichbar.' }), { status: 502, headers });
    }
  }
  if (params.has('teamstats')) {
    const headers = { ...cors, 'Content-Type': 'application/json' };
    try {
      const d = await teamStatsOf(season);
      return new Response(JSON.stringify(d), { headers: { ...headers, 'Cache-Control': `public, max-age=${d.pending ? 5 : 600}` } });
    } catch {
      return new Response(JSON.stringify({ error: 'Die Teamwerte sind gerade nicht erreichbar.' }), { status: 502, headers });
    }
  }
  if (params.has('podcasts')) {
    const headers = { ...cors, 'Content-Type': 'application/json' };
    try {
      return new Response(JSON.stringify(await podcastsOf(now)), { headers: { ...headers, 'Cache-Control': 'public, max-age=900' } });
    } catch {
      return new Response(JSON.stringify({ error: 'Die Podcasts sind gerade nicht erreichbar.' }), { status: 502, headers });
    }
  }
  if (params.has('videos')) {
    const headers = { ...cors, 'Content-Type': 'application/json' };
    try {
      return new Response(JSON.stringify(await videosOf(season, now)), { headers: { ...headers, 'Cache-Control': 'public, max-age=600' } });
    } catch {
      return new Response(JSON.stringify({ error: 'Die Videos sind gerade nicht erreichbar.' }), { status: 502, headers });
    }
  }
  if (params.has('facts')) {
    const headers = { ...cors, 'Content-Type': 'application/json' };
    try {
      return new Response(JSON.stringify(await factsOf(season)), { headers: { ...headers, 'Cache-Control': 'public, max-age=3600' } });
    } catch {
      return new Response(JSON.stringify({ error: 'Die Statistiken sind gerade nicht erreichbar.' }), { status: 502, headers });
    }
  }
  const player = params.get('player');
  if (player != null) {
    const headers = { ...cors, 'Content-Type': 'application/json' };
    const team = String(params.get('team') || '').toUpperCase();
    if (!/^\d{3,8}$/.test(player) || (team && !TEAM_CODE_RE.test(team))) return new Response(JSON.stringify({ error: 'ungültiger Spieler' }), { status: 400, headers });
    try {
      return new Response(JSON.stringify(await playerOf(season, player, team)), { headers: { ...headers, 'Cache-Control': 'public, max-age=600' } });
    } catch {
      return new Response(JSON.stringify({ error: 'Die Spielerdaten sind gerade nicht erreichbar.' }), { status: 502, headers });
    }
  }
  const game = params.get('game');
  if (game != null) {
    const code = Number(game);
    const headers = { ...cors, 'Content-Type': 'application/json' };
    if (!Number.isInteger(code) || code < 1 || code > 999) return new Response(JSON.stringify({ error: 'ungültiges Spiel' }), { status: 400, headers });
    try {
      const box = await boxOf(season, code);
      return new Response(JSON.stringify(box), { headers: { ...headers, 'Cache-Control': `public, max-age=${box.live ? 20 : 300}` } });
    } catch {
      return new Response(JSON.stringify({ error: 'Der Spielbericht ist gerade nicht erreichbar.' }), { status: 502, headers });
    }
  }
  let data;
  try {
    data = await loadSchedule(season);
  } catch {
    return new Response(JSON.stringify({ error: 'Die EuroLeague antwortet nicht.' }), { status: 502, headers: { ...cors, 'Content-Type': 'application/json' } });
  }
  const payload = await buildPayload(data, now, (code) => liveOf(season, code));
  payload.season = season;
  // Spannungs-Bewertung fürs „Spiel des Tages": nur aus dem Speicher (schnell), Nachrechnen läuft im Hintergrund
  try {
    const store = await exciteStore(season);
    payload.games = payload.games.map((g) => (store.score[g.code] != null ? { ...g, exc: store.score[g.code], excWhy: store.why[g.code] || '' } : g));
    const bf = exciteBackfill(season).catch(() => {});
    if (globalThis.EdgeRuntime?.waitUntil) globalThis.EdgeRuntime.waitUntil(bf);
  } catch { /* ohne Bewertung weiter */ }
  // Kurz zwischenspeichern lassen: mehrere Geräte holen in derselben halben Minute dieselbe Antwort
  return new Response(JSON.stringify(payload), { headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=20' } });
}

// Nur auf dem Server starten – im Browser (Test) wird nur buildPayload gebraucht
if (typeof Deno !== 'undefined') Deno.serve(handle);
