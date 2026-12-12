const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const post = (u, b) => fetch(u, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
const $ = id => document.getElementById(id);
const fmt = ms => { const s = ms / 1000; return Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0'); };
const boardHtml = (b, me) => b.map((p, i) => `<div class="row ${p.afk ? 'afk' : ''}"><span>${i + 1}. ${esc(p.name)}${p.name === me ? ' (you)' : ''}${p.afk ? ' · AFK' : ''}${p.online === false ? ' · offline' : ''}</span><b>${p.score}</b></div>`).join('');
const barHtml = (time, left) => `<div class="bar"><i style="animation-duration:${time}s;animation-delay:-${Math.max(0, time - left)}s"></i></div>`;
const promptHtml = d => d.kind === 'sentence' ? `Which one fits the blank?<div class="q">${esc(d.text)}</div>` : `Which phrasal verb means:<div class="q">${esc(d.meaning)}</div>`;
const headSentence = d => d.kind === 'sentence' ? `<div class="q">${esc(d.sentence.before)}<mark>${esc(d.sentence.hit)}</mark>${esc(d.sentence.after)}</div>` : `<div class="q">${esc(d.meaning)}</div>`;
const revealOpts = (opts, picked, counts) => `<div class="opts">${opts.map((o, i) => `<div class="opt o${i} ${o.correct ? 'correct' : 'wrong'} ${picked === i ? 'mine' : ''}"><b>${esc(o.verb)}</b><small>${o.meanings.map(esc).join(' · ')}</small>${counts ? `<small>${o.count} chose this</small>` : ''}</div>`).join('')}</div>`;

let _tm = null;
function stopTimer() { clearInterval(_tm); document.body.classList.remove('flash'); const n = $('num'); if (n) n.classList.remove('urgent'); }
function runTimer(time, left, flash = true) {       // number countdown; at 30% left the number and the screen sides flash
  stopTimer();
  const end = Date.now() + left * 1000;
  const upd = () => {
    const rem = Math.max(0, (end - Date.now()) / 1000), n = $('num');
    if (n) n.textContent = Math.ceil(rem);
    if (flash && rem <= 0.3 * time) { document.body.classList.add('flash'); if (n) n.classList.add('urgent'); }
    if (rem <= 0) clearInterval(_tm);
  };
  upd(); _tm = setInterval(upd, 200);
}
function countdown(ms) {                            // penalty countdown (no flashing)
  stopTimer();
  const end = Date.now() + ms;
  const upd = () => { const n = $('num'); if (n) n.textContent = (Math.max(0, end - Date.now()) / 1000).toFixed(1); if (Date.now() >= end) clearInterval(_tm); };
  upd(); _tm = setInterval(upd, 100);
}

// race track: one icon per player, moves along the bar as they answer correctly
const _icons = {};
function drawTrack(d, me) {
  const top = $('top');
  if (!top.firstChild) { top.innerHTML = '<div class="lane"><span class="fin">🏁</span></div>'; for (const k in _icons) delete _icons[k]; }
  const lane = top.firstChild;
  d.players.forEach((p, i) => {
    let el = _icons[p.name];
    if (!el) { el = document.createElement('div'); el.className = 'ric'; lane.appendChild(el); _icons[p.name] = el; }
    el.className = 'ric' + (p.name === me ? ' me' : '') + (p.online ? '' : ' off');
    el.innerHTML = `<span>${p.icon}</span><small>${esc(p.name.slice(0, 8))}${p.place ? ' #' + p.place : ''}</small>`;
    el.style.left = `calc((100% - 4.2em) * ${p.correct / d.total})`;
    el.style.top = (i % 3) * 33.3 + '%';
  });
}
function clearTrack() { const t = $('top'); if (t) t.innerHTML = ''; for (const k in _icons) delete _icons[k]; }
const rankHtml = (d, me) => d.ranking.map(r => `<div class="row"><span>${r.rank}. ${r.icon} ${esc(r.name)}${r.name === me ? ' (you)' : ''}</span><b>${r.place ? fmt(r.time) : r.correct + '/' + d.total}</b></div>`).join('');
