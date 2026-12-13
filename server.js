const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = process.env.PORT || 3000;
const MAX_MISSES = 3;                       // AFK once a player has missed MORE than this many in a row
const LIMITS = { answerTime: [5, 120, 20], revealTime: [3, 60, 8], count: [3, 50, 15], penalty: [0, 15, 3] }; // [min, max, default]

let DATA;
try { DATA = JSON.parse(fs.readFileSync(path.join(__dirname, 'phrasal_verbs.json'), 'utf8')); }
catch (e) { console.error('Cannot read phrasal_verbs.json: ' + e.message); process.exit(1); }

DATA.forEach(e => {                          // tidy odd verb labels such as "get through (with)" or "die off/out"
  e.verb = e.verb.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  if (e.verb.includes('/')) { const alt = e.verb.split('/'); e.verb = alt[0]; e.meaning += ' (also: ' + alt.slice(1).join(', ') + ')'; }
});

const byVerb = new Map();
DATA.forEach((e, i) => { if (!byVerb.has(e.verb)) byVerb.set(e.verb, []); byVerb.get(e.verb).push(i); });

// ---------- helpers ----------
const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const id = () => crypto.randomBytes(8).toString('hex');
const clamp = (key, v, cur) => { const [lo, hi, def] = LIMITS[key]; v = parseInt(v, 10); if (!Number.isFinite(v)) return cur === undefined ? def : cur; return Math.min(hi, Math.max(lo, v)); };

const STOP = new Set('the and for with from something someone one that this not into your you your out off over make take give get become being have has are was were its their his her them they who what when how very more some any can will would about than then also just like such'.split(' '));
const SYN = { discover: 'find', locate: 'find', spot: 'find', accident: 'unexpectedly', accidentally: 'unexpectedly', unexpected: 'unexpectedly', chance: 'unexpectedly', reprimand: 'criticize', scold: 'criticize', rebuke: 'criticize', chastise: 'criticize', postpone: 'delay', endure: 'tolerate', withstand: 'tolerate', resist: 'tolerate', start: 'begin', stop: 'quit', cease: 'quit', abandon: 'quit', happen: 'occur', occur: 'occur', examine: 'investigate', inspect: 'investigate', explode: 'explode', destroy: 'destroy', demolish: 'destroy', depend: 'rely', reduce: 'decrease', lessen: 'decrease', diminish: 'decrease', eliminate: 'remove', exclude: 'remove', omit: 'remove', discard: 'remove', submit: 'hand', distribute: 'hand', visit: 'visit', continue: 'continue', persevere: 'continue', persist: 'continue', recover: 'recover', tired: 'tired', exhausted: 'tired', calculate: 'add', sum: 'add', arrange: 'arrange', organise: 'arrange', organize: 'arrange', interrupt: 'interrupt', refuse: 'reject', reject: 'reject', decline: 'reject' };
const tokens = s => new Set(String(s).toLowerCase().replace(/\(.*?\)/g, ' ').split(/[^a-z]+/).filter(w => w.length > 2 && !STOP.has(w)).map(w => SYN[w] || w));
function similar(a, b) {
  const A = tokens(a), B = tokens(b);
  if (!A.size || !B.size) return a.toLowerCase() === b.toLowerCase();
  let inter = 0; A.forEach(w => { if (B.has(w)) inter++; });
  return inter / Math.min(A.size, B.size) >= 0.6;
}
const related = (a, b) => a === b || a.startsWith(b + ' ') || b.startsWith(a + ' ');

