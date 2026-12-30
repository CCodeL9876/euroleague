// Tests für die reinen Funktionen der Supabase-Funktionen (ohne Netz, ohne Datenbank).
// Auf dem Mac ohne Installation:
//   /System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc -m supabase/functions/tests.mjs
// oder mit Deno: deno run supabase/functions/tests.mjs
import { fplSame, elDetect, elMessage, mapOldb, parseFootballCareer, goalCurrentRows, goalStatMap, tableGap, teamScore, pickMatch } from './fussball/index.ts';
import { buildPayload, gameExcitement, parseCollege, mergeLatestGames, pinWeak } from './euroleague/index.ts';

const out = globalThis.print || console.log;
let failed = 0, passed = 0;
const eq = (name, got, want) => {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (ok) passed++; else { failed++; out(`FEHLER ${name}\n  erhalten: ${JSON.stringify(got)}\n  erwartet: ${JSON.stringify(want)}`); }
};

// --- Fussball: dasselbe Spiel in zwei Quellen (falsche Resultate bei «City», «Real» …) ---
{
  const at = '2026-12-19T12:30:00Z', L = (...x) => x.map(([h, a]) => ({ h, a, utc: at })), get = (x) => ({ h: x.h, a: x.a, at: Date.parse(x.utc) });
  const find = (h, a, list) => { const r = pickMatch({ h, a, utc: at }, list, get, 20 * 60 * 1000); return r ? `${r.h}-${r.a}` : null; };
  const efl = L(['Bristol City', 'Cardiff City'], ['Swansea', 'Preston'], ['Lincoln City', 'West Brom'], ['West Ham', 'Norwich']);
  eq('pickMatch Swansea City', find('Swansea City', 'Preston North End', efl), 'Swansea-Preston');
  eq('pickMatch Cardiff', find('Bristol City', 'Cardiff City', efl), 'Bristol City-Cardiff City');
  eq('pickMatch City fehlt in der Liste', find('Stoke City', 'Hull City', efl), null);
  eq('pickMatch West Ham', find('West Ham United', 'Norwich City', efl), 'West Ham-Norwich');
  eq('pickMatch West Bromwich', find('Lincoln City', 'West Bromwich Albion', efl), 'Lincoln City-West Brom');
  const cl = L(['Manchester United', 'Bayer Leverkusen'], ['Manchester City', 'Napoli'], ['Real Betis', 'Lille'], ['Real Madrid', 'PSV Eindhoven'], ['Inter', 'Atletico Madrid'], ['Como', 'AEK Athens'], ['Bodo/Glimt', 'LASK'], ['Bayern Munich', 'Slavia Prague'], ['Borussia Dortmund', 'Arsenal'], ['Borussia Monchengladbach', 'Mainz 05']);
  eq('pickMatch Man City', find('Manchester City', 'SSC Napoli', cl), 'Manchester City-Napoli');
  eq('pickMatch Man United', find('Manchester United', 'Bayer 04 Leverkusen', cl), 'Manchester United-Bayer Leverkusen');
  eq('pickMatch Real Madrid', find('Real Madrid', 'PSV', cl), 'Real Madrid-PSV Eindhoven');
  eq('pickMatch Inter', find('FC Internazionale Milano', 'Atlético Madrid', cl), 'Inter-Atletico Madrid');
  eq('pickMatch Como/AEK', find('Como 1907', 'PAE AEK', cl), 'Como-AEK Athens');
  eq('pickMatch Bodø', find('FK Bodø/Glimt', 'LASK Linz', cl), 'Bodo/Glimt-LASK');
  eq('pickMatch Bayern', find('FC Bayern München', 'SK Slavia Praha', cl), 'Bayern Munich-Slavia Prague');
  eq('pickMatch Gladbach', find('Borussia Mönchengladbach', '1. FSV Mainz 05', cl), 'Borussia Monchengladbach-Mainz 05');
  eq('pickMatch Real Sociedad fehlt', find('Real Sociedad', 'Getafe', cl), null);
  eq('teamScore City/United', teamScore('Manchester City', 'Manchester United'), 0);
}

// --- PIN: zu leicht zu erraten ---
eq('pinWeak', ['111111', '123456', '987654', '890123', '482915', '112233'].map(pinWeak), [true, true, true, true, false, false]);

