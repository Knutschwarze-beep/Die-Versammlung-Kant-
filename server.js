// Die Versammlung – Mehrspieler-Server ohne Konten und ohne Zusatzpakete.
// Start: node server.js   (Port per PORT=8080 änderbar)
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto'), os = require('os');
const PORT = +process.env.PORT || 3000;
const C = JSON.parse(fs.readFileSync(path.join(__dirname, 'content.json'), 'utf8'));
const SNAP = path.join(__dirname, 'rooms.json');
const SCH = ['K', 'T', 'U', 'R'];
let rooms = {};
const sse = {}; // code -> Set of {res, who}

try { rooms = JSON.parse(fs.readFileSync(SNAP, 'utf8')); } catch (e) { rooms = {}; }
let saveT = null;
function save() { clearTimeout(saveT); saveT = setTimeout(() => { try { fs.writeFileSync(SNAP, JSON.stringify(rooms)); } catch (e) {} }, 400); }
const rid = n => crypto.randomBytes(n).toString('hex');
function shuffle(a) { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; }
const perSchool = n => n >= 25 ? 5 : n >= 21 ? 4 : n >= 16 ? 3 : n >= 12 ? 2 : 1;
const NEUTRAL_ORDER = ['P1a', 'P1b', 'P2a', 'P2b', 'P3a', 'P3b', 'P4a', 'P4b', 'P5a', 'P5b', 'P6a', 'P6b'];

function buildPhases(cfg) {
  const v = C.versionen[cfg.version], P = [];
  P.push({ key: 'arrive', title: 'Ankommen und Rolle lesen', min: v.arrive });
  for (let r = 1; r <= v.rounds; r++) P.push({ key: 'round', r, title: 'Tischrunde ' + r, min: v.round });
  P.push({ key: 'einzug', title: 'Einzug in den Plenarsaal', min: v.einzug });
  P.push({ key: 'debate', n: 1, title: 'Debatte zu Beschluss 1', min: v.deb });
  P.push({ key: 'debate', n: 2, title: 'Debatte zu Beschluss 2', min: v.deb });
  P.push({ key: 'marken', title: 'Überzeugungsmarken', min: v.marken });
  P.push({ key: 'vote', title: 'Geheime Abstimmung', min: v.vote });
  if (cfg.notstand) P.push({ key: 'notstand', title: 'Notstand: Eilmeldung', min: v.notstand });
  P.push({ key: 'result', title: 'Ergebnis', min: 0 });
  P.push({ key: 'free', title: 'Freie Diskussion ohne Rollen', min: v.free });
  P.push({ key: 'end', title: 'Ende', min: 0 });
  return P;
}

function newRoom() {
  let code; do { code = String(1000 + crypto.randomInt(9000)); } while (rooms[code]);
  rooms[code] = { code, hostToken: rid(12), created: Date.now(), touched: Date.now(), started: false, players: {}, cfg: null,
    phases: [], pi: 0, endsAt: 0, paused: 0, tally: null, marks: { K: 0, T: 0, U: 0, R: 0 }, ties: {}, v: 1 };
  save(); return rooms[code];
}
function bump(R) { R.v++; R.touched = Date.now(); save(); const set = sse[R.code]; if (set) for (const c of set) { try { c.res.write('data: ' + R.v + '\n\n'); } catch (e) {} } }

