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
    // purr: a low buzz (about 25 pulses a second) swelling on each breath in and out
    const o = ctx.createOscillator(); o.type = "sawtooth"; o.frequency.value = 25;
    const lp = ctx.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 260;
    const pg = ctx.createGain(); pg.gain.value = 0;
    const breath = ctx.createOscillator(); breath.frequency.value = 1 / 2.2;
    const depth = ctx.createGain(); depth.gain.value = 0;
    breath.connect(depth).connect(pg.gain);
    o.connect(lp).connect(pg).connect(master); o.start(); breath.start();
    purr = { pg, depth, level: 0 };
  }
  for (const ev of ["pointerdown", "keydown", "touchstart"]) addEventListener(ev, start, { capture: true, passive: true });

  const ready = () => ctx && on && ctx.state === "running";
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
    // a little questioning "mrrp?" (waking up): a buzzy voice through a mouth-like filter, pitch rising
    mrrp() {
      if (!ready()) return;
      const bp = ctx.createBiquadFilter(); bp.type = "bandpass"; bp.frequency.value = 1100; bp.Q.value = 3;
      const t = ctx.currentTime, o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(330, t); o.frequency.linearRampToValueAtTime(300, t + 0.08); o.frequency.exponentialRampToValueAtTime(560, t + 0.3);
      bp.frequency.setValueAtTime(700, t); bp.frequency.linearRampToValueAtTime(1500, t + 0.3);
      g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.22, t + 0.04);
      g.gain.setValueAtTime(0.22, t + 0.22); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      o.connect(bp).connect(g).connect(master); o.start(t); o.stop(t + 0.4);
    },
    // purr level 0..1 (eased)
    purr(level) {
      if (!purr || Math.abs(level - purr.level) < 0.01) return;
      purr.level = level;
      const t = ctx.currentTime;
      purr.pg.gain.setTargetAtTime(0.11 * level, t, 0.4);
      purr.depth.gain.setTargetAtTime(0.07 * level, t, 0.4);
    },
  };
  // the buttons, and M to mute
  addEventListener("DOMContentLoaded", () => {
    FC.sound.setOn(on);
    document.querySelectorAll(".mute-btn").forEach((b) => b.addEventListener("click", (e) => { start(); FC.sound.setOn(!on); e.currentTarget.blur(); }));
  });
  addEventListener("keydown", (e) => {
    if ((e.key === "m" || e.key === "M") && !e.ctrlKey && !e.metaKey && !e.altKey && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) FC.sound.setOn(!on);
  });
})();