// --- EuroLeague: beendetes Spiel vor Rundenabschluss im Spielerprofil ---
{
  const base = { avg: { gp: 2, gs: 1, min: 20, pts: 10, reb: 4, oreb: 1, ast: 2, stl: 1, tov: 2, blk: 0, fd: 3, pir: 12, pm: 2, fg2: [3, 6], fg3: [1, 3], ft: [1, 2], fga: 9, fta: 2, fg2p: 50, fg3p: 33.3, ftp: 50 },
    games: [{ utc: '2026-11-10T19:00:00', pts: 8 }, { utc: '2026-11-17T19:00:00', pts: 12 }] };
  const p = { min: '30:00', start: true, pts: 22, reb: 7, oreb: 2, ast: 5, stl: 2, tov: 1, blk: 1, pir: 27, pm: 9, fg2: [6, 9], fg3: [2, 4], ft: [4, 4] };
  const out = mergeLatestGames(base, [{ r: 12, utc: '2026-11-24T19:00:00', home: 'PAN', away: 'OLY', hs: 88, as: 80, team: 'PAN', p }]);
  eq('mergeLatest Spiele', out.avg.gp, 3);
  eq('mergeLatest Punkte', out.avg.pts, 14);
  eq('mergeLatest Minuten', out.avg.min, 23.3);
  eq('mergeLatest Startformation', out.avg.gs, 2);
  eq('mergeLatest Zeile vorläufig', [out.games.length, out.games.at(-1).prov, out.games.at(-1).pts], [3, true, 22]);
  eq('mergeLatest ohne Einsatz', mergeLatestGames(base, [{ r: 12, utc: 'x', p: { ...p, min: '' } }]).avg.gp, 2);
}

// --- EuroLeague: College aus der Wikipedia-Infobox ---
eq('parseCollege nowrap-Liste', parseCollege("| high_school = [[Grant High School|Grant]]\n| college = * {{nowrap|[[Eastern Arizona College|Eastern Arizona]] (2008–2010)}}\n* {{nowrap|[[Lamar Cardinals basketball|Lamar]] (2010–2012)}}\n| draft_year = 2012").map((c) => [c.team, c.from, c.to, c.article]),
  [['Eastern Arizona', 2008, 2010, 'Eastern Arizona College'], ['Lamar', 2010, 2012, 'Lamar Cardinals basketball']]);
eq('parseCollege einfach', parseCollege("| college = [[Duke Blue Devils men's basketball|Duke]] (2015–2016)\n| draft_year = 2016").map((c) => c.team), ['Duke']);
eq('parseCollege ubl', parseCollege("| college = {{ubl|[[Butler Community College|Butler CC]] (2010–2012)|[[Kansas State Wildcats|Kansas State]] (2012–2014)}}").map((c) => c.team), ['Butler CC', 'Kansas State']);
eq('parseCollege ohne Feld', parseCollege("| years1 = 2012\n| team1 = X"), []);

// --- Fussball: FPL-Namen. Die Zuordnung in fplApply verlangt Heim UND Gast, weil einzelne Namen zu ähnlich sind ---
eq('fplSame Man City', fplSame('Man City', 'Manchester City'), true);
eq('fplSame Spurs', fplSame('Spurs', 'Tottenham Hotspur'), true);
eq('fplSame Newcastle', fplSame('Newcastle', 'Newcastle United'), true);
eq('fplSame Arsenal/Chelsea', fplSame('Arsenal', 'Chelsea'), false);
// Bekannte Schwäche des Präfix-Vergleichs (darum Heim UND Gast): die beiden Manchester-Klubs gelten einzeln als gleich
const pair = (fh, fa, h, a) => fplSame(fh, h) && fplSame(fa, a);
eq('Paar United–Arsenal ≠ City–Chelsea', pair('Man Utd', 'Arsenal', 'Manchester City', 'Chelsea'), false);
eq('Paar City–Chelsea', pair('Man City', 'Chelsea', 'Manchester City', 'Chelsea'), true);

