
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const ALL_Q = JSON.parse(fs.readFileSync(path.join(__dirname, 'questions.json'), 'utf8'));
const QUESTION_TIME = 20;   // seconds
const REVEAL_TIME = 6;      // seconds
const rooms = {};

const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const newCode = () => { let c; do { c = String(crypto.randomInt(100000, 999999)); } while (rooms[c]); return c; };
const id = () => crypto.randomBytes(8).toString('hex');

function leaderboard(r) {
  return Object.values(r.players).map(p => ({ name: p.name, score: p.score, connected: p.res !== null }))
    .sort((a, b) => b.score - a.score);
}
function send(res, event, data) { if (res) try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) {} }
function toAll(r, event, data) { send(r.host, event, data); Object.values(r.players).forEach(p => send(p.res, event, data)); }
function lobby(r) { toAll(r, 'lobby', { code: r.code, players: leaderboard(r).map(p => p.name), total: r.questions.length }); }

function startQuestion(r) {
  const q = r.questions[r.index];
  r.state = 'question';
  r.answers = {};
  r.startAt = Date.now();
  const opts = shuffle(q.o);
  r.current = { opts, correct: opts.indexOf(q.a) };
  toAll(r, 'question', { n: r.index + 1, total: r.questions.length, text: q.s, options: opts, time: QUESTION_TIME, answered: 0, players: Object.keys(r.players).length });
  clearTimeout(r.timer);
  r.timer = setTimeout(() => reveal(r), QUESTION_TIME * 1000 + 300);
}
function reveal(r) {
  if (r.state !== 'question') return;
  clearTimeout(r.timer);
  r.state = 'reveal';
  const q = r.questions[r.index];
  const counts = [0, 0, 0, 0];
  Object.entries(r.players).forEach(([pid, p]) => {
    const a = r.answers[pid];
    p.last = null;
    if (a) {
      counts[a.choice]++;
      const ok = a.choice === r.current.correct;
      p.last = { ok, pts: 0 };
      if (ok) {
        const frac = Math.max(0, 1 - a.ms / (QUESTION_TIME * 1000));
        p.last.pts = Math.round(500 + 500 * frac);
        p.score += p.last.pts;
        p.streak = (p.streak || 0) + 1;
      } else p.streak = 0;
    } else p.streak = 0;
  });
  const board = leaderboard(r);
  const last = r.index + 1 >= r.questions.length;
  Object.values(r.players).forEach(p => send(p.res, 'reveal', { correct: r.current.correct, answer: q.a, meaning: q.m, sentence: q.s.replace('___', q.a), you: p.last, score: p.score, rank: board.findIndex(b => b.name === p.name) + 1, last }));
  send(r.host, 'reveal', { correct: r.current.correct, answer: q.a, meaning: q.m, sentence: q.s.replace('___', q.a), counts, board: board.slice(0, 5), last });
  r.timer = setTimeout(() => next(r), REVEAL_TIME * 1000);
}
function next(r) {
  clearTimeout(r.timer);
  if (r.index + 1 >= r.questions.length) {
    r.state = 'end';
    toAll(r, 'end', { board: leaderboard(r) });
    return;
  }
  r.index++;
  startQuestion(r);
}