function assign(R) {
  const ids = shuffle(Object.keys(R.players)), n = ids.length, s = perSchool(n);
  let k = 0;
  const topic = C.topics.find(t => t.id === R.cfg.topic) || C.topics[0];
  for (const sc of SCH) for (let m = 1; m <= s; m++) {
    const p = R.players[ids[k++]], fig = C.schoolFigures[sc][m - 1];
    p.role = { kind: 'school', school: sc, m, fig: fig.key, route: C.schoolRoute[sc][String(((m - 1) % 3) + 1)] };
  }
  let i = 0;
  for (; k < n; k++, i++) {
    const p = R.players[ids[k]];
    const f = C.neutralFigures.find(x => x.key === NEUTRAL_ORDER[i]) || { key: 'X' + i, team: 'P' + ((i % 6) + 1), kind: 'del', name: 'Delegierte/r Nr. ' + (i + 1), sub: 'Neutral', value: ['Sicherheit', 'Freiheit', 'Gerechtigkeit', 'Wohlstand'][i % 4], bio: 'Du entscheidest frei und hörst dir alle Seiten an.' };
    const route = [1, 2, 3].map(r => +Object.keys(C.neutralAt).find(t => C.neutralAt[t][r] === f.team));
    p.role = { kind: 'neutral', fig: f.key, team: f.team, nk: f.kind, route, fx: f.key.startsWith('X') ? f : null };
  }
  R.topic = topic.id;
}
const figOf = p => p.role.kind === 'school' ? C.schoolFigures[p.role.school].find(f => f.key === p.role.fig) : (p.role.fx || C.neutralFigures.find(f => f.key === p.role.fig));
const canMark = p => p.role && p.role.kind === 'neutral' && p.role.nk === 'del';
const topicOf = R => C.topics.find(t => t.id === R.topic) || C.topics[0];
const curPhase = R => R.phases[R.pi] || { key: 'lobby', title: 'Lobby' };

function startPhaseTimer(R) {
  const ph = curPhase(R); R.paused = 0; R.endsAt = ph.min ? Date.now() + ph.min * 60000 : 0;
}
function onPhaseEnter(R) {
  const ph = curPhase(R);
  if (ph.key === 'vote') { R.tally = R.tally || { b1: [0, 0], b2: [0, 0] }; }
  startPhaseTimer(R);
}
const phaseIdx = (R, key) => R.phases.findIndex(p => p.key === key);

function results(R) {
  const t = topicOf(R), T = R.tally || { b1: [0, 0], b2: [0, 0] };
  const out = { b1: { ja: T.b1[0], nein: T.b1[1] }, b2: { ja: T.b2[0], nein: T.b2[1] } };
  for (const [b, k] of [['b1', 1], ['b2', 2]]) {
    const o = out[b];
    if (o.ja > o.nein) o.angenommen = true; else if (o.nein > o.ja) o.angenommen = false;
    else if (R.ties[k] !== undefined) { o.angenommen = R.ties[k]; o.stich = true; } else o.angenommen = null;
  }
  let sieger = null;
  if (out.b1.angenommen !== null && out.b2.angenommen !== null)
    sieger = SCH.find(s => t.schools[s].votes[0] === out.b1.angenommen && t.schools[s].votes[1] === out.b2.angenommen) || null;
  const mx = Math.max(...SCH.map(s => R.marks[s]));
  out.sieger = sieger; out.marken = R.marks;
  out.ueberzeugung = mx > 0 ? SCH.filter(s => R.marks[s] === mx) : [];
  return out;
}

function tableMates(R, p, r) {
  const t = p.role.route[r - 1], mates = [];
  for (const q of Object.values(R.players)) if (q.id !== p.id && q.role && q.role.route[r - 1] === t) {
    const f = figOf(q); mates.push({ name: q.name, fig: f.name, sub: f.sub });
  }
  const [a, b] = C.tables[String(t)];
  return { t, mates, station: C.stations[String(t)], schools: [a, b] };
}