// --- Fussball: OpenLigaDB ---
const oldb = (extra) => ({ matchID: 1, matchDateTimeUTC: '2026-11-07T12:00:00Z', team1: { teamName: 'A' }, team2: { teamName: 'B' }, goals: [], matchResults: [], ...extra });
const lg = { id: 'bl2' }, ko = Date.parse('2026-11-07T12:00:00Z');
eq('oldb vor Anpfiff', mapOldb(lg, oldb({}), ko - 60000).st, 'pre');
eq('oldb läuft', mapOldb(lg, oldb({ goals: [{ matchMinute: 10, scoreTeam1: 1, scoreTeam2: 0, goalGetterName: 'X' }] }), ko + 30 * 60000).hs, 1);
const fin = mapOldb(lg, oldb({ matchIsFinished: true, matchResults: [{ resultTypeID: 2, pointsTeam1: 2, pointsTeam2: 1 }] }), ko + 3 * 3600e3);
eq('oldb Endstand', [fin.st, fin.hs, fin.as], ['ft', 2, 1]);

// --- Fussball: Karriere aus Wikipedia ---
const car = parseFootballCareer('| years1 = 2015–2018 | clubs1 = [[FC Basel]] | caps1 = 50 | goals1 = 7\n| nationalyears1 = 2016– | nationalteam1 = [[Switzerland national football team|Switzerland]]');
eq('Karriere Klub', car.find((c) => c.kind === 'club'), { kind: 'club', team: 'FC Basel', loan: false, from: 2015, to: 2018, gp: 50, g: 7 });
eq('Karriere Nationalteam offen', car.find((c) => c.kind === 'nat')?.to, null);

// --- EuroLeague-Mitteilungen: Viertel, Verlängerung, Schluss ---
const G = (status, period, clock, hs, as) => ({ code: 7, utc: '2026-11-11T19:45:00Z', home: 'OLY', away: 'MAD', status, period, clock, hs, as });
const run = (seq) => { let st; const evs = []; for (const [g, pq] of seq) { const r = elDetect(g, st, pq || 0); st = r.st; if (r.ev) { if (r.ev.kind === 'final') st.final = true; evs.push(r.ev.kind + (r.ev.q || '')); } } return evs; };
eq('ganzes Spiel mit Verlängerung', run([[G('live', '', '', 0, 0)], [G('live', '1', '08:10', 4, 2)], [G('live', '1', '00:00', 22, 18)], [G('live', '1', '00:00', 22, 18)],
  [G('live', '2', '09:30', 24, 18)], [G('live', '', '00:00', 40, 44), 2], [G('live', '3', '05:00', 50, 55)], [G('live', '4', '09:50', 60, 60)],
  [G('live', '5', '04:00', 82, 80)], [G('final', '', '00:00', 91, 88)], [G('final', '', '00:00', 91, 88)]]), ['q1', 'q2', 'q3', 'ot', 'final']);
eq('mitten im Spiel entdeckt: nichts nachmelden', run([[G('live', '3', '05:00', 50, 55)], [G('live', '4', '09:00', 60, 62)], [G('final', '', '', 70, 75)]]), ['q3', 'final']);
eq('nie live gesehen: kein Schluss', run([[G('final', '', '', 70, 75)]]), []);
const nm = (c) => c, ev = { g: G('final', '', '', 91, 88), kind: 'final', hs: 91, as: 88 };
eq('Sieg-Text', elMessage(ev, new Set(['OLY']), nm, 0).title, '🏀 Vamooooos! Sieg für OLY');
eq('Niederlage-Text', elMessage(ev, new Set(['MAD']), nm, 0).title, '😤 Niederlage für MAD');

// --- EuroLeague: Phase im Spielplan, Spannungs-Bewertung ---
const game = (code, round, phase) => ({ gameCode: code, round, phaseType: { code: phase }, utcDate: '2026-04-01T18:00:00', played: true,
  local: { club: { code: 'AAA', name: 'A' }, score: 80 }, road: { club: { code: 'BBB', name: 'B' }, score: 70 } });
