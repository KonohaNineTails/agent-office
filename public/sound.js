// All sound in the office is made here by the browser: no recordings or samples. The music is composed as it plays,
// from a few chord patterns and a melody that wanders and repeats its own ideas.
const hz = n => 440 * 2 ** ((n - 69) / 12), pick = a => a[Math.floor(Math.random() * a.length)], BEAT = 60 / 74;
// Chords as note numbers: bass first, then the soft keys on top. Each row is four bars.
const PARTS = [
  [[41, 57, 60, 64, 67], [38, 57, 60, 65, 69], [43, 58, 62, 65, 69], [36, 58, 62, 64, 69]],
  [[46, 57, 62, 65, 69], [45, 55, 60, 64, 67], [43, 58, 62, 65, 70], [41, 57, 60, 64, 69]],
  [[38, 57, 60, 64, 65], [46, 58, 62, 65, 69], [41, 57, 60, 65, 67], [36, 55, 60, 64, 67]] ];
const SCALE = [65, 67, 69, 72, 74, 77, 79, 81];

export class Sound {
  constructor(vol = { music: .5, fx: .6 }) { this.vol = vol; this.place = { music: 1, tone: 1, fire: 0 }; this.awake = true; }
  // Browsers allow sound only after a click or key press, so this runs on the first one.
  start(ctx = new AudioContext()) {
    if (this.ctx) return; const c = this.ctx = ctx, gain = (v, to) => { const g = c.createGain(); g.gain.value = v; g.connect(to); return g; };
    const out = c.createDynamicsCompressor(); out.threshold.value = -14; out.ratio.value = 5; out.connect(c.destination);
    this.fx = gain(this.vol.fx, out); this.music = gain(0, out); this.tone = c.createBiquadFilter(); this.tone.type = 'lowpass'; this.tone.frequency.value = 5200; this.tone.connect(this.music);
    const n = this.noise = c.createBuffer(1, c.sampleRate * 2, c.sampleRate), d = n.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    const room = c.createBuffer(2, c.sampleRate * 1.8, c.sampleRate); for (const ch of [0, 1]) { const r = room.getChannelData(ch); for (let i = 0; i < r.length; i++) r[i] = (Math.random() * 2 - 1) * (1 - i / r.length) ** 3; }
    const verb = c.createConvolver(); verb.buffer = room; this.wet = gain(.35, verb); verb.connect(this.tone);
    this.fire = gain(0, this.fx); const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = n; s.loop = true; f.type = 'lowpass'; f.frequency.value = 320; s.connect(f).connect(this.fire); s.start(); // the fire's low rumble
    this.next = c.currentTime + .4; this.bar = 0; this.pop = 0; this.mix(1.5);
  }
  mix(t = .5) {
    if (!this.ctx) return; const now = this.ctx.currentTime, to = (p, v) => p.setTargetAtTime(v, now, t);
    to(this.music.gain, this.awake ? this.vol.music * this.place.music * 1.7 : 0); to(this.tone.frequency, 900 + 4300 * this.place.tone); to(this.fx.gain, this.vol.fx); to(this.fire.gain, this.awake ? this.place.fire * .25 : 0);
  }
  setVol(k, v) { this.vol[k] = v; this.mix(.05); }
  setPlace(p) { const o = this.place; if (Math.abs(o.music - p.music) + Math.abs(o.tone - p.tone) + Math.abs(o.fire - p.fire) < .03) return; this.place = p; this.mix(); }
  setAwake(v) { this.awake = v; this.mix(.2); }