// ---------- blank-finding for sentence questions ----------
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ---------- verb inflection (so answer options match the tense of the blank) ----------
const IR = {
  bear: [['bore'], ['borne']], blow: [['blew'], ['blown']], break: [['broke'], ['broken']], bring: [['brought'], ['brought']],
  burn: [['burned', 'burnt'], ['burned', 'burnt']], buy: [['bought'], ['bought']], catch: [['caught'], ['caught']], come: [['came'], ['come']],
  do: [['did'], ['done']], draw: [['drew'], ['drawn']], drive: [['drove'], ['driven']], eat: [['ate'], ['eaten']], fall: [['fell'], ['fallen']],
  feel: [['felt'], ['felt']], find: [['found'], ['found']], get: [['got'], ['gotten', 'got']], give: [['gave'], ['given']], go: [['went'], ['gone']],
  grow: [['grew'], ['grown']], hang: [['hung', 'hanged'], ['hung', 'hanged']], have: [['had'], ['had']], hear: [['heard'], ['heard']],
  hit: [['hit'], ['hit']], hold: [['held'], ['held']], keep: [['kept'], ['kept']], lay: [['laid'], ['laid']], leave: [['left'], ['left']],
  let: [['let'], ['let']], lie: [['lay'], ['lain']], light: [['lit', 'lighted'], ['lit', 'lighted']], make: [['made'], ['made']], pay: [['paid'], ['paid']],
  put: [['put'], ['put']], read: [['read'], ['read']], ring: [['rang'], ['rung']], run: [['ran'], ['run']], see: [['saw'], ['seen']], sell: [['sold'], ['sold']],
  set: [['set'], ['set']], show: [['showed'], ['shown', 'showed']], shut: [['shut'], ['shut']], spell: [['spelled', 'spelt'], ['spelled', 'spelt']],
  stand: [['stood'], ['stood']], stick: [['stuck'], ['stuck']], take: [['took'], ['taken']], tear: [['tore'], ['torn']], tell: [['told'], ['told']],
  think: [['thought'], ['thought']], throw: [['threw'], ['thrown']], wake: [['woke'], ['woken']], wear: [['wore'], ['worn']], wind: [['wound'], ['wound']],
  write: [['wrote'], ['written']], cut: [['cut'], ['cut']]
};
const DOUBLE = new Set(['occur', 'nod', 'chop', 'pan', 'drop']);
const dbl = w => DOUBLE.has(w) || ((w.match(/[aeiou]+/g) || []).length === 1 && /[^aeiou][aeiou][^aeiouwxy]$/.test(w));
const regPast = w => w.endsWith('e') ? w + 'd' : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ied' : dbl(w) ? w + w.slice(-1) + 'ed' : w + 'ed';
const ingForm = w => w.endsWith('ie') ? w.slice(0, -2) + 'ying' : /[^eoy]e$/.test(w) ? w.slice(0, -1) + 'ing' : dbl(w) ? w + w.slice(-1) + 'ing' : w + 'ing';
const thirdForm = w => w === 'have' ? 'has' : /(s|x|z|ch|sh|o)$/.test(w) ? w + 'es' : /[^aeiou]y$/.test(w) ? w.slice(0, -1) + 'ies' : w + 's';
const LABELS = ['base', 's', 'ing', 'past', 'pp'];
function formList(w, label) {
  const ir = IR[w];
  if (label === 'base') return [w];
  if (label === 's') return [thirdForm(w)];
  if (label === 'ing') return [ingForm(w)];
  if (label === 'past') return ir ? ir[0].concat([regPast(w)]) : [regPast(w)];
  return ir ? ir[1].concat([regPast(w)]) : [regPast(w)];
}
const inflect = (w, label) => formList(w, label)[0];
const forms = w => [...new Set(LABELS.flatMap(l => formList(w, l)))];
const AUX = new Set(['has', 'have', 'had', 'having', 'been', 'be', 'being', 'was', 'were', 'is', 'are', 'am', 'get', 'gets', 'got', 'getting']);
const BASE_CTX = new Set(['to', 'will', 'would', 'can', 'could', 'should', 'must', 'may', 'might', 'shall', 'not', 'do', 'does', 'did', 'dont', 'doesnt', 'didnt', 'wont', 'cant', 'couldnt', 'wouldnt', 'shouldnt', 'lets', 'please', 'i', 'we', 'they', 'you', 'and', 'or']);
function detectForm(hitFirst, w, prev) {
  const h = hitFirst.toLowerCase();
  const c = LABELS.filter(l => formList(w, l).includes(h));
  if (!c.length) return null;
  if (c.length === 1) return c[0];
  if (AUX.has(prev) && c.includes('pp')) return 'pp';
  if (c.includes('base')) return (c.includes('past') && prev !== '' && !BASE_CTX.has(prev)) ? 'past' : 'base';
  if (c.includes('past')) return 'past';
  return c[0];
}
function matchOption(verb, label, hit) {
  const words = verb.split(' ');
  words[0] = inflect(words[0], label);
  let out = words.join(' ');
  if (/^[A-Z]/.test(hit)) out = out[0].toUpperCase() + out.slice(1);
  return out;
}