function playerView(R, p) {
  const ph = curPhase(R), v = base(R);
  v.me = { id: p.id, name: p.name };
  if (!R.started) return v;
  const f = figOf(p), topic = topicOf(R);
  const me = v.me; me.fig = { name: f.name, sub: f.sub, bio: f.bio, key: f.key };
  me.stamps = p.stamps || 0; me.stampedNow = !!(ph.key === 'round' && p.stamped && p.stamped[ph.r]); me.voted = !!p.voted; me.marksGiven = !!p.marksGiven; me.canMark = canMark(p);
  if (p.role.kind === 'school') {
    const s = topic.schools[p.role.school];
    me.kind = 'school'; me.school = p.role.school; me.schoolName = s.name; me.band = s.band;
    me.win = s.votes; me.b1 = s.b1; me.b2 = s.b2; me.auftrag = s.auftrag; me.opener = s.opener;
    me.pitch = null;
  } else {
    me.kind = 'neutral'; me.nk = p.role.nk; me.value = f.value; me.valueQ = C.neutralValues[f.value] || '';
    if (p.role.nk === 'phil') me.philMinute = C.philMinute[f.name] || null;
  }
  if (ph.key === 'round') v.table = tableMates(R, p, ph.r);
  if (p.role.route) me.route = p.role.route;
  if (ph.key === 'notstand' || ph.key === 'free' || ph.key === 'end') v.notstand = C.notstand;
  if (phaseIdx(R, 'result') <= R.pi && phaseIdx(R, 'result') >= 0) v.results = results(R);
  if (me.stamps >= 3 || p.stamps >= 3) { const k = topic.schools.K; me.kantCard = { b1: k.b1, b2: k.b2 }; }
  return v;
}
function base(R) {
  const ph = curPhase(R), t = topicOf(R);
  const v = { code: R.code, started: R.started, v: R.v, now: Date.now(), phase: ph, pi: R.pi, total: R.phases.length,
    endsAt: R.endsAt, paused: R.paused, count: Object.keys(R.players).length,
    names: Object.values(R.players).map(p => p.name) };
  if (R.started) {
    v.topic = { b1: t.beschluss1, b2: t.beschluss2 };
    v.cfg = R.cfg;
    v.nextTitle = (R.phases[R.pi + 1] || {}).title || null;
  }
  return v;
}
function hostView(R) {
  const v = base(R);
  v.host = true; v.phases = R.phases.map(p => ({ key: p.key, title: p.title, min: p.min, r: p.r, n: p.n }));
  v.players = Object.values(R.players).map(p => {
    const o = { id: p.id, name: p.name, voted: !!p.voted, marksGiven: !!p.marksGiven, stamps: p.stamps || 0, online: Date.now() - (p.seen || 0) < 40000 };
    if (R.started && p.role) { const f = figOf(p); o.fig = f.name; o.kind = p.role.kind; o.school = p.role.school || null; o.nk = p.role.nk || null; o.route = p.role.route; }
    return o;
  });
  v.eligibleVote = v.players.length;
  v.eligibleMarks = Object.values(R.players).filter(canMark).length;
  if (R.started) {
    const ph = curPhase(R);
    if (ph.key === 'round') {
      const rows = {};
      for (const p of Object.values(R.players)) { const t = p.role.route[ph.r - 1]; (rows[t] = rows[t] || []).push(figOf(p).name + ' (' + p.name + ')'); }
      v.tables = Object.keys(rows).sort().map(t => ({ t: +t, station: C.stations[t], schools: C.tables[t], people: rows[t] }));
    }
    if (ph.key === 'notstand' || ph.key === 'result' || ph.key === 'free' || ph.key === 'end') v.notstand = C.notstand;
    v.results = ph.key === 'vote' || ph.key === 'notstand' || phaseIdx(R, 'result') <= R.pi ? results(R) : null;
    if (v.results && ph.key !== 'result' && R.pi < phaseIdx(R, 'result')) { v.results = { b1: { ja: '?', nein: '?' }, b2: { ja: '?', nein: '?' }, hidden: true }; }
    v.canResult = ph.key === 'vote' || ph.key === 'notstand';
  }
  return v;
}