  tick(ahead = 1.4) { // call often; writes the music a little ahead of time
    const c = this.ctx; if (!c || c.state === 'suspended') return;
    if (this.awake && this.place.fire > .05 && this.vol.fx && c.currentTime > this.pop) { this.pop = c.currentTime + .06 + Math.random() * .5; this.hiss(c.currentTime, .02, 1800 + Math.random() * 2500, .25 * this.place.fire * Math.random(), 'bandpass'); }
    if (!this.awake || !this.vol.music) { this.next = Math.max(this.next, c.currentTime + .1); return; }
    if (this.next < c.currentTime - .1) this.next = c.currentTime + .1; // the computer was asleep
    while (this.next < c.currentTime + ahead) { this.writeBar(this.next); this.next += 4 * BEAT; }
  }
  writeBar(t) {
    const b = this.bar++, i = b % 4; if (i === 0) { this.part = b % 16 === 0 ? PARTS[0] : pick(PARTS); this.drums = b >= 4 && Math.random() < .85; this.quiet = Math.random() < .25; }
    const [bass, ...keys] = this.part[i], swing = k => t + (k + (k % 1 ? .08 : 0)) * BEAT;
    keys.forEach((n, k) => { this.key(swing(0) + k * .025, n, 2.6 * BEAT, .055); if (Math.random() < .5) this.key(swing(2.5), n, 1.3 * BEAT, .032); });
    this.low(swing(0), bass, 1.6 * BEAT); this.low(swing(2.5), Math.random() < .3 ? bass + 7 : bass, BEAT);
    // Bars 1 and 3 share an idea, bars 2 and 4 answer it.
    if (i === 0 || i === 1 || !this.idea) { let at = Math.floor(Math.random() * 5) + 1; const l = []; for (let k = i ? 1 : .5; k < 4; k += pick([.5, 1, 1, 1.5])) { at = Math.max(0, Math.min(7, at + pick([-2, -1, -1, 0, 1, 1, 2]))); if (Math.random() < .72) l.push([k, at]); } (this.idea ??= [])[i % 2] = l; }
    if (!this.quiet) for (const [k, at] of this.idea[i % 2] ?? []) this.bell(swing(k), SCALE[i === 3 && k > 2.4 ? 0 : at], .05);
    if (this.drums) { for (const k of [0, 2.5]) this.kick(swing(k)); for (const k of [1, 3]) this.hiss(swing(k), .09, 1900, .05, 'bandpass', this.tone); for (let k = 0; k < 4; k += .5) this.hiss(swing(k), .03, 7500, k % 1 ? .012 : .02, 'highpass', this.tone); }
  }
  env(t, peak, attack, len, to) { const g = this.ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(peak, t + attack); g.gain.exponentialRampToValueAtTime(.0001, t + attack + len); g.connect(to); return g; }
  osc(type, f, t, len, to, f2) { const o = this.ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t); if (f2) o.frequency.exponentialRampToValueAtTime(f2, t + len); o.connect(to); o.start(t); o.stop(t + len + .05); return o; }
  key(t, n, len, v) { const e = this.env(t, v, .012, len, this.tone); e.connect(this.wet); const m = this.env(t, hz(n) * 1.1, .005, .35, this.ctx.createGain()), o = this.osc('sine', hz(n), t, len, e); this.osc('sine', hz(n) * 2, t, .5, m); m.connect(o.frequency); }
  bell(t, n, v) { const e = this.env(t, v, .008, 1.3, this.tone); e.connect(this.wet); this.osc('triangle', hz(n), t, 1.3, e); this.osc('sine', hz(n + 12), t, 1.3, this.env(t, v * .25, .004, .4, e)); }
  low(t, n, len) { this.osc('triangle', hz(n), t, len, this.env(t, .15, .02, len, this.tone)); }
  kick(t) { this.osc('sine', 110, t, .16, this.env(t, .22, .003, .17, this.tone), 45); }
  hiss(t, len, freq, v, type = 'lowpass', to = this.fx, f2) { const s = this.ctx.createBufferSource(), f = this.ctx.createBiquadFilter(); s.buffer = this.noise; f.type = type; f.frequency.setValueAtTime(freq, t); if (f2) f.frequency.exponentialRampToValueAtTime(f2, t + len); s.connect(f).connect(this.env(t, v, .004, len, to)); s.start(t, Math.random()); s.stop(t + len + .05); }

  // Short sounds. They do nothing until sound is allowed.
  play(name, ...a) { if (!this.ctx || this.ctx.state === 'suspended' || !this.vol.fx) return; this[`_${name}`](this.ctx.currentTime + .005, ...a); }
  tune(t, notes, gap, v) { notes.forEach((n, i) => { const e = this.env(t + i * gap, v, .006, .5, this.fx); this.osc('triangle', hz(n), t + i * gap, .5, e); this.osc('sine', hz(n + 12), t + i * gap, .3, this.env(t + i * gap, v * .3, .004, .25, this.fx)); }); }
  _step(t, run, soft) { const v = (run ? .75 : .5) * (.8 + Math.random() * .4); this.hiss(t, .045, soft ? 420 : 900 + Math.random() * 300, v); this.osc('sine', (soft ? 85 : 130) + Math.random() * 20, t, .06, this.env(t, v * .9, .002, .06, this.fx), 60); }
  _dash(t) { this.hiss(t, .22, 500, .4, 'bandpass', this.fx, 3800); this.hiss(t + .16, .35, 1500, .38, 'lowpass', this.fx, 180); this.osc('sine', 190, t + .16, .2, this.env(t + .16, .22, .004, .2, this.fx), 55); }
  _click(t) { this.osc('triangle', 620, t, .05, this.env(t, .4, .002, .05, this.fx), 410); this.hiss(t, .015, 3500, .2, 'bandpass'); }
  _tap(t) { this.osc('sine', 420, t, .09, this.env(t, .28, .003, .09, this.fx), 560); }
  _chirp(t) { for (const k of [0, .11]) this.osc('triangle', 780 + k * 1800, t + k, .09, this.env(t + k, .13, .01, .08, this.fx), 1250 + k * 1500); }
  _needs(t) { this.tune(t, [77, 72, 77, 81], .14, .17); }
  _done(t) { this.tune(t, [69, 74, 77], .11, .1); }
}