// ---------- blank-finding for sentence questions ----------
function findBlank(e) {
  const words = e.verb.split(' ');
  const re = new RegExp("(^|[^A-Za-z'])(" + forms(words[0]).map(esc).join('|') + ')((?:\\s+' + words.slice(1).map(esc).join(')(?:\\s+') + '))(?![A-Za-z])', 'i');
  const m = re.exec(e.example);
  if (!m) return null;
  const start = m.index + m[1].length;
  const hit = e.example.slice(start, m.index + m[0].length);
  return { before: e.example.slice(0, start), hit, after: e.example.slice(m.index + m[0].length) };
}

function pickDistractors(e, n) {
  const pool = [];
  for (const [verb, idxs] of byVerb) {
    if (related(verb, e.verb)) continue;
    if (idxs.some(j => similar(DATA[j].meaning, e.meaning))) continue;
    pool.push(verb);
  }
  const fw = v => v.split(' ')[0], lw = v => v.split(' ').slice(-1)[0];
  const out = [];
  const add = v => { if (out.length < n && !out.includes(v)) out.push(v); };
  shuffle(pool.filter(v => fw(v) === fw(e.verb))).slice(0, 3).forEach(add);
  shuffle(pool).forEach(add);
  return out;
}

function buildQuestion(idx) {
  const e = DATA[idx];
  let blank = findBlank(e), label = null;
  if (blank) {
    const pm = /([A-Za-z']+)\W*$/.exec(blank.before);
    const prev = pm ? pm[1].toLowerCase().replace(/'/g, '') : '';
    label = detectForm(blank.hit.split(/\s+/)[0], e.verb.split(' ')[0], prev);
    if (!label) blank = null;
  }
  const kind = blank && crypto.randomInt(2) === 0 ? 'sentence' : 'meaning';
  const verbs = shuffle([e.verb, ...pickDistractors(e, 3)]);
  const meaningsOf = v => v === e.verb ? [e.meaning] : byVerb.get(v).map(j => DATA[j].meaning).filter((m, i, a) => a.indexOf(m) === i).slice(0, 3);
  const shown = kind === 'sentence' ? verbs.map(v => v === e.verb ? blank.hit : matchOption(v, label, blank.hit)) : verbs;
  return {
    kind, idx, meaning: e.meaning, sentence: kind === 'sentence' ? blank : null,
    options: shown, correct: verbs.indexOf(e.verb), optMeanings: verbs.map(meaningsOf)
  };
}

function pickEntries(r, n) {
  let pool = DATA.map((_, i) => i).filter(i => !r.used.has(i));
  const verbsLeft = new Set(pool.map(i => DATA[i].verb));
  if (verbsLeft.size < n) { r.used.clear(); pool = DATA.map((_, i) => i); }
  const chosen = [], seen = new Set();
  for (const i of shuffle(pool)) {
    if (chosen.length >= n) break;
    if (seen.has(DATA[i].verb)) continue;
    seen.add(DATA[i].verb); chosen.push(i); r.used.add(i);
  }
  return chosen;
}

// ---------- rooms ----------
const rooms = {};
const newCode = () => { let c; do { c = String(crypto.randomInt(100000, 1000000)); } while (rooms[c]); return c; };

const send = (res, event, data) => { if (res) try { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); } catch (e) {} };
const players = r => Object.entries(r.players);
const board = r => players(r).map(([, p]) => ({ name: p.name, score: p.score, afk: p.afk, online: !!p.res })).sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
const isActive = p => !!p.res && !p.afk;

function lobbyPayload(r) {
  return { code: r.code, players: players(r).filter(([, p]) => p.res).map(([, p]) => p.name), settings: r.settings };
}
function broadcastLobby(r) {
  const d = lobbyPayload(r);
  send(r.host, 'lobby', d); players(r).forEach(([, p]) => send(p.res, 'lobby', d));
}
function questionPayload(r, p) {
  const q = r.q;
  const left = Math.max(0, r.qTime - (Date.now() - r.startAt) / 1000);
  return {
    n: r.index + 1, total: r.questions.length, kind: q.kind, meaning: q.meaning,
    text: q.kind === 'sentence' ? q.sentence.before + '___' + q.sentence.after : null,
    options: q.options, time: r.qTime, left: Math.round(left * 10) / 10,
    picked: p ? p.choice : null, afk: p ? p.afk : false,
    answered: Object.keys(r.answers).length, active: players(r).filter(([, x]) => isActive(x)).length
  };
}
function revealPayload(r, p) {
  const q = r.q;
  const d = {
    n: r.index + 1, total: r.questions.length, kind: q.kind, meaning: q.meaning, sentence: q.sentence,
    options: q.options.map((v, i) => ({ verb: v, meanings: q.optMeanings[i], correct: i === q.correct, count: r.counts[i] })),
    correct: q.correct, top: board(r).slice(0, 5), last: r.index + 1 >= r.questions.length,
    revealTime: r.revealTime, left: Math.max(0, Math.round((r.revealTime - (Date.now() - r.revealAt) / 1000) * 10) / 10)
  };
  if (p) {
    const all = board(r);
    d.you = { choice: p.choice, ok: p.lastOk, pts: p.lastPts };
    d.score = p.score; d.rank = all.findIndex(b => b.name === p.name) + 1; d.of = all.length; d.afk = p.afk;
  }
  return d;
}
const endPayload = (r, p) => ({ board: board(r).slice(0, 50), review: p ? p.review || [] : undefined });

function syncTo(r, res, p) {
  if (r.state === 'lobby') send(res, 'lobby', lobbyPayload(r));
  else if (r.state === 'question') send(res, 'question', questionPayload(r, p));
  else if (r.state === 'reveal') send(res, 'reveal', revealPayload(r, p));
  else if (r.state === 'race') {
    send(res, 'rp', rpPayload(r));
    const rc = p && p.race;
    if (rc) {
      if (rc.place) send(res, 'rf', rfPayload(r, p));
      else if (rc.cur) send(res, 'rq', rqPayload(r, p));
      else if (rc.wrong && rc.penaltyUntil > Date.now()) send(res, 'rw', rwPayload(p));
    }
  }
  else if (r.state === 'end') send(res, r.mode === 'race' ? 'rend' : 'end', r.mode === 'race' ? rendPayload(r, p) : endPayload(r, p));
}

function startQuestion(r) {
  r.q = r.questions[r.index];
  r.state = 'question'; r.answers = {}; r.startAt = Date.now(); r.qTime = r.settings.answerTime;
  players(r).forEach(([, p]) => { p.choice = null; });
  send(r.host, 'question', questionPayload(r, null));
  players(r).forEach(([, p]) => send(p.res, 'question', questionPayload(r, p)));
  clearTimeout(r.timer);
  r.timer = setTimeout(() => reveal(r), r.qTime * 1000 + 300);
}

function reveal(r) {
  if (r.state !== 'question') return;
  clearTimeout(r.timer);
  r.state = 'reveal'; r.revealAt = Date.now(); r.revealTime = r.settings.revealTime;
  r.counts = [0, 0, 0, 0];
  players(r).forEach(([pid, p]) => {
    const a = r.answers[pid];
    p.lastOk = false; p.lastPts = 0;
    if (a) {
      r.counts[a.choice]++; p.misses = 0; p.afk = false;
      if (a.choice !== r.q.correct) addReview(p, r.q, a.choice);
      if (a.choice === r.q.correct) {
        p.lastOk = true;
        p.lastPts = Math.round(500 + 500 * Math.max(0, 1 - a.ms / (r.qTime * 1000)));
        p.score += p.lastPts;
      }
    } else {
      p.misses++; addReview(p, r.q, null);
      if (p.misses > MAX_MISSES) p.afk = true;
    }
  });
  send(r.host, 'reveal', revealPayload(r, null));
  players(r).forEach(([, p]) => send(p.res, 'reveal', revealPayload(r, p)));
  r.timer = setTimeout(() => next(r), r.revealTime * 1000);
}

function next(r) {
  clearTimeout(r.timer);
  if (r.index + 1 >= r.questions.length) {
    r.state = 'end';
    send(r.host, 'end', endPayload(r)); players(r).forEach(([, p]) => send(p.res, 'end', endPayload(r, p)));
    return;
  }
  r.index++; startQuestion(r);
}

function checkAllAnswered(r) {
  if (r.state !== 'question') return;
  const act = players(r).filter(([, p]) => isActive(p));
  const done = Object.keys(r.answers).length;
  const prog = { answered: done, active: act.length };
  send(r.host, 'progress', prog); players(r).forEach(([, p]) => send(p.res, 'progress', prog));
  if (act.length && act.every(([pid]) => r.answers[pid])) { clearTimeout(r.timer); r.timer = setTimeout(() => reveal(r), 600); }
}

function startGame(r, count) {
  clearTimeout(r.timer);
  r.settings.count = clamp('count', count, r.settings.count);
  const ids = pickEntries(r, r.settings.count);
  r.mode = 'classic';
  players(r).forEach(([, p]) => { p.review = []; });
  r.questions = ids.map(buildQuestion);
  r.index = 0;
  startQuestion(r);
}


// ---------- review (what each player got wrong) + practice ----------
function addReview(p, q, picked) {             // picked = index into q.options, or null when unanswered
  if (!p.review) p.review = [];
  const it = p.review.find(x => x.key === q.idx);
  const pk = picked === null ? null : q.options[picked], pm = picked === null ? [] : q.optMeanings[picked];
  if (it) { it.times++; if (pk) { it.picked = pk; it.pickedMeanings = pm; } return; }
  p.review.push({ key: q.idx, kind: q.kind, meaning: q.meaning, sentence: q.sentence, answer: q.options[q.correct], example: DATA[q.idx].example, picked: pk, pickedMeanings: pm, times: 1 });
}
function pickPractice(x) {
  if (!x.pSeen || x.pSeen.size >= DATA.length - 1) x.pSeen = new Set();
  let i; do { i = crypto.randomInt(DATA.length); } while (x.pSeen.has(i));
  x.pSeen.add(i); return i;
}

// ---------- race mode ----------
const ICONS = ['🚗', '🏎️', '🚀', '🛵', '🚲', '🐢', '🐇', '🦄', '🐎', '🛸', '🦊', '🐸', '🐼', '🦁', '🐙', '🐧', '🦖', '🚁', '⛵', '🛴', '🚜', '🐌', '🦆', '🐝'];
const pickIcon = r => { const used = new Set(players(r).map(([, p]) => p.icon)); return ICONS.find(i => !used.has(i)) || ICONS[players(r).length % ICONS.length]; };
const raceTotal = r => r.questions.length;
function initRacer(r, p) {
  if (p.race) clearTimeout(p.race.timer);
  p.race = { queue: shuffle(r.questions.map((_, i) => i)), cur: null, correct: 0, penalties: 0, place: 0, finishedAt: 0, lastAt: Date.now(), timer: null, penaltyUntil: 0, wrong: null };
}
const rpPayload = r => ({ total: raceTotal(r), elapsed: Date.now() - r.raceStart,
  players: players(r).map(([, p]) => ({ name: p.name, icon: p.icon, correct: p.race ? p.race.correct : 0, place: p.race ? p.race.place : 0, online: !!p.res })) });
function broadcastRp(r) { const d = rpPayload(r); send(r.host, 'rp', d); players(r).forEach(([, p]) => send(p.res, 'rp', d)); }
function rqPayload(r, p) {
  const { qi, perm } = p.race.cur, q = r.questions[qi];
  return { n: p.race.correct + 1, total: raceTotal(r), correct: p.race.correct, penalties: p.race.penalties, kind: q.kind, meaning: q.meaning,
    text: q.kind === 'sentence' ? q.sentence.before + '___' + q.sentence.after : null, options: perm.map(i => q.options[i]) };
}
const rwPayload = p => Object.assign({}, p.race.wrong, { left: Math.max(0, p.race.penaltyUntil - Date.now()) });
const rfPayload = (r, p) => ({ place: p.race.place, time: p.race.finishedAt, total: raceTotal(r) });
function serveRace(r, p) {
  const rc = p.race; if (!rc) return;
  clearTimeout(rc.timer);
  if (r.state !== 'race' || rc.place || !rc.queue.length) return;
  const qi = rc.queue.shift();
  rc.cur = { qi, perm: shuffle(r.questions[qi].options.map((_, i) => i)) }; rc.wrong = null;
  send(p.res, 'rq', rqPayload(r, p));
}
function raceAnswer(r, p, choice) {
  const rc = p.race;
  if (!rc || !rc.cur) return { error: 'wait' };
  const { qi, perm } = rc.cur;
  if (!Number.isInteger(choice) || choice < 0 || choice >= perm.length) return { error: 'Invalid' };
  const q = r.questions[qi], ok = perm[choice] === q.correct;
  rc.cur = null; rc.lastAt = Date.now();
  if (ok) {
    rc.correct++;
    if (rc.correct >= raceTotal(r)) {
      rc.place = ++r.finishCount; rc.finishedAt = Date.now() - r.raceStart;
      send(p.res, 'rf', rfPayload(r, p)); broadcastRp(r); checkRaceEnd(r);
      return { ok: true, correct: true };
    }
    send(p.res, 'rok', { choice }); broadcastRp(r);
    rc.timer = setTimeout(() => serveRace(r, p), 450);
    return { ok: true, correct: true };
  }
  rc.penalties++; addReview(p, q, perm[choice]);
  rc.queue.splice(Math.min(rc.queue.length, 2 + crypto.randomInt(3)), 0, qi);   // the missed question comes back later
  const ms = r.settings.penalty * 1000;
  rc.penaltyUntil = Date.now() + ms;
  rc.wrong = { kind: q.kind, meaning: q.meaning, sentence: q.sentence, picked: choice, correct: perm.indexOf(q.correct), penalty: ms,
    options: perm.map(i => ({ verb: q.options[i], meanings: q.optMeanings[i], correct: i === q.correct })) };
  send(p.res, 'rw', rwPayload(p));
  rc.timer = setTimeout(() => serveRace(r, p), ms);
  return { ok: true, correct: false };
}
function raceRanking(r) {
  return players(r).map(([, p]) => ({ name: p.name, icon: p.icon, correct: p.race ? p.race.correct : 0, place: p.race ? p.race.place : 0, time: p.race ? p.race.finishedAt : 0, lastAt: p.race ? p.race.lastAt : 0 }))
    .sort((a, b) => (a.place && b.place) ? a.place - b.place : a.place ? -1 : b.place ? 1 : b.correct - a.correct || a.lastAt - b.lastAt)
    .map((x, i) => ({ name: x.name, icon: x.icon, correct: x.correct, place: x.place, time: x.time, rank: i + 1 }));
}
const rendPayload = (r, p) => ({ total: raceTotal(r), ranking: r.raceRanking || raceRanking(r), review: p ? p.review || [] : undefined });
function endRace(r) {
  if (r.state !== 'race') return;
  players(r).forEach(([, p]) => { if (p.race) clearTimeout(p.race.timer); });
  r.raceRanking = raceRanking(r); r.state = 'end';
  send(r.host, 'rend', rendPayload(r)); players(r).forEach(([, p]) => send(p.res, 'rend', rendPayload(r, p)));
}
function checkRaceEnd(r) {
  if (r.state !== 'race') return;
  const online = players(r).filter(([, p]) => p.res);
  if (online.length && online.every(([, p]) => p.race && p.race.place)) endRace(r);
}
function startRace(r, count) {
  clearTimeout(r.timer);
  r.settings.count = clamp('count', count, r.settings.count);
  r.questions = pickEntries(r, r.settings.count).map(buildQuestion);
  r.mode = 'race'; r.state = 'race'; r.raceStart = Date.now(); r.finishCount = 0; r.raceRanking = null;
  players(r).forEach(([, p]) => { p.review = []; initRacer(r, p); });
  broadcastRp(r);
  players(r).forEach(([, p]) => serveRace(r, p));
}

// ---------- http ----------
function readBody(req) {
  return new Promise(resolve => {
    let b = '';
    req.on('data', c => { b += c; if (b.length > 5000) req.destroy(); });
    req.on('end', () => { try { resolve(JSON.parse(b || '{}')); } catch (e) { resolve({}); } });
  });
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const hostRoom = body => { const r = rooms[body.code]; return r && r.hostKey === body.hostKey ? r : null; };
function applySettings(r, b) {
  ['answerTime', 'revealTime', 'count', 'penalty'].forEach(k => { if (b[k] !== undefined) r.settings[k] = clamp(k, b[k], r.settings[k]); });
  if (r.state === 'lobby' && (b.mode === 'classic' || b.mode === 'race')) r.settings.mode = b.mode;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;

  if (req.method === 'POST') {
    const b = await readBody(req);
    if (p === '/api/create') {
      const code = newCode(), hostKey = id();
      rooms[code] = { code, hostKey, host: null, players: {}, state: 'lobby', questions: [], index: 0, answers: {}, used: new Set(), settings: { mode: 'classic', answerTime: LIMITS.answerTime[2], revealTime: LIMITS.revealTime[2], count: LIMITS.count[2], penalty: LIMITS.penalty[2] }, created: Date.now(), touched: Date.now() };
      applySettings(rooms[code], b);
      return json(res, 200, { code, hostKey });
    }
    if (p === '/api/join') {
      const r = rooms[String(b.code || '').trim()];
      const nm = String(b.name || '').trim().replace(/\s+/g, ' ').slice(0, 16);
      if (!r) return json(res, 404, { error: 'Game not found. Check the code.' });
      if (!nm) return json(res, 400, { error: 'Enter a name.' });
      r.touched = Date.now();
      const found = players(r).find(([, x]) => x.name.toLowerCase() === nm.toLowerCase());
      if (found) {
        const [pid, x] = found;
        if (x.res && !x.afk) return json(res, 400, { error: 'That name is in use by a connected player. Pick another name.' });
        return json(res, 200, { pid, resumed: true, name: x.name });
      }
      const pid = id();
      r.players[pid] = { name: nm, score: 0, res: null, misses: 0, afk: false, choice: null, lastOk: false, lastPts: 0, icon: pickIcon(r), race: null, review: [], pSeen: null };
      if (r.state === 'race') { initRacer(r, r.players[pid]); serveRace(r, r.players[pid]); }
      return json(res, 200, { pid, resumed: false, name: nm });
    }
    if (p === '/api/start') {
      const r = hostRoom(b); if (!r) return json(res, 403, { error: 'Not allowed' });
      if (r.state !== 'lobby') return json(res, 400, { error: 'Already started' });
      applySettings(r, b);
      if (!players(r).some(([, x]) => x.res)) return json(res, 400, { error: 'Wait for at least one player to join.' });
      if (r.settings.mode === 'race') startRace(r, r.settings.count); else startGame(r, r.settings.count);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/settings') {
      const r = hostRoom(b); if (!r) return json(res, 403, { error: 'Not allowed' });
      applySettings(r, b);
      if (b.mode && r.state === 'lobby') broadcastLobby(r);
      return json(res, 200, r.settings);
    }
    if (p === '/api/skip') {
      const r = hostRoom(b); if (!r) return json(res, 403, { error: 'Not allowed' });
      if (r.state === 'question') reveal(r); else if (r.state === 'reveal') next(r);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/newgame') {
      const r = hostRoom(b); if (!r) return json(res, 403, { error: 'Not allowed' });
      clearTimeout(r.timer);
      applySettings(r, b);
      for (const [pid, x] of players(r)) { if (x.race) clearTimeout(x.race.timer); x.race = null; x.review = []; if (!x.res) delete r.players[pid]; else { x.score = 0; x.misses = 0; x.afk = false; x.choice = null; x.lastOk = false; x.lastPts = 0; } }
      r.state = 'lobby'; r.questions = []; r.answers = {}; r.index = 0; r.raceRanking = null;
      broadcastLobby(r);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/practice') {
      const r = rooms[b.code]; const x = r && r.players[b.pid];
      if (!x) return json(res, 400, { error: 'Closed' });
      const idx = pickPractice(x), q = buildQuestion(idx);
      return json(res, 200, { kind: q.kind, meaning: q.meaning, sentence: q.sentence, text: q.kind === 'sentence' ? q.sentence.before + '___' + q.sentence.after : null,
        options: q.options, correct: q.correct, optMeanings: q.optMeanings, example: DATA[idx].example });
    }
    if (p === '/api/endrace') {
      const r = hostRoom(b); if (!r) return json(res, 403, { error: 'Not allowed' });
      endRace(r);
      return json(res, 200, { ok: true });
    }
    if (p === '/api/ranswer') {
      const r = rooms[b.code]; const x = r && r.players[b.pid];
      if (!x || r.state !== 'race') return json(res, 400, { error: 'Closed' });
      return json(res, 200, raceAnswer(r, x, b.choice));
    }
    if (p === '/api/answer') {
      const r = rooms[b.code]; const x = r && r.players[b.pid];
      if (!x || r.state !== 'question') return json(res, 400, { error: 'Closed' });
      if (r.answers[b.pid] || !Number.isInteger(b.choice) || b.choice < 0 || b.choice >= r.q.options.length) return json(res, 400, { error: 'Invalid' });
      const ms = Date.now() - r.startAt;
      if (ms > r.qTime * 1000 + 500) return json(res, 400, { error: 'Too late' });
      r.answers[b.pid] = { choice: b.choice, ms }; x.choice = b.choice;
      x.afk = false; x.misses = 0;
      json(res, 200, { ok: true });
      checkAllAnswered(r);
      return;
    }
    return json(res, 404, { error: 'Unknown' });
  }

  if (req.method === 'GET' && p === '/api/time') return json(res, 200, { t: Date.now() });

  if (req.method === 'GET' && p === '/api/events') {
    const r = rooms[url.searchParams.get('code')];
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive', 'X-Accel-Buffering': 'no' });
    if (!r) { send(res, 'gone', {}); return res.end(); }
    r.touched = Date.now();
    const hb = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 20000);
    const pid = url.searchParams.get('pid');
    if (url.searchParams.get('hostKey') === r.hostKey) {
      r.host = res; syncTo(r, res, null);
      req.on('close', () => { clearInterval(hb); if (r.host === res) r.host = null; });
    } else if (r.players[pid]) {
      const x = r.players[pid];
      if (x.res && x.res !== res) { try { x.res.end(); } catch (e) {} }
      x.res = res;
      send(res, 'joined', { name: x.name });
      syncTo(r, res, x);
      if (r.state === 'lobby') broadcastLobby(r); else if (r.state === 'race') broadcastRp(r); else checkAllAnswered(r);
      req.on('close', () => {
        clearInterval(hb);
        if (r.players[pid] && r.players[pid].res === res) {
          r.players[pid].res = null;
          if (r.state === 'lobby') broadcastLobby(r); else if (r.state === 'race') { broadcastRp(r); checkRaceEnd(r); } else checkAllAnswered(r);
        }
      });
    } else { send(res, 'gone', {}); clearInterval(hb); return res.end(); }
    return;
  }

  const name = p === '/' ? 'index.html' : p === '/host' ? 'host.html' : path.basename(p);
  const TYPES = { 'index.html': 'text/html; charset=utf-8', 'host.html': 'text/html; charset=utf-8', 'style.css': 'text/css', 'music.js': 'text/javascript', 'common.js': 'text/javascript' };
  if (!TYPES[name]) { res.writeHead(404); return res.end('Not found'); }
  const found = [path.join(__dirname, 'public', name), path.join(__dirname, name)].find(f => fs.existsSync(f));
  if (!found) { res.writeHead(404); return res.end('Not found: ' + name + ' is missing from your repository'); }
  res.writeHead(200, { 'Content-Type': TYPES[name] });
  fs.createReadStream(found).pipe(res);
});

setInterval(() => { for (const c in rooms) if (Date.now() - rooms[c].touched > 6 * 3600e3) { clearTimeout(rooms[c].timer); delete rooms[c]; } }, 600000).unref();
if (require.main === module) server.listen(PORT, () => console.log('Listening on ' + PORT + ' with ' + DATA.length + ' phrasal verbs'));
module.exports = { findBlank, buildQuestion, DATA, similar, detectForm, matchOption, inflect };