// ---------------------------------------------------------------- HTTP
function json(res, code, o) { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(o)); }
function body(req) { return new Promise(ok => { let b = ''; req.on('data', d => { b += d; if (b.length > 20000) req.destroy(); }); req.on('end', () => { try { ok(JSON.parse(b || '{}')); } catch (e) { ok({}); } }); }); }
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json' };
function lanIPs() { const o = []; for (const l of Object.values(os.networkInterfaces())) for (const a of l || []) if (a.family === 'IPv4' && !a.internal) o.push(a.address); return o; }
const cleanName = s => String(s || '').replace(/[<>&"]/g, '').replace(/\s+/g, ' ').trim().slice(0, 24);

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x'), p = u.pathname;
  try {
    if (p === '/api/info') return json(res, 200, { ips: lanIPs(), port: PORT });
    if (p === '/api/create' && req.method === 'POST') { const R = newRoom(); return json(res, 200, { code: R.code, hostToken: R.hostToken }); }
    if (p === '/api/topics') return json(res, 200, { topics: C.topics.map(t => ({ id: t.id, titel: t.titel })), versions: Object.keys(C.versionen) });
    if (p === '/api/events') {
      const R = rooms[u.searchParams.get('room')]; if (!R) return json(res, 404, { error: 'Raum nicht gefunden' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      res.write('retry: 2000\n\ndata: ' + R.v + '\n\n');
      const c = { res }; (sse[R.code] = sse[R.code] || new Set()).add(c);
      const hb = setInterval(() => { try { res.write(': hb\n\n'); } catch (e) {} }, 20000);
      req.on('close', () => { clearInterval(hb); sse[R.code].delete(c); });
      return;
    }
    if (p === '/api/state') {
      const R = rooms[u.searchParams.get('room')]; if (!R) return json(res, 404, { error: 'Raum nicht gefunden' });
      const tok = u.searchParams.get('token') || '', ht = u.searchParams.get('host') || '';
      if (ht) { if (ht !== R.hostToken) return json(res, 403, { error: 'Kein Zugriff' }); return json(res, 200, hostView(R)); }
      if (!tok) return json(res, 200, base(R)); // Beamer / Beitritt
      const pl = Object.values(R.players).find(x => x.token === tok);
      if (!pl) return json(res, 403, { error: 'Unbekannte Sitzung' });
      pl.seen = Date.now(); return json(res, 200, playerView(R, pl));
    }
    if (p === '/api/join' && req.method === 'POST') {
      const b = await body(req), R = rooms[String(b.room || '').trim()]; if (!R) return json(res, 404, { error: 'Diesen Raumcode gibt es nicht.' });
      const name = cleanName(b.name); if (!name) return json(res, 400, { error: 'Bitte einen Namen eingeben.' });
      if (R.started) return json(res, 400, { error: 'Das Spiel läuft schon. Wer schon dabei war, öffnet den Link auf dem alten Handy.' });
      if (Object.keys(R.players).length >= 40) return json(res, 400, { error: 'Der Raum ist voll.' });
      if (Object.values(R.players).some(x => x.name.toLowerCase() === name.toLowerCase())) return json(res, 400, { error: 'Der Name ist schon vergeben. Bitte Nachnamen-Anfang dazu.' });
      const id = rid(4), token = rid(12); R.players[id] = { id, token, name, seen: Date.now(), stamps: 0 }; bump(R);
      return json(res, 200, { token, id });
    }
    if (p === '/api/act' && req.method === 'POST') {
      const b = await body(req), R = rooms[b.room]; if (!R) return json(res, 404, { error: 'Raum nicht gefunden' });
      const pl = Object.values(R.players).find(x => x.token === b.token); if (!pl) return json(res, 403, { error: 'Unbekannte Sitzung' });
      const ph = curPhase(R);
      if (b.a === 'stamp') { if (ph.key !== 'round') return json(res, 400, { error: 'Stempel gibt es nur in den Tischrunden.' }); pl.stamped = pl.stamped || {}; if (!pl.stamped[ph.r]) { pl.stamped[ph.r] = 1; pl.stamps = Object.keys(pl.stamped).length; } bump(R); return json(res, 200, { ok: 1 }); }
      if (b.a === 'vote') {
        if (ph.key !== 'vote') return json(res, 400, { error: 'Die Abstimmung ist nicht offen.' });
        if (pl.voted) return json(res, 400, { error: 'Du hast schon abgestimmt.' });
        if (typeof b.b1 !== 'boolean' || typeof b.b2 !== 'boolean') return json(res, 400, { error: 'Bitte beide Beschlüsse beantworten.' });
        R.tally = R.tally || { b1: [0, 0], b2: [0, 0] }; R.tally.b1[b.b1 ? 0 : 1]++; R.tally.b2[b.b2 ? 0 : 1]++; pl.voted = true; bump(R); return json(res, 200, { ok: 1 });
      }
      if (b.a === 'marks') {
        if (ph.key !== 'marken') return json(res, 400, { error: 'Marken werden gerade nicht vergeben.' });
        if (!canMark(pl)) return json(res, 400, { error: 'Nur Delegierte vergeben Marken.' });
        if (pl.marksGiven) return json(res, 400, { error: 'Du hast deine Marken schon vergeben.' });
        const m = b.marks || {}; let sum = 0; for (const s of SCH) { const x = Math.floor(+m[s] || 0); if (x < 0 || x > 2) return json(res, 400, { error: 'Ungültig.' }); sum += x; }
        if (sum > 2) return json(res, 400, { error: 'Höchstens zwei Marken.' });
        for (const s of SCH) R.marks[s] += Math.floor(+m[s] || 0); pl.marksGiven = true; bump(R); return json(res, 200, { ok: 1 });
      }
      return json(res, 400, { error: 'Unbekannte Aktion' });
    }
    if (p === '/api/host' && req.method === 'POST') {
      const b = await body(req), R = rooms[b.room]; if (!R) return json(res, 404, { error: 'Raum nicht gefunden' });
      if (b.hostToken !== R.hostToken) return json(res, 403, { error: 'Kein Zugriff' });
      const a = b.a;
      if (a === 'start') {
        const n = Object.keys(R.players).length; if (n < 6) return json(res, 400, { error: 'Mindestens 6 Spielende nötig (aktuell ' + n + ').' });
        const version = String(b.version || '120'); if (!C.versionen[version]) return json(res, 400, { error: 'Version unbekannt' });
        R.cfg = { version, notstand: !!b.notstand, topic: b.topic || C.topics[0].id };
        assign(R); R.phases = buildPhases(R.cfg); R.pi = 0; R.started = true; R.tally = null; R.marks = { K: 0, T: 0, U: 0, R: 0 }; R.ties = {};
        for (const q of Object.values(R.players)) { q.voted = false; q.marksGiven = false; q.stamps = 0; q.stamped = {}; }
        onPhaseEnter(R);
      } else if (!R.started && a !== 'kick' && a !== 'reset') return json(res, 400, { error: 'Spiel noch nicht gestartet.' });
      else if (a === 'next') { if (R.pi < R.phases.length - 1) { R.pi++; onPhaseEnter(R); } }
      else if (a === 'prev') { if (R.pi > 0) { R.pi--; startPhaseTimer(R); } }
      else if (a === 'goto') { const i = +b.i; if (i >= 0 && i < R.phases.length) { R.pi = i; onPhaseEnter(R); } }
      else if (a === 'extend') { const d = (+b.sec || 60) * 1000; if (R.paused) R.paused += d; else if (R.endsAt) R.endsAt += d; else R.endsAt = Date.now() + d; }
      else if (a === 'pause') { if (!R.paused && R.endsAt) { R.paused = Math.max(0, R.endsAt - Date.now()); R.endsAt = 0; } }
      else if (a === 'resume') { if (R.paused) { R.endsAt = Date.now() + R.paused; R.paused = 0; } }
      else if (a === 'tie') { R.ties[+b.k] = !!b.val; }
      else if (a === 'kick') { delete R.players[b.id]; }
      else if (a === 'reset') {
        R.started = false; R.phases = []; R.pi = 0; R.tally = null; R.marks = { K: 0, T: 0, U: 0, R: 0 }; R.ties = {}; R.endsAt = 0; R.paused = 0;
        for (const q of Object.values(R.players)) { delete q.role; q.voted = false; q.marksGiven = false; q.stamps = 0; q.stamped = {}; }
      } else return json(res, 400, { error: 'Unbekannte Aktion' });
      bump(R); return json(res, 200, { ok: 1 });
    }
    // statische Dateien
    let f = p === '/' ? '/index.html' : p;
    const fp = path.join(__dirname, 'public', path.normalize(f).replace(/^(\.\.[/\\])+/, ''));
    if (!fp.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    fs.readFile(fp, (e, d) => { if (e) { res.writeHead(404); return res.end('Nicht gefunden'); } res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream', 'Cache-Control': 'no-store' }); res.end(d); });
  } catch (e) { console.error(e); try { json(res, 500, { error: 'Serverfehler' }); } catch (_) {} }
});
setInterval(() => { const cut = Date.now() - 12 * 3600e3; for (const k of Object.keys(rooms)) if (rooms[k].touched < cut) delete rooms[k]; save(); }, 3600e3);
server.listen(PORT, '0.0.0.0', () => {
  console.log('\nDie Versammlung läuft.\n  Spielleitung: http://localhost:' + PORT + '/');
  for (const ip of lanIPs()) console.log('  Im selben WLAN: http://' + ip + ':' + PORT + '/');
  console.log('');
});