const pay = await buildPayload({ data: [game(1, 38, 'RS'), game(2, 39, 'PI')] }, new Date('2026-07-01'), async () => null);
eq('Phase wird mitgegeben', pay.games.map((g) => g.ph), ['RS', 'PI']);
const row = (t, a, b) => ({ MARKERTIME: t, POINTS_A: a, POINTS_B: b, PLAYER: 'X, Y' });
const close = gameExcitement({ FirstQuarter: [row('09:00', 2, 0), row('08:00', 2, 3), row('07:00', 5, 3)], SecondQuarter: [], ThirdQuarter: [], ForthQuarter: [row('00:30', 5, 6), row('00:05', 7, 6)] });
const blow = gameExcitement({ FirstQuarter: [row('09:00', 10, 0)], SecondQuarter: [row('05:00', 30, 5)], ThirdQuarter: [], ForthQuarter: [row('01:00', 60, 20)] });
eq('knappes Spiel schlägt Kantersieg', close.score > blow.score, true);
eq('später Führungswechsel als Grund', close.why, 'Krimi bis zur Schlusssirene');
eq('Verlängerung als Grund', gameExcitement({ FirstQuarter: [row('09:00', 2, 0)], ForthQuarter: [row('00:10', 2, 2)], ExtraTime: [{ PLAYTYPE: 'BP' }, row('01:00', 4, 2)] }).why, 'Verlängerung');

// GOAL-Tabelle mit Abstiegsrunde der Vorsaison: nur die laufende Saison bleibt
{
  const cur = ['Lugano','YB','Sion','SG','FCZ','Servette','Basel','Thun','Lausanne','Luzern','GC','Vaduz'].map((team, i) => ({ team, p: 13 + (i % 2), _g: '|' }));
  const old = ['Luzern','Servette','Lausanne','FCZ','GC','Winterthur'].map((team) => ({ team, p: 31, _g: '|' }));
  const got = goalCurrentRows([...cur, ...old]);
  eq('GOAL Tabelle ohne Vorsaison', got.length === 12 && got.every((r) => r.p < 20), true);
  eq('GOAL Tabelle ohne Doppel unverändert', goalCurrentRows(cur).length, 12);

// GOAL-Statistik: Typen auf die Felder der App abbilden; leere Werte = nicht erfasst
{
  const g = goalStatMap([{ type: 'Ball Possession', home: '58%', away: '42%' }, { type: 'On Target', home: '4', away: '1' }, { type: 'Off Target', home: '3', away: '2' }, { type: 'Corners', home: '', away: '' }, { type: 'Dangerous Attacks', home: '13', away: '5' }]);
  eq('GOAL Ballbesitz', g.home.poss === 58 && g.away.poss === 42, true);
  eq('GOAL Schüsse aus Tor/daneben', g.home.shots, 7);
  eq('GOAL leere Ecken', g.home.corners, null);
  eq('GOAL gefährliche Angriffe', g.away.datt, 5);

// Tabelle ohne neustes Resultat (Liverpool 4:0 Man United fehlt, beide noch 10 Spiele): Spiel als «missing» erkennen
{
  const teams = ['Arsenal', 'Liverpool', 'Manchester United', 'Chelsea', 'Everton', 'Leeds United'];
  const now = Date.parse('2026-11-23T08:00:00Z');
  const ms = [];
  for (let r = 0; r < 11; r++) for (let i = 0; i < 6; i += 2) ms.push({ id: `m${r}${i}`, st: 'ft', hs: 1, as: 0, utc: new Date(now - (12 - r) * 7 * 864e5).toISOString(), h: teams[(i + r) % 6], a: teams[(i + 1 + r) % 6] });
  ms[ms.length - 1] = { ...ms[ms.length - 1] };
  const last = { id: 'lfc', st: 'ft', hs: 4, as: 0, utc: '2026-11-22T16:30:00Z', h: 'Liverpool', a: 'Manchester United' };
  const counts = {}; for (const m of ms) for (const n of [m.h, m.a]) counts[n] = (counts[n] || 0) + 1;
  const rows = teams.map((t) => ({ team: t, p: counts[t] }));
  eq('Tabelle vollständig: nichts fehlt', tableGap(rows, ms, now).length, 0);
  eq('Tabelle ohne letztes Spiel: erkannt', tableGap(rows, [...ms, last], now).join(), 'lfc');
  eq('Nachgezogen: nichts fehlt', tableGap(rows.map((r) => (r.team === 'Liverpool' || r.team === 'Manchester United' ? { ...r, p: r.p + 1 } : r)), [...ms, last], now).length, 0);
}
}
}

out(`${passed} bestanden, ${failed} fehlgeschlagen`);
if (failed) throw new Error('Tests fehlgeschlagen');
