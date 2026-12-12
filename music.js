const Music = (() => {
  const BPM = 128, STEP = 60 / BPM / 4;               // 16th-note length in seconds
  const CHORDS = [[69, 72, 76], [65, 69, 72], [72, 76, 79], [67, 71, 74]]; // Am F C G (lead octave)
  const BASS = [45, 41, 48, 43];
  const mf = m => 440 * Math.pow(2, (m - 69) / 12);
  let ctx = null, master = null, noiseBuf = null, offset = 0, nextStep = 0, timer = null, running = false;
  let muted = false;
  try { muted = localStorage.getItem('pvmute') === '1'; } catch (e) {}

  async function syncClock() {
    let best = null;
    for (let i = 0; i < 6; i++) {
      try {
        const t0 = Date.now();
        const r = await fetch('/api/time', { cache: 'no-store' });
        const j = await r.json();
        const t1 = Date.now();
        const rtt = t1 - t0;
        if (!best || rtt < best.rtt) best = { rtt, off: j.t + rtt / 2 - t1 };
      } catch (e) {}
    }
    if (best) offset = best.off;
  }
  const serverNow = () => (Date.now() + offset) / 1000;

  function tone(type, freq, t, dur, vol) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + dur + 0.05);
  }
  function kick(t) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.12);
    g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
    o.connect(g); g.connect(master); o.start(t); o.stop(t + 0.2);
  }
  function hat(t, vol) {
    const s = ctx.createBufferSource(), g = ctx.createGain(), f = ctx.createBiquadFilter();
    s.buffer = noiseBuf; f.type = 'highpass'; f.frequency.value = 7000;
    g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    s.connect(f); f.connect(g); g.connect(master); s.start(t); s.stop(t + 0.06);
  }
  function playStep(step, t) {
    const i = step % 16, bar = Math.floor(step / 16) % 8, chord = CHORDS[bar % 4], second = bar >= 4;
    if (i % 4 === 0) kick(t);
    if (i % 2 === 1) hat(t, 0.25);
    if (i % 4 === 0) tone('triangle', mf(BASS[bar % 4]), t, STEP * 3.5, 0.55);
    if (i % 4 === 2) tone('triangle', mf(BASS[bar % 4] + 12), t, STEP * 1.8, 0.3);
    const idx = [0, 1, 2, 1][i % 4];
    const note = chord[idx] + (second && i >= 8 ? 12 : 0);
    tone('square', mf(note), t, STEP * 1.6, 0.12);
    if (second && i % 8 === 0) tone('square', mf(chord[2] + 12), t, STEP * 6, 0.07);
  }
  function tick() {
    if (!running || !ctx || muted) return;
    const now = serverNow();
    const horizon = now + 0.35;
    while (nextStep * STEP <= horizon) {
      const t = ctx.currentTime + (nextStep * STEP - now);
      if (t >= ctx.currentTime - 0.005) playStep(nextStep, Math.max(t, ctx.currentTime));
      nextStep++;
    }
  }
  async function start() {
    if (running) { if (ctx && ctx.state === 'suspended') ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    running = true;
    ctx = new AC();
    master = ctx.createGain(); master.gain.value = muted ? 0 : 0.18; master.connect(ctx.destination);
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.1, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0); for (let k = 0; k < d.length; k++) d[k] = Math.random() * 2 - 1;
    await syncClock();
    nextStep = Math.ceil(serverNow() / STEP);
    timer = setInterval(tick, 100);
  }
  function setMuted(m) {
    muted = m;
    try { localStorage.setItem('pvmute', m ? '1' : '0'); } catch (e) {}
    if (master) master.gain.value = m ? 0 : 0.18;
    if (!m && ctx) { if (ctx.state === 'suspended') ctx.resume(); nextStep = Math.ceil(serverNow() / STEP); }
    const b = document.getElementById('mbtn'); if (b) b.textContent = m ? '🔇' : '🔊';
  }
  function init() {
    const b = document.createElement('button');
    b.id = 'mbtn'; b.title = 'Music on/off'; b.textContent = muted ? '🔇' : '🔊';
    b.onclick = e => { e.stopPropagation(); if (!running) start(); setMuted(!muted); };
    document.body.appendChild(b);
    const first = () => { document.removeEventListener('pointerdown', first); document.removeEventListener('keydown', first); if (!muted) start(); };
    document.addEventListener('pointerdown', first); document.addEventListener('keydown', first);
  }
  if (typeof document !== 'undefined') init();
  return { start, setMuted, _tick: tick, _playStep: playStep };
})();