function readBody(req) {
  return new Promise(resolve => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 5000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
  });
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'POST' && p === '/api/create') {
    const body = await readBody(req);
    let n = parseInt(body.count, 10); if (!(n > 0)) n = 15; n = Math.min(n, ALL_Q.length);
    const code = newCode();
    const hostKey = id();
    rooms[code] = { code, hostKey, host: null, players: {}, state: 'lobby', questions: shuffle(ALL_Q).slice(0, n), index: 0, answers: {}, created: Date.now() };
    return json(res, 200, { code, hostKey });
  }
  if (req.method === 'POST' && p === '/api/join') {
    const { code, name } = await readBody(req);
    const r = rooms[code];
    const nm = String(name || '').trim().slice(0, 16);
    if (!r) return json(res, 404, { error: 'Game not found. Check the code.' });
    if (!nm) return json(res, 400, { error: 'Enter a name.' });
    if (r.state !== 'lobby') return json(res, 400, { error: 'Game already started.' });
    if (Object.values(r.players).some(x => x.name.toLowerCase() === nm.toLowerCase())) return json(res, 400, { error: 'Name taken. Pick another.' });
    const pid = id();
    r.players[pid] = { name: nm, score: 0, res: null, streak: 0 };
    return json(res, 200, { pid });
  }
  if (req.method === 'POST' && p === '/api/start') {
    const { code, hostKey } = await readBody(req);
    const r = rooms[code];
    if (!r || r.hostKey !== hostKey) return json(res, 403, { error: 'Not allowed' });
    if (r.state !== 'lobby') return json(res, 400, { error: 'Already started' });
    if (!Object.keys(r.players).length) return json(res, 400, { error: 'Wait for at least one player.' });
    r.index = 0; startQuestion(r);
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/skip') {
    const { code, hostKey } = await readBody(req);
    const r = rooms[code];
    if (!r || r.hostKey !== hostKey) return json(res, 403, { error: 'Not allowed' });
    if (r.state === 'question') reveal(r); else if (r.state === 'reveal') next(r);
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/answer') {
    const { code, pid, choice } = await readBody(req);
    const r = rooms[code];
    if (!r || !r.players[pid] || r.state !== 'question') return json(res, 400, { error: 'Closed' });
    if (r.answers[pid] || !Number.isInteger(choice) || choice < 0 || choice > 3) return json(res, 400, { error: 'Invalid' });
    const ms = Date.now() - r.startAt;
    if (ms > QUESTION_TIME * 1000 + 500) return json(res, 400, { error: 'Too late' });
    r.answers[pid] = { choice, ms };
    const cnt = Object.keys(r.answers).length;
    send(r.host, 'progress', { answered: cnt, players: Object.keys(r.players).length });
    json(res, 200, { ok: true });
    if (cnt >= Object.keys(r.players).length) setTimeout(() => reveal(r), 600);
    return;
  }
  if (req.method === 'GET' && p === '/api/events') {
    const code = url.searchParams.get('code');
    const r = rooms[code];
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    if (!r) { send(res, 'gone', {}); return res.end(); }
    const hb = setInterval(() => res.write(': ping\n\n'), 20000);
    const pid = url.searchParams.get('pid');
    if (url.searchParams.get('hostKey') === r.hostKey) {
      r.host = res; lobby(r);
      req.on('close', () => { clearInterval(hb); if (r.host === res) r.host = null; });
    } else if (r.players[pid]) {
      r.players[pid].res = res; send(res, 'joined', { name: r.players[pid].name }); lobby(r);
      req.on('close', () => { clearInterval(hb); if (r.players[pid] && r.players[pid].res === res) { r.players[pid].res = null; if (r.state === 'lobby') { delete r.players[pid]; lobby(r); } } });
    } else { send(res, 'gone', {}); clearInterval(hb); return res.end(); }
    return;
  }
  // static (works with files in /public or flat in the repo root)
  const name = p === '/' ? 'index.html' : p === '/host' ? 'host.html' : path.basename(p);
  const ok = ['index.html', 'host.html', 'style.css'];
  if (!ok.includes(name)) { res.writeHead(404); return res.end('Not found'); }
  const candidates = [path.join(__dirname, 'public', name), path.join(__dirname, name)];
  const found = candidates.find(f => fs.existsSync(f));
  if (!found) { res.writeHead(404); return res.end('Not found: ' + name + ' is missing from your repository'); }
  const ext = path.extname(found);
  res.writeHead(200, { 'Content-Type': { '.html': 'text/html; charset=utf-8', '.css': 'text/css' }[ext] });
  fs.createReadStream(found).pipe(res);
});
setInterval(() => { for (const c in rooms) if (Date.now() - rooms[c].created > 6 * 3600e3) delete rooms[c]; }, 600000);
server.listen(PORT, () => console.log('Listening on ' + PORT));
