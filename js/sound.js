// Sound effects, all made on the spot with the Web Audio API (no sound files): wind that grows with falling
// speed, a landing thump that grows with the impact, a chime for a perfect landing, a cartoon "boing" for a
// splat, a purr while the menu cat sleeps (and after a perfect landing), and a little "mrrp?" when it wakes.
// Browsers only allow sound after the first click or key press, so nothing starts before that.
// Mute: any button with class "mute-btn" toggles it; the choice is kept (localStorage "fallingcat.sound").
(function () {
  const FC = (window.FC = window.FC || {});
  const KEY = "fallingcat.sound";
  let on = true;
  try { on = localStorage.getItem(KEY) !== "false"; } catch {}
  let ctx = null, master = null, wind = null, purr = null;

  function start() {
    if (ctx) { if (ctx.state === "suspended") ctx.resume(); return; }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    master = ctx.createGain();
    master.gain.value = on ? 1 : 0;
    master.connect(ctx.destination);
    // 2 s of white noise, looped, for the wind (and the thump's crunch)
    const buf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    FC.sound.noise = buf;
    // wind: band-passed noise, louder and brighter the faster the cat falls
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;
    const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 0.7; bp.frequency.value = 300;
    const g = ctx.createGain(); g.gain.value = 0;
    src.connect(bp).connect(g).connect(master); src.start();
    wind = { bp, g };
    // purr: soft breathy rumble (filtered noise) beating about 25 times a second, swelling on each breath in and out
    const pn = ctx.createBufferSource(); pn.buffer = buf; pn.loop = true;
    const pbp = ctx.createBiquadFilter(); pbp.type = "bandpass"; pbp.frequency.value = 380; pbp.Q.value = 0.9;
    const pulse = ctx.createGain(); pulse.gain.value = 0.5;
    const beat = ctx.createOscillator(); beat.frequency.value = 25;
    const beatDepth = ctx.createGain(); beatDepth.gain.value = 0.5;
    beat.connect(beatDepth).connect(pulse.gain);
    const pg = ctx.createGain(); pg.gain.value = 0;
    const breath = ctx.createOscillator(); breath.frequency.value = 1 / 2.2;
    const depth = ctx.createGain(); depth.gain.value = 0;
    breath.connect(depth).connect(pg.gain);
    pn.connect(pbp).connect(pulse).connect(pg).connect(master); pn.start(0, 0.7); beat.start(); breath.start();
    purr = { pg, depth, level: 0, synth: pulse };
    // Real recordings (CC0, public domain; see sounds/CREDITS.txt), loaded now: a loud meow for the drop, a
    // meow rolling into a purr for waking up, and a sleepy purr loop that replaces the made-up purr once it arrives.
    // Until a file has loaded (or if it fails), the made-up voices above stand in.
    const load = (name) => fetch(`sounds/${name}`).then((r) => r.arrayBuffer()).then((b) => new Promise((ok, no) => ctx.decodeAudioData(b, ok, no)))
      .then((buffer) => { // each scaled to a peak of 1, so the volumes below are the loudest each one gets
        let pk = 0; for (let c = 0; c < buffer.numberOfChannels; c++) for (const v of buffer.getChannelData(c)) pk = Math.max(pk, Math.abs(v));
        return { buffer, gain: 1 / Math.max(pk, 1e-3) };
      }).catch(() => null);
    load("meow.mp3").then((x) => x && (rec.cry = [{ ...x, at: 0.11 }])); // (at: skips the quiet before the meow)
    load("mewpurr.wav").then((x) => (rec.mrrp = x));
    load("purr.wav").then((x) => {
      if (!x) return;
      const src = ctx.createBufferSource(); src.buffer = x.buffer; src.loop = true;
      const g = ctx.createGain(); g.gain.value = x.gain * 0.35;
      purr.synth.disconnect(); // the recording takes over (it already rises and falls with the cat's breathing)
      src.connect(g).connect(purr.pg); src.start();
      purr.real = true; purr.level = -1; // (re-applies the current level)
    });
  }
  const rec = { cry: [], mrrp: null };
  function play(r, vol) {
    const s = ctx.createBufferSource(), g = ctx.createGain();
    s.buffer = r.buffer; g.gain.value = r.gain * vol;
    s.connect(g).connect(master); s.start(0, r.at || 0);
  }
  for (const ev of ["pointerdown", "keydown", "touchstart"]) addEventListener(ev, start, { capture: true, passive: true });

  const ready = () => ctx && on && ctx.state === "running";
  // A cat's voice: a buzzy source (the vocal folds) whose pitch follows `pitch` ([seconds, Hz] points), shaped by two
  // mouth resonances (formants f1, f2) gliding from their first to their second value as the mouth opens ("ee" or
  // "mm" to "ow" or "eh"), with an optional shaky vibrato (vib, Hz) and trill (0..1: the rolled "rr" of a chirp).
  function voice(c, dest, { pitch, f1, f2, dur, vol, vib = 0, trill = 0 }) {
    const t = c.currentTime, o = c.createOscillator();
    o.type = "sawtooth";
    o.frequency.setValueAtTime(pitch[0][1], t);
    for (const [dt, f] of pitch.slice(1)) o.frequency.exponentialRampToValueAtTime(f, t + dt);
    const filt = (type, f, q, gain) => { const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.Q.value = q; if (gain) b.gain.value = gain; return b; };
    const hp = filt("highpass", 380, 0.7), p1 = filt("peaking", f1[0], 2.5, 14), p2 = filt("peaking", f2[0], 3, 12), lp = filt("lowpass", 4200, 0.7);
    p1.frequency.linearRampToValueAtTime(f1[1], t + dur * 0.8); p2.frequency.linearRampToValueAtTime(f2[1], t + dur * 0.8);
    const amp = c.createGain(), g = c.createGain();
    amp.gain.value = 1 - trill / 2;
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.03);
    g.gain.setValueAtTime(vol, t + dur - 0.12); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(hp).connect(p1).connect(p2).connect(lp).connect(amp).connect(g).connect(dest);
    const extra = [];
    if (vib) { const l = c.createOscillator(), d = c.createGain(); l.frequency.value = 7; d.gain.value = vib; l.connect(d).connect(o.frequency); extra.push(l); }
    if (trill) { const l = c.createOscillator(), d = c.createGain(); l.frequency.value = 26; d.gain.value = trill / 2; l.connect(d).connect(amp.gain); extra.push(l); }
    for (const n of [o, ...extra]) { n.start(t); n.stop(t + dur + 0.05); }
  }
  // a short tone: frequency glide f0 -> f1 over dur s, sharp attack, exponential fade
  function tone(type, f0, f1, dur, vol, when = 0, dest = master) {
    const t = ctx.currentTime + when, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(vol, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(dest); o.start(t); o.stop(t + dur + 0.05);
    return o;
  }

  FC.sound = {
    _voice: voice, // (for testing offline)
    get on() { return on; },
    setOn(v) {
      on = !!v;
      try { localStorage.setItem(KEY, String(on)); } catch {}
      if (master) master.gain.setTargetAtTime(on ? 1 : 0, ctx.currentTime, 0.03);
      document.querySelectorAll(".mute-btn").forEach((b) => {
        b.textContent = on ? "🔊" : "🔇";
        b.title = on ? "Sound on (M): click to mute" : "Sound off (M): click to turn on";
        b.setAttribute("aria-pressed", String(!on));
      });
    },
    // every frame: speed in m/s (0 = still)
    wind(speed) {
      if (!wind) return;
      const u = Math.min(1, Math.max(0, speed) / 15), t = ctx.currentTime;
      wind.g.gain.setTargetAtTime(0.32 * u ** 1.4, t, 0.08);
      wind.bp.frequency.setTargetAtTime(250 + 900 * u, t, 0.1);
    },
    // paws down: impact in body weights (about 2 for a soft landing, 50+ for a hard one)
    thump(impact) {
      if (!ready()) return;
      const k = Math.min(1, Math.max(0.15, impact / 40));
      tone("sine", 110, 40, 0.18 + 0.15 * k, 0.5 * k + 0.1);
      const n = ctx.createBufferSource(); n.buffer = FC.sound.noise;
      const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 500 + 1500 * k;
      const g = ctx.createGain(), t = ctx.currentTime;
      g.gain.setValueAtTime(0.25 * k, t); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
      n.connect(lp).connect(g).connect(master); n.start(t, Math.random()); n.stop(t + 0.15);
    },
    // a perfect landing: a rising sparkle of bell notes
    chime() {
      if (!ready()) return;
      [1046.5, 1318.5, 1568, 2093].forEach((f, i) => { tone("sine", f, f, 0.7, 0.09, i * 0.07); tone("triangle", 2 * f, 2 * f, 0.25, 0.02, i * 0.07); });
    },
    // a splat: a wobbly falling "boing"
    bonk() {
      if (!ready()) return;
      const o = tone("sine", 520, 140, 0.55, 0.22);
      const lfo = ctx.createOscillator(), dep = ctx.createGain();
      lfo.frequency.value = 14; dep.gain.value = 30;
      lfo.connect(dep).connect(o.frequency); lfo.start(); lfo.stop(ctx.currentTime + 0.6);
    },
    // a little questioning "mrrp?" (waking up): a short chirp, rising at the end, with a rolled "rr"
    mrrp() {
      if (!ready()) return;
      if (rec.mrrp) return play(rec.mrrp, 0.4);
      voice(ctx, master, { pitch: [[0, 520], [0.08, 470], [0.28, 780]], f1: [350, 650], f2: [1300, 2000], dur: 0.32, vol: 0.09, trill: 0.8 });
    },
    // a startled "mrow!" (dropped): rising into a high "ee", then sliding down into "ow", shaky with fright
    meow() {
      if (!ready()) return;
      if (rec.cry.length) return play(rec.cry[Math.floor(Math.random() * rec.cry.length)], 0.45);
      voice(ctx, master, { pitch: [[0, 650], [0.1, 900], [0.35, 820], [0.65, 480]], f1: [450, 800], f2: [2300, 1200], dur: 0.7, vol: 0.085, vib: 25 });
    },
    // purr level 0..1 (eased)
    purr(level) {
      if (!purr || Math.abs(level - purr.level) < 0.01) return;
      purr.level = level;
      const t = ctx.currentTime;
      purr.pg.gain.setTargetAtTime((purr.real ? 1 : 0.7) * level, t, 0.4);
      purr.depth.gain.setTargetAtTime(purr.real ? 0 : 0.4 * level, t, 0.4);
    },
  };
  // Hidden (another tab, minimised), the game stops drawing frames and so stops setting the purr and wind levels:
  // pause all sound then, or a purr started on screen would go on and on in the background.
  document.addEventListener("visibilitychange", () => {
    if (!ctx) return;
    if (document.hidden) ctx.suspend(); else ctx.resume();
  });
  // the buttons, and M to mute
  addEventListener("DOMContentLoaded", () => {
    FC.sound.setOn(on);
    document.querySelectorAll(".mute-btn").forEach((b) => b.addEventListener("click", (e) => { start(); FC.sound.setOn(!on); e.currentTarget.blur(); }));
  });
  addEventListener("keydown", (e) => {
    if ((e.key === "m" || e.key === "M") && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) FC.sound.setOn(!on);
  });
})();
