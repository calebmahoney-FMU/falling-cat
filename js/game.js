// Game loop: modes, levels, falling, landing and scoring.
(function () {
  const { v, mv } = FC.m3;
  const deg = Math.PI / 180;
  const G = 9.81;
  // Simulated seconds per physics sub-step. The engine's 4th-order Magnus integrator is
  // accurate to ~1e-6° per move at 2 ms (tests/engine-tests.html), and 2 ms keeps phones fast.
  const SUBSTEP = 2e-3;
  const FLOAT_HEIGHT = 1.2;
  const CABIN_Y = 1.25; // centre of the zero-g cabin (its floor is just above the ground)
  // Challenge levels: drop height (m), slow-motion factor, random roll spread
  // around upside down (deg), random pitch (deg). A flawless righting from
  // exactly upside down needs ~0.37 s, so the last level (0.42 s fall) is near
  // the cat's physical limit.
  const LEVELS = [
    { height: 3.0, speed: 0.15, spread: 20, pitch: 0 },
    { height: 2.5, speed: 0.15, spread: 35, pitch: 0 },
    { height: 2.0, speed: 0.2, spread: 50, pitch: 0 },
    { height: 1.7, speed: 0.2, spread: 60, pitch: 0 },
    { height: 1.5, speed: 0.25, spread: 70, pitch: 5 },
    { height: 1.3, speed: 0.3, spread: 80, pitch: 8 },
    { height: 1.15, speed: 0.35, spread: 90, pitch: 8 },
    { height: 1.0, speed: 0.4, spread: 90, pitch: 10 },
  ];

  const $ = (id) => document.getElementById(id);
  const renderer = new FC.Renderer($("view"));
  const controls = new FC.Controls($("controls"));
  const touchpad = new FC.TouchPad($("touchpad"), controls); // thumb controls on touch screens
  const plots = FC.Plots ? new FC.Plots($("plots")) : null; // live plots: orientation, angular velocity, angular momentum
  FC.plots = plots; // (for debugging in the console)
  // Phones and tablets: no keyboard, so the thumb controls replace the keys.
  const TOUCH = matchMedia("(hover: none), (pointer: coarse)").matches;

  const game = {
    model: null,
    mode: "challenge",
    level: 0,
    phase: "ready", // ready | falling | absorbing | landed | float
    pilotMem: {}, // autopilot memory (current pitch pump), cleared every drop
    absorb: null, // landing absorption: speed, stroke, impact
    demo: false,
    R: null,
    shape: null,
    height: 2,
    t: 0,
    tTotal: 1,
    pos: [0, 2, 0],
    L: 0,
    watchPose: null, // Watch mode: the starting pose the player set, restored on retry
    log: [], // flight log samples {t, front, back, bend} in degrees
    landings: [], // one record per landing this session (for the guided lessons)
    rightedAt: null, // Watch mode: when the cat first came within 15° of upright
  };

  const MODE_INFO = { // also the hover bubbles on the mode buttons (set below)
    challenge: "You are the cat. Beat 8 levels, each with less time to turn over.",
    free: "You are the cat. Pick the drop height, slow motion and start yourself.",
    float: "You are the cat, floating with no gravity and no clock. Learn the moves.",
    watch: "You set how the cat starts: its tilt, its pose and the drop. The cat decides how to land.",
  };
  document.querySelectorAll("#mode-seg [data-mode]").forEach((b) => (b.dataset.tip = MODE_INFO[b.dataset.mode]));
  // Watch mode's "Starting pose" heading opens and closes its sliders.
  $("body-title").addEventListener("click", () => {
    const sec = $("controls").closest("section");
    if (sec.classList.contains("foldable")) sec.classList.toggle("folded");
  });

  const store = {
    get(k, d) { try { const x = localStorage.getItem("fallingcat." + k); return x === null ? d : JSON.parse(x); } catch { return d; } },
    set(k, x) { try { localStorage.setItem("fallingcat." + k, JSON.stringify(x)); } catch {} },
  };
  // Coats (menu swatches): looks only. "own" is each model's own coat. Each model keeps its own choice.
  const COATS = [
    ["own", "Its own coat", null],
    ["ginger", "Ginger", { fur: "#e0883a", belly: "#f6f0e6", eyes: "#d9a21b" }],
    ["orange-tabby", "Orange tabby", { fur: "#e59a4f", belly: "#f7efe2", eyes: "#c9a227", stripes: "#b05a1e" }],
    ["grey-tabby", "Grey tabby", { fur: "#8f959c", belly: "#ececea", eyes: "#3f7a45", stripes: "#4a4f56" }],
    ["tuxedo", "Tuxedo", { fur: "#26272b", belly: "#f2f2f0", eyes: "#c9d23a" }],
    ["black", "Black", { fur: "#1d1d21", belly: "#25252a", eyes: "#e2b22a" }],
    ["blue", "Blue-grey", { fur: "#7b8592", belly: "#8d97a3", eyes: "#6db35a" }],
    ["white", "White", { fur: "#f2efe9", belly: "#faf8f3", eyes: "#4b8fd9" }],
    ["siamese", "Siamese", { fur: "#eadfca", belly: "#f7f1e6", eyes: "#3b82d6", points: "#4a3426" }],
    ["calico", "Calico", { fur: "#f4efe6", belly: "#f8f4ec", eyes: "#c9a227", patches: ["#d9792b", "#2a2522"] }],
    ["tortie", "Tortoiseshell", { fur: "#1e1917", belly: "#2b2420", eyes: "#d8a23a", patches: ["#d0701f", "#e8b070", "#8e3a14"], mottle: true }],
  ];
  const coats = store.get("coats", {}); // model id -> coat id
  let coatId = "own";
  const useCoat = (modelId) => { // put on this model's chosen coat (before the cat is built)
    coatId = COATS.some(([id]) => id === coats[modelId]) ? coats[modelId] : "own";
    renderer.coat = COATS.find(([id]) => id === coatId)[2];
  };

  // One-time move of saved choices and best scores from the old model letters
  // (A, C, D) to the current ones (A, B, C): C -> B first, then D -> C.
  if (store.get("letters", 1) < 2) {
    const rename = { C: "B", D: "C" };
    const oldModel = store.get("menuModel", null);
    if (rename[oldModel]) store.set("menuModel", rename[oldModel]);
    for (let lvl = 0; lvl < 8; lvl++) {
      const old = { C: store.get(`best.C.L${lvl}`, null), D: store.get(`best.D.L${lvl}`, null) }; // read all before writing
      for (const k of ["C", "D"]) try { localStorage.removeItem(`fallingcat.best.${k}.L${lvl}`); } catch {}
      for (const k of ["C", "D"]) if (old[k] !== null) store.set(`best.${rename[k]}.L${lvl}`, old[k]);
    }
    store.set("letters", 2);
  }

  // ---------- setup ----------
  function initModels() {
    const sel = $("model-select");
    for (const m of FC.models) {
      const o = document.createElement("option");
      o.value = m.id;
      o.textContent = m.inMenu === false ? `${m.name} (lessons)` : m.available ? m.name : `${m.name} (coming soon)`;
      o.disabled = !m.available || m.inMenu === false; // Model 0: shown while a lesson uses it, not pickable
      sel.appendChild(o);
    }
    sel.value = "B";
    sel.addEventListener("change", () => setModel(sel.value));
    setModel("B");
  }

  // Cat size (side panel): the picked size is used everywhere except Challenge and the lessons, which keep
  // the regular cat so their levels and numbers stay the same. Model 0 has no sizes.
  let catSize = store.get("size", "regular");
  const sizeApplies = () => game.mode !== "challenge" && !document.body.classList.contains("in-lesson");
  const sized = (base) => (base.opts && FC.sizedModel ? FC.sizedModel(base, sizeApplies() ? catSize : "regular") : base);
  // Rebuild the cat if the size that should apply changed (mode switch, lesson start or end, new pick).
  function applySize() {
    const base = FC.models.find((m) => m.id === game.model.id);
    if (base && sized(base) !== game.model) setModel(base.id);
  }

  // Size comparison: a twin of another size beside the cat, put through exactly the same shape changes
  // (each sub-step it is stepped with the same shape path), so only its mass distribution differs. It falls
  // alongside at the same height (without air drag every body falls alike; with it, the small difference
  // in fall speed is ignored so the two stay side by side). Off in Challenge and the lessons.
  let twinSize = store.get("twin", "none");
  const TWIN_OFFSET = [-0.41, 0, 0.57]; // beside the cat (to its left in the default camera view), clear of the side panel
  function applyTwin() {
    const base = FC.models.find((m) => m.id === game.model.id);
    const want = sizeApplies() && game.model.opts && twinSize !== "none" && twinSize !== (game.model.size || "regular")
      ? FC.sizedModel(base, twinSize) : null;
    if ((game.twin && game.twin.model) !== want) renderer.setTwin(want);
    game.twin = want ? { model: want, R: game.R.slice() } : null;
  }
  const feetOff = (model, R) => Math.round(Math.max(...FC.sim.feetAngles(model, R, game.shape)) / deg);
  const sizeName = (m) => (FC.CAT_SIZES[m.size || "regular"] || {}).label || "";

  function setModel(id) {
    game.model = sized(FC.models.find((m) => m.id === id));
    $("model-desc").textContent = game.model.description;
    // A Watch-mode starting pose belongs to the old model (other controls): never restore it on the new one.
    game.watchPose = null;
    controls.build(game.model);
    touchpad.build(game.model);
    useCoat(id);
    renderer.setModel(game.model);
    reset();
  }

  const neutralShape = () => FC.sim.neutral(game.model);
  // How far the spine is from straight, in degrees (bend, or twist for a twist-only spine).
  const spineDeg = (s = game.shape) => (game.model.spineAngle ? game.model.spineAngle(s) : s.bend) / deg;

  function startOrientation() {
    if (game.model.kind === "model0") return FC.sim.UPRIGHT.slice(); // Model 0 floats level, leg down
    if (game.mode === "watch") return FC.sim.startR(+$("roll").value, +$("pitch").value);
    let roll = 180, pitch = 0;
    const challenge = game.mode === "challenge";
    if (challenge || $("start").value === "random") {
      const { spread, pitch: maxPitch } = challenge ? LEVELS[game.level] : { spread: 70, pitch: 10 };
      roll = 180 + (Math.random() * 2 - 1) * spread;
      pitch = (Math.random() * 2 - 1) * maxPitch;
    }
    return FC.sim.startR(roll, pitch);
  }

  // Drop heights on the slider: fine steps for short drops, then whole floors
  // (3 m each) up to a high-rise.
  const FLOOR_H = 3;
  const HEIGHTS = [
    ...Array.from({ length: 18 }, (_, i) => +(0.3 + 0.1 * i).toFixed(1)), // 0.3 .. 2.0
    ...Array.from({ length: 12 }, (_, i) => 2.25 + 0.25 * i), // 2.25 .. 5.0
    ...[2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 15, 20, 25, 30].map((f) => f * FLOOR_H),
  ];
  const heightM = () => HEIGHTS[+$("height").value];
  const nearestHeightIndex = (h) => HEIGHTS.reduce((best, x, i) => (Math.abs(x - h) < Math.abs(HEIGHTS[best] - h) ? i : best), 0);
  $("height").max = HEIGHTS.length - 1;
  $("height").value = nearestHeightIndex(2);

  // Challenge drop height for the current level, scaled per model (model A needs far more time to turn over).
  const levelHeight = () => +(LEVELS[game.level].height * (game.model.challengeScale ?? 1)).toFixed(2);

  // Slow-motion factor: set by the level in Challenge, by the slider otherwise.
  // On touch screens Challenge runs 20% slower: thumbs on a pad and buttons are slower than keys.
  const TOUCH_TIME = 0.8;
  const simSpeed = () => (game.mode === "challenge"
    ? Math.min(1, LEVELS[game.level].speed * (game.model.challengeSpeedScale ?? 1) * (TOUCH ? TOUCH_TIME : 1)) : +$("speed").value);

  // ---------- speed bar over the scene ----------
  // Log-scale slider (1/50× .. 1×) so the slow end gets fine control; it drives the
  // panel's slow-motion slider. Pause stops time (not in Challenge, where speed is the level's).
  const SPEED_MIN = 0.02;
  const speedToBar = (sp) => Math.log(sp / SPEED_MIN) / Math.log(1 / SPEED_MIN);
  const barToSpeed = (b) => SPEED_MIN * (1 / SPEED_MIN) ** b;
  const speedLabel = (sp) => (sp >= 0.995 ? "1×" : sp >= 0.1 ? `${sp.toFixed(2)}×` : `1/${Math.round(1 / sp)}×`);

  function setSpeed(sp) {
    $("speed").value = Math.max(SPEED_MIN, Math.min(1, sp));
    updateSetupUi();
  }

  function syncSpeedBar() {
    const sp = simSpeed(), locked = game.mode === "challenge";
    $("speed-bar").value = speedToBar(sp);
    $("speed-bar-out").textContent = speedLabel(sp);
    $("speedbar").classList.toggle("locked", locked);
    $("speedbar").title = locked ? "Challenge levels set their own slow motion" : "";
    document.querySelectorAll("#speedbar [data-speed]").forEach((b) => b.classList.toggle("on", Math.abs(+b.dataset.speed - sp) < 0.005));
    if (locked) game.paused = false;
    $("pause").disabled = locked;
    $("pause").classList.toggle("paused", !!game.paused);
    $("pause").innerHTML = game.paused ? "&#9654;" : "&#10074;&#10074;";
    $("pause").title = game.paused ? "Paused: move the body to see what each move does (time, the fall and the clock stay stopped). Resume (P)" : "Pause (P)";
  }

  function togglePause() {
    if (game.mode === "challenge") return;
    game.paused = !game.paused;
    game.posed = false; // no move made yet in this pause (see poseStep)
    // paused, the player can always pose the body, even when the computer is flying the cat (Watch mode);
    // on resuming, the computer takes over again from wherever it was left
    controls.enabled = game.paused || !game.demo;
    syncSpeedBar();
  }

  $("speed-bar").addEventListener("input", () => setSpeed(barToSpeed(+$("speed-bar").value)));
  document.querySelectorAll("#speedbar [data-speed]").forEach((b) => b.addEventListener("click", () => setSpeed(+b.dataset.speed)));
  $("pause").addEventListener("click", togglePause);

  function reset() {
    hideBanner();
    renderer.react(null); // clear any landing reaction (sparkles, dizzy stars, proud tail)
    game.demo = false;
    controls.enabled = true;
    if (game.mode === "watch") {
      // Keep the pose the player set; after a drop, restore the pose that drop started from.
      if (game.watchPose && game.phase !== "ready") controls.targets = { ...game.watchPose };
      game.shape = { ...controls.targets };
    } else {
      controls.reset();
      game.shape = neutralShape();
    }
    controls.dialStart = game.shape.dir ?? game.shape.phi ?? 0;
    controls.tailStart = game.shape.tail ?? 0;
    game.R = startOrientation();
    game.t = 0;
    game.L = 0;
    game.log = [];
    game.clock = 0; game.Omega = [0, 0, 0]; Object.assign(markHold, { speed: 0, axis: null, L: [0, 0], w: [0, 0] });
    if (plots) plots.reset();
    game.rightedAt = null;
    game.pilotMem = {};
    game.schedPilot = null; // Watch mode: optimized open-loop pilot, set on drop
    game.absorb = null;
    game.height = game.mode === "challenge" ? levelHeight() : heightM();
    game.zg = null; // zero-g run state, set on drop
    game.nar = { timeline: [] }; // narrator: moves so far, {t, title}
    if (game.mode === "float") {
      game.phase = "float";
      game.pos = [0, FLOAT_HEIGHT, 0];
    } else if (zeroG()) {
      game.phase = "ready"; // held in the middle of the cabin until released
      game.pos = [0, CABIN_Y, 0];
    } else {
      game.phase = "ready";
      game.pos = [0, game.height, 0];
    }
    renderer.setCabin(zeroG(), CABIN_Y);
    // Time until the paws reach the ground (approx.), used for the clock and by the autopilot.
    game.tTotal = FC.sim.fallTime(game.model, game.height, airOn());
    game.vy = 0;
    game.mass = FC.sim.totalMass(game.model);
    // In the menu the camera stays on the standing cat (switching models resets the game behind it).
    renderer.setTargetY(menu.open ? MENU_TARGET_Y : game.pos[1], false);
    updateSetupUi();
    applyTwin();
  }

  function drop(demo = false) {
    if (game.mode === "float") {
      if (demo) { game.demo = true; controls.enabled = false; game.pilotMem = {}; }
      return;
    }
    if (game.phase !== "ready") reset();
    game.schedPilot = null;
    if (game.mode === "watch") {
      game.watchPose = { ...controls.targets };
      game.shape = { ...controls.targets };
      demo = true; // the cat flies itself
      const opt = optimizedStart();
      if (opt) {
        // The optimized moves were found from the neutral pose.
        game.shape = neutralShape();
        controls.targets = { ...game.shape };
        game.schedPilot = opt.pilot;
      }
    } else if (demo) {
      controls.reset();
      game.shape = neutralShape();
      controls.dialStart = game.shape.dir ?? game.shape.phi ?? 0;
      controls.tailStart = game.shape.tail ?? 0;
    }
    game.demo = demo;
    controls.enabled = !demo;
    game.pilotMem = {};
    game.phase = "falling";
    if (FC.sound && !(game.mode === "watch" && zeroG())) FC.sound.meow(); // a startled "mrow!" as it drops
    game.t = 0;
    game.vy = 0;
    if (game.mode === "watch" && zeroG()) {
      // Released in zero g: the cat floats, steering by where it believes down is.
      game.phase = "float";
      game.zg = { t: 0, dur: FC.sim.ZERO_G_SECONDS, upright: 0, first: null, effort: 0, errSum: 0, n: 0,
        keys: FC.sim.spineKeys(game.model),
        belief: FC.sim.makeBelief($("cue").value, { seed: (Math.random() * 1e9) | 0, drift: +$("drift").value }) };
    }
    game.paused = false; // a new drop always starts running
    game.clock = 0; game.Omega = [0, 0, 0]; Object.assign(markHold, { speed: 0, axis: null, L: [0, 0], w: [0, 0] });
    if (plots) plots.reset();
    game.nar = { timeline: [] };
    if (game.twin) game.twin.R = game.R.slice(); // the twin starts in the same orientation
    syncSpeedBar();
  }

  // ---------- simulation (shared helpers in js/sim.js) ----------
  const moveToward = (s, target, dt) => FC.sim.moveToward(game.model, s, target, dt);
  const rollError = () => FC.sim.rollError(game.R);
  const pitchError = () => FC.sim.pitchError(game.R);
  const feetAngles = () => FC.sim.feetAngles(game.model, game.R, game.shape);
  const lowestPoint = () => FC.sim.lowestPoint(game.model, game.R, game.shape, game.pos[1]);
  const airOn = () => $("air-on").checked;
  const zeroG = () => game.mode === "watch" && $("gravity").value === "zerog";

  // What the reflex steers by: true up, or in zero g the cat's belief about up.
  function pilotInfo() {
    const timeLeft = game.phase === "float" ? Infinity : game.tTotal - game.t;
    if (game.zg) return { roll: FC.sim.rollError(game.R, game.zg.belief.up), pitch: FC.sim.pitchError(game.R, game.zg.belief.up), timeLeft };
    return { roll: rollError(), pitch: pitchError(), timeLeft };
  }

  // End of the weightless spell: report how well the cat kept its feet toward the floor.
  function endZeroG() {
    const z = game.zg;
    game.phase = "landed";
    const frac = z.upright / z.dur, err = z.errSum / Math.max(1, z.n) / deg;
    const [title, cls] = frac >= 0.8 ? ["Kept its feet to the floor", "good"] : frac >= 0.3 ? ["Partly oriented", "bad"] : ["Lost in space", "bad"];
    const cueName = { floor: "it could see the cabin floor", memory: `its memory of down faded by ${$("drift").value}°/√s`, none: "it had no sense of down" }[$("cue").value];
    const text = `Feet toward the floor ${(100 * frac).toFixed(0)}% of the ${z.dur} s of weightlessness (${cueName}).\n` +
      `${z.first === null ? "Never got its feet toward the floor" : `First got its feet toward the floor after ${z.first.toFixed(2)} s`} · ` +
      `its sense of down was off by ${err.toFixed(0)}° on average.\n` +
      `It moved its spine ${(z.effort / (2 * Math.PI)).toFixed(1)} full turns' worth trying to get there.`;
    drawChart();
    showBanner(title, text, cls, false);
  }

  // After the paws touch: the body keeps sinking over the legs' stroke d with
  // constant deceleration a = v²/2d, so the peak load is 1 + v²/(2 g d) body weights.
  function startAbsorbing() {
    const worst = Math.max(...feetAngles());
    const vImpact = game.vy;
    const d = game.model.landingStroke(game.shape, worst);
    const a = (vImpact * vImpact) / (2 * d);
    game.absorb = { t: 0, v: vImpact, d, a, dur: vImpact / a, y0: game.pos[1], shape0: { ...game.shape },
      impact: 1 + a / G };
    game.phase = "absorbing";
    renderer.landingPuff(game.pos[0], game.pos[2], game.absorb.impact); // dust puff, bigger for a harder hit
    if (FC.sound) FC.sound.thump(game.absorb.impact); // and a thump, louder for a harder hit
    renderer.breathe(Math.min(1, game.absorb.impact / 30)); // out of breath for a while after a hard one
  }

  function absorbStep(simDt) {
    const ab = game.absorb;
    ab.t = Math.min(ab.dur, ab.t + simDt);
    const sunk = ab.v * ab.t - 0.5 * ab.a * ab.t * ab.t;
    game.pos[1] = ab.y0 - sunk;
    game.shape = game.model.compress(ab.shape0, sunk);
    if (ab.t >= ab.dur) land();
  }

  function simulate(simDt) {
    const physicsOn = game.phase === "falling" || game.phase === "float";
    if (game.phase === "landed") return;
    if (game.phase === "absorbing") return absorbStep(simDt);

    // The player's keys act once per frame; the computer's pilot (reflex or optimized
    // move) is asked every sub-step, exactly as in the lab's headless drops (js/sim.js).
    if (!game.demo) controls.applyKeys(simDt);
    // In Watch mode the cat holds its starting pose until its reflex kicks in.
    const delayS = +$("delay").value / 1000;

    // The player in control with no clock running (zero-g practice, Model 0 lessons, and posing before
    // a drop): the body follows the sliders at once, with no muscle-speed limit, so nothing lags behind
    // the controls. With zero angular momentum the turn depends only on the path through shape space,
    // not on how fast it is travelled, so this changes no physics. Big moves are split into sub-steps of
    // at most 2° (0.02 for legs) to keep the integration as accurate as at normal speed. While falling the
    // muscle limit stays: a real cat can't change shape instantly, and the race against the ground is the game.
    const direct = (game.phase === "float" || game.phase === "ready") && !game.demo;
    let n = Math.max(1, Math.ceil(simDt / SUBSTEP));
    if (direct) {
      for (const c of game.model.controls) {
        const d = Math.abs((controls.targets[c.key] ?? game.shape[c.key]) - game.shape[c.key]);
        n = Math.max(n, Math.ceil(d / (c.unit === "deg" ? 2 * deg : 0.02)));
      }
      n = Math.min(n, 2000);
    }
    const h = simDt / n;
    const kOverM = airOn() ? 1 / game.mass : 0;
    let maxL = 0;
    for (let i = 0; i < n; i++) {
      if (game.demo) {
        const tNow = game.zg ? game.zg.t : game.t;
        const reacting = game.zg ? tNow >= delayS : game.mode !== "watch" || game.phase !== "falling" || tNow >= delayS;
        if (reacting && game.schedPilot) controls.targets = game.schedPilot(game.shape, pilotInfo(), tNow - delayS);
        else if (reacting && game.model.autopilot) controls.targets = game.model.autopilot(game.shape, pilotInfo(), game.pilotMem);
      }
      let s1;
      if (direct) { // an equal share of the remaining way to the target on each sub-step
        s1 = { ...game.shape };
        for (const c of game.model.controls) {
          const t = controls.targets[c.key];
          if (t !== undefined) s1[c.key] = game.shape[c.key] + (t - game.shape[c.key]) / (n - i);
        }
      } else s1 = moveToward(game.shape, controls.targets, h);
      // shape rates over this sub-step (for the live physics view)
      game.sdot = {};
      for (const k in s1) if (s1[k] !== game.shape[k]) game.sdot[k] = (s1[k] - game.shape[k]) / h;
      if (physicsOn) {
        const st = FC.physics.step(game.model, game.R, game.shape, s1, h);
        if (game.twin) game.twin.R = FC.physics.step(game.twin.model, game.twin.R, game.shape, s1, h).R; // same moves
        game.R = st.R;
        game.Omega = st.Omega; // body-frame angular velocity over this sub-step (for the live plots)
        game.clock += h; // simulated time while the body moves freely (plots' time axis)
        maxL = Math.max(maxL, v.norm(st.L));
      }
      if (game.zg) {
        // Zero g: the belief drifts or jumps, and we score the run as it goes.
        const z = game.zg;
        z.belief.step(h, z.t);
        z.effort += FC.sim.spineMotion(z.keys, game.shape, s1);
        if (Math.max(...FC.sim.feetAngles(game.model, game.R, s1)) < 45 * deg) { z.upright += h; if (z.first === null) z.first = z.t; }
        z.errSum += FC.sim.angleBetween(z.belief.up, [0, 1, 0]);
        z.n++;
        z.t += h;
      }
      game.shape = s1;
      if (game.phase === "falling") {
        // Gravity minus air drag ½ρ(Cd·A)v², with Cd·A from the current pose.
        game.vy += (G - kOverM * FC.sim.dragK(game.model, game.shape) * game.vy * game.vy) * h;
        game.pos[1] -= game.vy * h;
        game.t += h;
        // Ground contact is checked every sub-step, so the body never moves on after its paws touch.
        const low = lowestPoint();
        if (low <= 0) {
          game.pos[1] -= low; // paws on the ground
          logFrame();
          startAbsorbing();
          break;
        }
      }
    }
    if (physicsOn) game.L = maxL;

    if (game.zg && game.phase === "float") {
      // Flight log: feet relative to the cabin floor, and how wrong the cat's sense of down is.
      const [f, b] = feetAngles().map((a) => a / deg);
      game.log.push({ t: game.zg.t, front: f, back: b, bend: FC.sim.angleBetween(game.zg.belief.up, [0, 1, 0]) / deg });
      if (game.zg.t >= game.zg.dur) endZeroG();
    }

    if (game.phase === "falling") logFrame();
  }

  // Paused: time stands still (no fall, no clock, no zero-g timer), but the player can still move the body, to see
  // what a move does. The body moves toward the controls at the cat's own muscle speeds (as in a real fall), played
  // at the slow-motion setting, so the rates and momenta read are those of a real move, not of how fast a slider was
  // dragged, and the move can be watched; it turns in
  // the air as the physics says it must (falling or floating; not while posing the start, before a drop). The
  // move's time runs on the plots' clock, so the plots record it; when the body stops, the readings (rates, momenta,
  // the markers on the body) hold those of the last move instead of dropping back to zero, so it can be looked at.
  function poseStep(realDt) {
    if (!(game.phase === "falling" || game.phase === "float" || game.phase === "ready")) return;
    const dt = realDt * simSpeed(); // simulated time for this frame, as when running
    controls.applyKeys(dt);
    const moving = game.model.controls.some((c) => Math.abs((controls.targets[c.key] ?? game.shape[c.key]) - game.shape[c.key]) > 1e-9);
    if (!moving) return; // still: everything holds, readings included
    const turns = game.phase === "falling" || game.phase === "float";
    const n = Math.max(1, Math.ceil(dt / SUBSTEP)), h = dt / n;
    for (let i = 0; i < n; i++) {
      const s1 = moveToward(game.shape, controls.targets, h);
      const sdot = {};
      for (const k in s1) if (s1[k] !== game.shape[k]) sdot[k] = (s1[k] - game.shape[k]) / h;
      if (!Object.keys(sdot).length) break; // arrived
      // (the step that arrives is usually a part-step, slower: the readings keep the full-speed step before it)
      const arriving = game.model.controls.every((c) => Math.abs((controls.targets[c.key] ?? s1[c.key]) - s1[c.key]) < 1e-9);
      if (!arriving || !game.posed) game.sdot = sdot;
      if (turns) {
        const st = FC.physics.step(game.model, game.R, game.shape, s1, h);
        if (game.twin) game.twin.R = FC.physics.step(game.twin.model, game.twin.R, game.shape, s1, h).R;
        game.R = st.R;
        if (!arriving || !game.posed) game.Omega = st.Omega;
        game.clock += h;
      }
      game.posed = true;
      game.shape = s1;
    }
    game.posed = true;
  }

  // Flight log sample (feet angles from down, spine bend) and the first moment within 15° of upright.
  function logFrame() {
    const [f, b] = feetAngles().map((a) => a / deg);
    game.log.push({ t: game.t, front: f, back: b, bend: spineDeg() });
    if (game.rightedAt === null && Math.max(f, b) < 15) game.rightedAt = game.t;
  }

  // ---------- landing & scoring ----------
  function land() {
    game.phase = "landed";
    const [aF, aB] = feetAngles().map((a) => a / deg);
    const worst = Math.max(aF, aB), avg = (aF + aB) / 2;
    const bendDeg = spineDeg();
    const legs = ((game.shape.front ?? 1) + (game.shape.back ?? 1)) / 2;
    let score = Math.max(0, 80 * (1 - avg / 90));
    const notes = [];
    if (worst < 45) {
      if (bendDeg < 25) { score += 10; notes.push("spine straight +10"); }
      else notes.push("spine still bent");
      if (legs > 0.7) { score += 10; notes.push("legs ready +10"); }
      else notes.push("legs tucked");
    }
    score = Math.round(score);

    let title, cls;
    if (worst < 20) [title, cls] = ["Perfect landing!", "good"];
    else if (worst < 45) [title, cls] = ["Landed on its feet", "good"];
    else if (worst < 100) [title, cls] = ["Clumsy landing", "bad"];
    else [title, cls] = ["Splat! Landed on its back", "bad"];
    const success = worst < 45;
    // the cat's own reaction: sparkles and a proud tail for a perfect landing, dizzy stars for a splat
    renderer.react(worst < 20 ? "perfect" : worst >= 100 ? "splat" : null);
    if (FC.sound) { if (worst < 20) { FC.sound.chime(); purrUntil = performance.now() + 2500; } else if (worst >= 100) FC.sound.bonk(); }

    const realT = game.t / simSpeed();
    let text = `Front feet ${aF.toFixed(0)}° from down · back feet ${aB.toFixed(0)}°\n`;
    if (game.mode === "watch") {
      const delay = +$("delay").value;
      text += `Fall time ${game.t.toFixed(2)} s · reaction delay ${delay} ms · ` +
        (game.rightedAt === null ? "never got within 15° of upright" : `within 15° of upright after ${game.rightedAt.toFixed(2)} s`) + "\n";
    } else {
      text += `Fall time ${game.t.toFixed(2)} s (you had ${realT.toFixed(1)} s in slow motion)\n`;
    }
    if (notes.length) text += notes.join(" · ") + "\n";
    const ab = game.absorb;
    text += `Impact ${ab.impact.toFixed(0)}× body weight (hit at ${ab.v.toFixed(1)} m/s, stopped over ${(ab.d * 100).toFixed(0)} cm)\n`;
    text += `Score ${score}`;

    if (game.mode === "challenge" && !game.demo) {
      const key = `best.${game.model.id}.L${game.level}`;
      const best = store.get(key, 0);
      if (score > best) { store.set(key, score); text += " — new best!"; }
      else text += ` (best ${best})`;
    }
    if (game.demo && game.mode !== "watch") text += "\n(computer demo: try it yourself!)";
    // Phones: a buzz whose length grows with the impact (20 ms for a soft landing, up to 250 ms),
    // and a double buzz for a bad landing.
    // (browsers allow vibration only after the user has tapped the page)
    if (navigator.vibrate && $("vibrate-on").checked && (!navigator.userActivation || navigator.userActivation.hasBeenActive)) {
      try { navigator.vibrate(success ? Math.round(Math.min(250, 15 + 1.6 * ab.impact)) : [120, 80, 160]); } catch {}
    }
    // Landing record (the guided lessons check these). demo = the player pressed "Show me".
    game.landings.push({ n: game.landings.length + 1, model: game.model.id, mode: game.mode, demo: game.demo && game.mode !== "watch",
      optimized: !!game.schedPilot, height: game.height, worst, bend: bendDeg, legs, impact: ab.impact, v: ab.v, d: ab.d });
    drawChart();
    showBanner(title, text, cls, success && game.mode === "challenge" && !game.demo && game.level < LEVELS.length - 1);
  }

  function showBanner(title, text, cls, canAdvance) {
    $("banner").className = cls;
    $("banner-title").textContent = title;
    $("banner-text").textContent = text;
    $("banner-next").style.display = canAdvance ? "" : "none";
  }
  function hideBanner() { $("banner").className = "hidden"; }

  // Flight log: feet angle from straight down (front, back) and spine bend vs time.
  function drawChart() {
    const cv = $("chart"); if (!cv) return; // (the flight-log chart was removed; the live plots show the fall)
    const g = cv.getContext("2d");
    const W = cv.width, H = cv.height, L = 44, Rm = 10, Tp = 12, B = 30;
    const pw = W - L - Rm, ph = H - Tp - B;
    const log = game.log, tMax = Math.max(0.05, game.zg ? game.zg.t : game.t);
    const x = (t) => L + (t / tMax) * pw, y = (d) => Tp + (1 - d / 180) * ph;
    g.clearRect(0, 0, W, H);
    g.font = "12px system-ui, sans-serif";
    // Landing zone and grid.
    g.fillStyle = "rgba(79,196,127,0.14)";
    g.fillRect(L, y(45), pw, y(0) - y(45));
    g.strokeStyle = "#313a4b"; g.lineWidth = 1; g.fillStyle = "#9aa4b5"; g.textAlign = "right"; g.textBaseline = "middle";
    for (const d of [0, 45, 90, 135, 180]) {
      g.beginPath(); g.moveTo(L, y(d)); g.lineTo(L + pw, y(d)); g.stroke();
      g.fillText(`${d}°`, L - 6, y(d));
    }
    g.textAlign = "center"; g.textBaseline = "top";
    const step = tMax > 6 ? 2 : tMax > 0.6 ? 0.2 : 0.1;
    for (let t = 0; t <= tMax + 1e-9; t += step) g.fillText(`${t.toFixed(step >= 1 ? 0 : 1)} s`, x(t), H - B + 8);
    if (game.mode === "watch") {
      const td = +$("delay").value / 1000;
      if (td > 0 && td < tMax) {
        g.setLineDash([3, 4]); g.strokeStyle = "#9aa4b5";
        g.beginPath(); g.moveTo(x(td), Tp); g.lineTo(x(td), Tp + ph); g.stroke();
        g.setLineDash([]); g.textAlign = "left"; g.fillText("reflex starts", x(td) + 4, Tp + 2);
      }
    }
    const line = (key, color, dash) => {
      if (!log.length) return;
      g.strokeStyle = color; g.lineWidth = 2.5; g.setLineDash(dash || []);
      g.beginPath();
      log.forEach((p, i) => (i ? g.lineTo(x(p.t), y(p[key])) : g.moveTo(x(p.t), y(p[key]))));
      g.stroke();
      g.setLineDash([]);
    };
    line("bend", "#9aa4b5", [5, 4]);
    line("back", "#5fb3f0");
    line("front", "#f29a3a");
    // Legend.
    g.textAlign = "left"; g.textBaseline = "middle";
    const third = game.zg ? "Down-sense error" : game.model.bendable === false ? "Spine twist" : "Spine bend";
    [["Front feet", "#f29a3a"], ["Back feet", "#5fb3f0"], [third, "#9aa4b5"]].forEach(([name, c], i) => {
      const lx = L + pw - 300 + i * 100;
      g.fillStyle = c; g.fillRect(lx, Tp + 6, 14, 3);
      g.fillStyle = "#c9d0dc"; g.fillText(name, lx + 18, Tp + 8);
    });
  }

  // ---------- HUD ----------
  const gauge = $("gauge") ? $("gauge").getContext("2d") : null; // (the feet dial was removed from the HUD)

  function drawGauge() {
    if (!gauge) return;
    const W = 160, c = W / 2, R = 62;
    const g = gauge;
    g.clearRect(0, 0, W, W);
    g.strokeStyle = "#313a4b"; g.lineWidth = 2;
    g.beginPath(); g.arc(c, c, R, 0, 2 * Math.PI); g.stroke();
    // Landing zone (within 45° of straight down).
    g.strokeStyle = "rgba(79,196,127,0.55)"; g.lineWidth = 8;
    g.beginPath(); g.arc(c, c, R, Math.PI / 2 - Math.PI / 4, Math.PI / 2 + Math.PI / 4); g.stroke();
    g.fillStyle = "#9aa4b5"; g.font = "11px system-ui, sans-serif"; g.textAlign = "center";
    g.fillText(zeroG() ? "floor" : "ground", c, W - 3);
    g.fillText(zeroG() ? "ceiling" : "sky", c, 10);

    // Project onto the plane perpendicular to the cat's long axis (view along the spine).
    // Seen from behind the cat (same view as the bend-direction dial), so screen-right = down × axis.
    const axis = mv(game.R, [1, 0, 0]);
    let down = v.sub([0, -1, 0], v.scale(axis, -axis[1]));
    if (v.norm(down) < 0.2) down = v.sub([0, 0, -1], v.scale(axis, -axis[2]));
    down = v.unit(down);
    const side = v.cross(down, axis);
    if (game.zg) {
      // Where the cat believes down is: a hollow white ring on the dial.
      const bd = v.scale(game.zg.belief.up, -1);
      const a = Math.atan2(v.dot(bd, side), v.dot(bd, down));
      g.strokeStyle = "#ffffff"; g.lineWidth = 2;
      g.beginPath(); g.arc(c + R * Math.sin(a), c + R * Math.cos(a), 7, 0, 2 * Math.PI); g.stroke();
    }
    const ventral = game.model.ventral(game.shape);
    const colors = ["#f29a3a", "#5fb3f0"];
    ventral.forEach((u, i) => {
      const w = mv(game.R, u);
      const a = Math.atan2(v.dot(w, side), v.dot(w, down));
      const x = c + R * 0.8 * Math.sin(a), y = c + R * 0.8 * Math.cos(a);
      g.strokeStyle = colors[i]; g.lineWidth = 4; g.lineCap = "round";
      g.beginPath(); g.moveTo(c, c); g.lineTo(x, y); g.stroke();
      g.fillStyle = colors[i];
      g.beginPath(); g.arc(x, y, 5, 0, 2 * Math.PI); g.fill();
    });
  }

  function updateHud() {
    // (The time bar that sat in the top-left corner is gone: the Menu button sits there now.)
    drawGauge();
    const narrating = updateNarrator();

    const coach = $("coach");
    const watch = game.mode === "watch";
    const show = (watch ? game.phase === "ready" : $("coach-on").checked && !!game.model.coach)
      && game.phase !== "landed" && game.phase !== "absorbing" && !narrating;
    coach.classList.toggle("hidden", !show);
    // Touch screens have no Space bar: point at the on-screen Drop button instead.
    // (a lesson on a wide touch screen uses the side panel and the keyboard, so it gets the keyboard hints)
    const touchHints = TOUCH && !(document.body.classList.contains("in-lesson") && innerWidth > 760);
    const go = touchHints ? "tap Drop" : "press Space";
    if (show)
      coach.textContent = watch ? (zeroG() ? `Set the start, then ${go} to let the cat go` : `Set the start, then ${go} to drop the cat`)
        : game.phase === "ready" ? (touchHints ? "Tap Drop to start" : "Press Space to drop") : game.model.coach(game.shape, pilotInfo(), touchHints);
    // Phones: the lesson card runs across the top, just below the Menu button and the coach hint.
    const card = $("lesson-card");
    if (innerWidth <= 760 && !card.hidden) {
      const top = $("stage").getBoundingClientRect().top;
      let b = 8;
      for (const el of [$("stage-menu"), coach]) if (!el.hidden && !el.classList.contains("hidden")) b = Math.max(b, el.getBoundingClientRect().bottom - top + 6);
      card.style.top = `${Math.round(b)}px`;
    } else card.style.top = "";

    // On-screen Drop button (touch screens): only while waiting to drop.
    const sd = $("stage-drop");
    sd.hidden = menu.open || game.phase !== "ready" || game.mode === "float";
    const label = game.mode === "watch" && zeroG() ? "Let go" : "Drop";
    if (sd.textContent !== label) sd.textContent = label;
  }

  // ---------- live physics view (side panel, when open) ----------
  // Ω, the whole-cat inertia tensor J with its principal moments, and the angular
  // momentum of each part (spin I_i ω_i + orbital m_i r_i × v_i summed over the part's
  // bodies): the parts' angular momenta add to zero. Cat-frame components.
  let pvTick = 0;
  function updatePhysicsView() {
    if (!$("phys-view").open || ++pvTick % 6) return; // ~10 Hz, only while open
    const moving = game.phase === "falling" || game.phase === "float";
    const st = FC.physics.state(game.model, game.shape, moving ? game.sdot || {} : {});
    const n = (x, d = 2) => { const y = Math.abs(x) < 5e-13 ? 0 : x; return (y >= 0 ? " " : "") + y.toFixed(d); };
    const vec = (a, k = 1, d = 2) => `(${a.map((x) => n(x * k, d)).join(", ")})`;
    const parts = new Map();
    for (const b of st.bodies) {
      const p = parts.get(b.part) || { m: 0, L: [0, 0, 0], spin: [0, 0, 0], orbital: [0, 0, 0] };
      p.m += b.m; p.L = v.add(p.L, b.L); p.spin = v.add(p.spin, b.spin); p.orbital = v.add(p.orbital, b.orbital);
      parts.set(b.part, p);
    }
    const scale = st.bodies.reduce((a, b) => a + v.norm(b.spin) + v.norm(b.orbital), 0);
    const eig = FC.model0 ? FC.model0.eigenSym(st.J).values : null;
    const vc = (x, sub = "") => `<span class="vc">${x}</span>${sub ? `<sub><var>${sub}</var></sub>` : ""}`;
    $("pv").innerHTML = `
      <div class="row">${vc("Ω")} =<span class="val">${vec(st.Omega)}</span>rad/s, the cat frame's angular velocity</div>
      <div class="row"><b class="tn">J</b> =<div class="mat">${st.J.map((x) => `<span>${n(x * 1e4, 1)}</span>`).join("")}</div>kg·cm²</div>
      ${eig ? `<div class="row">principal moments <var>J</var><sub>1,2,3</sub> =<span class="val">${eig.map((x) => (x * 1e4).toFixed(1)).join(", ")}</span>kg·cm²</div>` : ""}
      <div class="scroll"><table><tr><th>part</th><th><var>m</var> kg</th><th>${vc("L")} (10⁻³ kg·m²/s): spin + orbital</th><th>|${vc("L")}|</th></tr>
        ${[...parts].map(([name, p]) => `<tr><td>${name}</td><td>${p.m.toFixed(2)}</td><td>${vec(p.L, 1e3)}</td><td>${(v.norm(p.L) * 1e3).toFixed(2)}</td></tr>`).join("")}
        <tr><td><b>total</b></td><td>${st.bodies.reduce((a, b) => a + b.m, 0).toFixed(2)}</td><td><b>${vec(st.L, 1e3)}</b></td><td><b>${(v.norm(st.L) * 1e3).toFixed(2)}</b></td></tr></table></div>
      <div class="row">independent check: |${vc("L")}| measured from the bodies' motion ÷ Σ|${vc("L", "i")}| =
        <span class="val">${moving && scale > 1e-12 ? (game.L / scale).toExponential(1) : "–"}</span></div>
      <div class="row">kinetic energy <var>T</var> =<span class="val">${(st.KE * 1e3).toFixed(2)} mJ</span>(a scalar, not conserved)</div>`;
  }

  // ---------- narrator: what the cat is doing and why (Watch mode and demos) ----------
  function updateNarrator() {
    const el = $("narrator");
    const active = game.phase === "falling" || game.phase === "float" || game.phase === "absorbing";
    const show = !menu.open && game.demo && $("explain-on").checked && game.nar && (active || (game.phase === "landed" && game.nar.timeline.length > 0));
    el.classList.toggle("hidden", !show);
    if (!show) return false;
    const nar = game.nar;
    if (active) {
      const z = game.zg;
      const t = z ? z.t : game.phase === "float" ? Infinity : game.t;
      const st = FC.narrator.describe({
        model: game.model, shape: game.shape, info: pilotInfo(), mem: game.pilotMem, phase: game.phase,
        t, delay: game.mode === "watch" ? +$("delay").value / 1000 : 0, optimized: !!game.schedPilot,
        vy: game.vy, absorb: game.absorb,
        zg: z && { beliefErr: FC.sim.angleBetween(z.belief.up, [0, 1, 0]) },
      });
      // Timeline of moves. Near upright the reflex makes tiny corrections that flick between two
      // stages (A, B, A, ...): a stage that lasted under 0.08 s and returns to the one before is dropped.
      const tl = nar.timeline, last = tl[tl.length - 1], prev = tl[tl.length - 2];
      if (!last || last.title !== st.title) {
        if (prev && prev.title === st.title && last.t !== null && t - last.t < 0.08) tl.pop();
        else tl.push({ t: Number.isFinite(t) ? t : null, title: st.title });
      }
      nar.current = st;
    }
    const st = nar.current;
    if (!st) return false;
    el.classList.toggle("done", !active);
    $("nar-title").textContent = active ? st.title : "What the cat did";
    $("nar-body").textContent = active ? st.body
      : `The cat turned using only changes of shape: its total angular momentum stayed zero the whole ${game.zg ? "time" : "way down"}.`;
    if ($("nar-live")) $("nar-live").textContent = st.live;
    if ($("nar-more")) $("nar-more").href = `physics.html#${active ? st.more : "moves"}`;
    const items = nar.timeline.slice(-8).map((e, i, arr) =>
      `<li${active && i === arr.length - 1 ? ' class="now"' : ""}>${e.t === null ? "" : `<b>${e.t.toFixed(2)} s</b> `}${e.title}</li>`).join("");
    if ($("nar-timeline") && $("nar-timeline").innerHTML !== items) $("nar-timeline").innerHTML = items;
    return true;
  }

  // No scrollbar on the side panel: if its contents don't fit, tighten its spacing (checked after every layout change).
  function fitPanel() {
    const p = $("panel");
    if (!p) return;
    p.classList.remove("tight");
    if (p.scrollHeight > p.clientHeight + 1) p.classList.add("tight");
  }
  window.addEventListener("resize", () => requestAnimationFrame(fitPanel));
  // The speed bar (pause, slow motion, sound): in the side panel, under its heading, on computers; on the
  // scene on phones and touch screens, where the panel is out of the way while you play.
  function placeSpeedbar() {
    const bar = $("speedbar"), inPanel = innerWidth > 760 && !document.body.classList.contains("touch-play");
    const home = inPanel ? $("panel").querySelector(".panel-head") : null;
    if (inPanel ? bar.previousElementSibling !== home : bar.parentElement !== $("stage")) {
      if (inPanel) home.after(bar); else $("stage-drop").before(bar);
      requestAnimationFrame(fitPanel);
    }
  }
  window.addEventListener("resize", () => requestAnimationFrame(placeSpeedbar));
  // Computers: the lesson's live visual sits just under the side panel, so it follows the panel's height
  // (kept on screen if the panel grows long; it then slips under the panel's edge).
  function placeLessonViz() {
    const viz = $("lesson-viz"), stage = $("stage");
    if (viz.hidden) return;
    const s = stage.getBoundingClientRect(), b = $("panel").getBoundingClientRect().bottom - s.top + 8;
    viz.style.setProperty("--panel-b", `${Math.round(Math.max(8, Math.min(b, s.height - viz.offsetHeight - 8)))}px`);
  }
  if (window.ResizeObserver) { const ro = new ResizeObserver(() => placeLessonViz()); ro.observe($("panel")); ro.observe($("lesson-viz")); }
  window.addEventListener("resize", () => requestAnimationFrame(placeLessonViz));

  function updateSetupUi() {
    requestAnimationFrame(fitPanel);
    applySize(); // the cat's size follows the mode (Challenge and lessons: regular)
    const ch = game.mode === "challenge", fl = game.mode === "float";
    // Size picker: hidden where it doesn't apply (Challenge, lessons, Model 0).
    $("size-field").classList.toggle("mode-hidden", !sizeApplies() || !game.model.opts);
    $("size-note").classList.toggle("mode-hidden", !sizeApplies() || !game.model.opts);
    $("twin-field").classList.toggle("mode-hidden", !sizeApplies() || !game.model.opts);
    for (const o of $("twin-select").options) o.disabled = o.value === (game.model.size || "regular");
    // The computer-found ("Optimized") moves were found for the regular cat only.
    const opt = $("strategy").querySelector('option[value="optimized"]'), notRegular = (game.model.size || "regular") !== "regular";
    opt.disabled = notRegular;
    opt.textContent = notRegular ? "Optimized (regular-size cat only)" : "Optimized (found by the computer)";
    if (notRegular && $("strategy").value === "optimized") $("strategy").value = "reflex";
    $("height").disabled = ch || fl;
    $("speed").disabled = ch;
    $("start").disabled = ch;
    if (ch) { $("height").value = nearestHeightIndex(levelHeight()); $("speed").value = LEVELS[game.level].speed; }
    const hm = heightM();
    $("height-out").textContent = ch ? `${levelHeight().toFixed(2)} m (level ${game.level + 1}/${LEVELS.length})`
      : hm >= FLOOR_H ? `${hm} m (${Math.round(hm / FLOOR_H)} floor${hm >= 2 * FLOOR_H ? "s" : ""})` : `${hm.toFixed(2)} m`;
    $("speed-out").textContent = speedLabel(simSpeed());
    syncSpeedBar();
    $("drop").disabled = fl;
    $("demo").textContent = fl ? "Right me" : "Show me";

    const watch = game.mode === "watch";
    // Touch screens: thumb controls under the scene whenever you play the cat (not in Watch mode).
    // Lessons keep the side panel on anything wider than a phone (touch laptops and tablets included).
    const touchPlay = TOUCH && !watch && !(document.body.classList.contains("in-lesson") && innerWidth > 760);
    if (document.body.classList.contains("touch-play") !== touchPlay) {
      document.body.classList.toggle("touch-play", touchPlay);
      renderer.resize(); // the scene's height changes
    }
    placeSpeedbar();
    $("mode-desc").textContent = MODE_INFO[game.mode];
    $("watch-setup").classList.toggle("mode-hidden", !watch);
    $("start-field").classList.toggle("mode-hidden", watch);
    $("coach-on").parentElement.classList.toggle("mode-hidden", watch);
    $("demo").classList.toggle("mode-hidden", watch || !game.model.autopilot); // nothing to demonstrate for Model 0
    $("drop").firstChild.textContent = watch ? "Drop the cat " : "Drop ";
    $("body-title").textContent = watch ? "Starting pose" : "Your body";
    // Watch mode: the starting-pose sliders fold away (click the heading to open them), so the panel fits.
    const bodySec = $("controls").closest("section");
    if (bodySec.dataset.mode !== game.mode) { bodySec.dataset.mode = game.mode; bodySec.classList.toggle("folded", watch); }
    bodySec.classList.toggle("foldable", watch);
    $("body-note").textContent = watch ? "How the cat is held before it's dropped. Once falling, the cat takes over." : "";
    $("roll-out").textContent = `${$("roll").value}° ${rollName(+$("roll").value)}`;
    // Whether a pitch tips the nose up or down depends on whether the cat starts upside down.
    const p = +$("pitch").value, r = ((+$("roll").value % 360) + 360) % 360;
    const noseUp = (p > 0) !== (r > 90 && r < 270);
    $("pitch-out").textContent = `${p}° ${p === 0 ? "" : noseUp ? "nose up" : "nose down"}`;
    $("delay-out").textContent = `${$("delay").value} ms`;
    $("strategy-note").textContent = strategyNote();

    // Zero g: no drop height, air or optimized fall moves; show the sense-of-down choices instead.
    const zg = zeroG();
    $("zerog-setup").classList.toggle("mode-hidden", !zg);
    $("drift-field").classList.toggle("mode-hidden", !zg || $("cue").value !== "memory");
    $("drift-out").textContent = `${$("drift").value}°/√s`;
    $("height-field").classList.toggle("mode-hidden", zg);
    $("air-on").parentElement.classList.toggle("mode-hidden", zg);
    $("strategy").parentElement.classList.toggle("mode-hidden", zg);
    $("strategy-note").classList.toggle("mode-hidden", zg);
    if (watch) {
      $("drop").firstChild.textContent = zg ? "Let go " : "Drop the cat ";
      $("body-note").textContent = zg ? "How the cat is held before it's let go. Once floating, the cat takes over."
        : "How the cat is held before it's dropped. Once falling, the cat takes over.";
    }
  }

  // Watch mode: the computer-found move for this start, if one exists and is selected.
  function optimizedStart() {
    if (game.mode !== "watch" || zeroG() || $("strategy").value !== "optimized" || +$("pitch").value !== 0) return null;
    if ((game.model.size || "regular") !== "regular") return null; // found for the regular cat only
    return FC.pilots.optimizedFor(game.model, +$("roll").value);
  }

  function strategyNote() {
    if ($("strategy").value !== "optimized") return "";
    if (!(globalThis.LAB && LAB.optimizer)) return "No optimizer results found (lab/results/data.js). The reflex will be used.";
    const opt = FC.pilots.optimizedFor(game.model, +$("roll").value);
    if (!opt || +$("pitch").value !== 0)
      return "Optimized moves exist for starting rolls in steps of 30° (not upright) with 0° pitch. For this start the reflex will be used.";
    return `Computer-found move: lands perfectly from ${opt.minHeight.toFixed(2)} m (the reflex needs ${opt.reflexMinHeight.toFixed(2)} m, with no reaction delay). ` +
      "It's a fixed, timed sequence starting from the neutral pose, so it ignores the starting pose above.";
  }

  function rollName(d) {
    d = ((d % 360) + 360) % 360;
    if (d <= 30 || d >= 330) return "(upright)";
    if (d >= 135 && d <= 225) return "(upside down)";
    return d < 180 ? "(on its side)" : "(on its other side)";
  }

  // ---------- events ----------
  $("drop").addEventListener("click", () => drop());
  $("stage-drop").addEventListener("click", () => drop());
  $("reset").addEventListener("click", reset);
  $("demo").addEventListener("click", () => { if (game.mode !== "float") reset(); drop(true); });
  $("neutral").addEventListener("click", () => controls.reset());
  $("banner-retry").addEventListener("click", reset);
  $("banner-next").addEventListener("click", () => { game.level = Math.min(LEVELS.length - 1, game.level + 1); store.set("level", game.level); reset(); });
  $("height").addEventListener("input", () => { updateSetupUi(); if (game.phase === "ready") reset(); });
  $("speed").addEventListener("input", updateSetupUi);
  $("air-on").addEventListener("change", () => { if (game.phase !== "falling") reset(); });
  $("strategy").addEventListener("change", updateSetupUi);
  // Size picker: the five builds, remembered in this browser.
  $("size-select").innerHTML = Object.entries(FC.CAT_SIZES || {}).map(([k, z]) => `<option value="${k}">${z.label}</option>`).join("");
  $("size-select").value = catSize;
  $("size-select").addEventListener("change", () => {
    catSize = $("size-select").value; store.set("size", catSize);
    applySize();
  });
  $("twin-select").innerHTML = `<option value="none">Nobody</option>` +
    Object.entries(FC.CAT_SIZES || {}).map(([k, z]) => `<option value="${k}">${z.label}</option>`).join("");
  $("twin-select").value = twinSize;
  $("twin-select").addEventListener("change", () => {
    twinSize = $("twin-select").value; store.set("twin", twinSize);
    reset(); // both cats start together
  });
  $("com-on").checked = store.get("com", false);
  $("com-on").addEventListener("change", () => store.set("com", $("com-on").checked));
  // Background on or off (kept between visits); the menu always shows the garden.
  $("bg-on").checked = store.get("bg", true);
  $("bg-on").addEventListener("change", () => { store.set("bg", $("bg-on").checked); $("bg-on").blur(); });
  // Live plots: on by default on computers, off on phones (small screen); remembered.
  $("plots-on").checked = store.get("plots", !TOUCH);
  $("plots-on").addEventListener("change", () => store.set("plots", $("plots-on").checked));
  $("vibrate-on").checked = store.get("vibrate", true);
  $("vibrate-on").addEventListener("change", () => store.set("vibrate", $("vibrate-on").checked));
  $("explain-on").checked = store.get("explain", true);
  $("explain-on").addEventListener("change", () => store.set("explain", $("explain-on").checked));
  $("gravity").addEventListener("change", () => { if (game.phase !== "falling" && game.phase !== "float") reset(); else updateSetupUi(); });
  $("cue").addEventListener("change", updateSetupUi);
  $("drift").addEventListener("input", updateSetupUi);
  for (const id of ["roll", "pitch"])
    $(id).addEventListener("input", () => { updateSetupUi(); if (game.phase === "ready") game.R = startOrientation(); });
  $("delay").addEventListener("input", updateSetupUi);
  $("randomize").addEventListener("click", () => {
    $("roll").value = Math.round((Math.random() * 360) / 5) * 5;
    $("pitch").value = Math.round(((Math.random() * 2 - 1) * 30) / 5) * 5;
    for (const c of game.model.controls) {
      controls.targets[c.key] = c.type === "dial" ? Math.random() * 2 * Math.PI : c.min + Math.random() * (c.max - c.min);
    }
    if (game.phase !== "ready") game.phase = "ready"; // so reset keeps these new targets
    reset();
  });
  $("start").addEventListener("change", () => { if (game.phase !== "falling") reset(); });
  document.querySelectorAll("#mode-seg button").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll("#mode-seg button").forEach((x) => x.classList.toggle("on", x === b));
      game.mode = b.dataset.mode;
      reset();
    })
  );
  document.querySelectorAll("#views button").forEach((b) => b.addEventListener("click", () => renderer.setView(b.dataset.view)));
  window.addEventListener("keydown", (e) => {
    if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
    if (menu.open) {
      if (lessonsHomeOpen()) { // Lessons screen: Enter starts lesson 1, Esc goes back to the menu
        if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); startLesson(1); }
        else if (e.key === "Escape") { closeLessonsHome(); buildMenu(); }
        return;
      }
      if (e.key === "Enter" && e.target.id !== "menu-lessons") { e.preventDefault(); closeMenu(); }
      return;
    }
    if (e.key === "Escape") openMenu();
    else if (e.code === "Space") { e.preventDefault(); if (game.phase === "landed") reset(); else if (game.phase === "ready") drop(); }
    else if (e.key === "r" || e.key === "R") reset();
    else if (e.key === "n" || e.key === "N") controls.reset();
    else if (e.key === "p" || e.key === "P") togglePause();
  });

  // ---------- main menu ----------
  const MODE_CARDS = [
    ["challenge", "Challenge", "You are the cat. 8 levels, less time each one."],
    ["free", "Free drop", "You are the cat. Any height, up to 30 floors."],
    ["float", "Zero-g practice", "You are the cat. No gravity, no clock."],
    ["watch", "Watch the cat", "You set the start; the cat lands itself."],
  ];
  // Camera aim in the menu: below the standing cat, so it sits in the open space above the menu buttons.
  const MENU_TARGET_Y = -0.05;
  const MODEL_SHORT = { A: "Tuck-and-turn", B: "Two-cylinder", C: "Jointed legs", D: "Flexible spine" };
  const MODEL_TAGS = { A: "Simplest", B: "Base model", C: "More detailed", D: "Most detailed" };
  const menu = { open: false, model: store.get("menuModel", "B"), mode: store.get("menuMode", "challenge"), angle: 0.6, nap: 0,
    state: "turn", turned: 0, x: 0, z: 0, step: 0, amp: 0 };
  // The bored cat: left alone on the menu (no mouse, touch or key), after game.idle.walk seconds it gets up and walks
  // once round in a circle, then curls up and is asleep by game.idle.sleep seconds; any movement wakes it.
  // (Looks only, for every model: A's spine only twists, so A lies down straight with its legs tucked in.)
  // Before that it may stop to wash a paw (from 2.5 to 5.8 s idle); after the walk it kneads the ground before
  // curling up; woken from its nap, it gets up, stretches with its back arched and yawns, then says "mrrp?".
  game.idle = { walk: 7, sleep: 15, face: -1.1 }; // face: see menuPreview (knead)
  const WALK = { r: 0.16, v: 0.25, stride: 0.05 }; // circle radius (m), walking speed (m/s), paw stride amplitude (m)
  let lastActive = performance.now(), purrUntil = 0, petUntil = 0;
  // The mouse, for the cat's eyes (it watches the cursor) and for petting (a click on the cat, not a drag).
  let mouse = null, press = null;
  const ndc = (x, y) => {
    const r = renderer.renderer.domElement.getBoundingClientRect();
    return new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1);
  };
  addEventListener("pointermove", (e) => { if (e.pointerType === "mouse") mouse = { x: e.clientX, y: e.clientY }; }, { passive: true });
  document.addEventListener("pointerleave", () => (mouse = null));
  renderer.renderer.domElement.addEventListener("pointerdown", (e) => (press = { x: e.clientX, y: e.clientY, t: performance.now() }));
  renderer.renderer.domElement.addEventListener("pointerup", (e) => {
    const p = press; press = null;
    if (!p || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 6 || performance.now() - p.t > 450) return; // a drag turns the view
    if (!(menu.open || game.phase === "landed" || game.phase === "ready")) return;
    if (!renderer.hitCat(ndc(e.clientX, e.clientY))) return;
    renderer.pet();
    petUntil = performance.now() + 2800;
  });
  for (const ev of ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"])
    addEventListener(ev, () => (lastActive = performance.now()), { capture: true, passive: true });

  // Buttons for the models and modes; the chosen model's description goes in one line below.
  function buildMenu() {
    const models = FC.models.filter((m) => m.available && m.inMenu !== false).sort((a, b) => a.id.localeCompare(b.id));
    $("menu-models").innerHTML = models.map((m) =>
      `<button class="menu-pill${m.id === menu.model ? " on" : ""}" data-model="${m.id}" title="${MODEL_TAGS[m.id] || ""}">
        <b>${m.id}</b>${MODEL_SHORT[m.id] || m.name}</button>`).join("");
    $("menu-modes").innerHTML = MODE_CARDS.map(([id, name, text]) =>
      `<button class="menu-pill${id === menu.mode ? " on" : ""}" data-mode="${id}" title="${text}">${name}</button>`).join("");
    const m = game.model;
    const firstSentence = (m.description.match(/^[^.]*\./) || [m.description])[0];
    const modeText = (MODE_CARDS.find(([id]) => id === menu.mode) || [])[2] || "";
    $("menu-model-info").innerHTML = `<div><b>${m.name}</b> · ${MODEL_TAGS[m.id] || ""}. ${firstSentence}</div>
      <div style="margin-top:6px">${modeText}</div>`;
    $("menu-caption").textContent = "Drag to look around the cat";
    // coats: a swatch is the fur over the belly (a tabby's stripes, a Siamese's dark points); "own" shows this model's coat
    const swatch = (c) => {
      const k = c || game.model.coat || COATS[1][2];
      const top = k.patches ? `radial-gradient(circle at 28% 30%, ${k.patches[0]} 22%, transparent 24%), radial-gradient(circle at 72% 48%, ${k.patches[1]} 19%, transparent 21%), radial-gradient(circle at 45% 70%, ${k.patches[k.patches.length - 1]} 12%, transparent 14%), ${k.fur}`
        : k.stripes ? `repeating-linear-gradient(100deg, ${k.fur} 0 4px, ${k.stripes} 4px 7px)`
        : k.points ? `radial-gradient(circle at 50% 0, ${k.points} 30%, ${k.fur} 32%)` : k.fur;
      return `background:linear-gradient(to bottom, transparent 64%, ${k.belly} 64%), ${top}`;
    };
    const cur = COATS.find(([id]) => id === coatId);
    $("coat-btn").style.cssText = swatch(cur[2]);
    $("coat-btn").title = `Coat: ${cur[1]} (click to change)`;
    $("coat-btn").setAttribute("aria-label", `Coat: ${cur[1]}`);
    $("menu-coats").innerHTML = COATS.map(([id, name, c]) =>
      `<button class="coat-opt${id === coatId ? " on" : ""}" data-coat="${id}" role="radio" aria-checked="${id === coatId}"
        ${c ? "" : `title="${MODEL_SHORT[game.model.id] || "This cat"}'s own coat"`}><span class="coat-sw" style="${swatch(c)}"></span>${name}</button>`).join("");
  }

  $("menu-models").addEventListener("click", (e) => {
    const card = e.target.closest(".menu-pill");
    if (!card) return;
    menu.model = card.dataset.model;
    $("model-select").value = menu.model;
    setModel(menu.model); // the preview behind the menu switches to this cat
    buildMenu();
  });
  // the coat pop-up: opens from the swatch, stays open while you try coats on the cat behind it;
  // closes on the swatch again, a click anywhere else, or Esc
  const coatPop = (open) => { $("menu-coats").hidden = !open; $("coat-btn").setAttribute("aria-expanded", String(open)); };
  $("coat-btn").addEventListener("click", () => coatPop($("menu-coats").hidden));
  addEventListener("pointerdown", (e) => { if (!e.target.closest(".coat-pick")) coatPop(false); }, true);
  addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !$("menu-coats").hidden) { e.stopImmediatePropagation(); coatPop(false); $("coat-btn").focus(); }
  }, true);
  $("menu-coats").addEventListener("click", (e) => {
    const sw = e.target.closest(".coat-opt");
    if (!sw) return;
    coats[game.model.id] = sw.dataset.coat; // this model only
    store.set("coats", coats);
    useCoat(game.model.id);
    renderer.setModel(game.model); // rebuild the cat (and its size twin) in the new coat
    if (game.twin) renderer.setTwin(game.twin.model);
    buildMenu();
  });
  $("menu-modes").addEventListener("click", (e) => {
    const card = e.target.closest(".menu-pill");
    if (!card) return;
    menu.mode = card.dataset.mode;
    buildMenu();
  });

  // ---------- phone: keep the screen awake while playing; Back opens the menu ----------
  let wake = null;
  async function keepAwake(on) {
    try {
      if (on && !wake && navigator.wakeLock && document.visibilityState === "visible") {
        wake = await navigator.wakeLock.request("screen");
        wake.addEventListener("release", () => (wake = null));
      } else if (!on && wake) { await wake.release(); wake = null; }
    } catch { wake = null; } // not supported, or refused (battery saver): the screen just dims as usual
  }
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && !menu.open) keepAwake(true); });
  // Closing the menu adds a history entry, so the phone's Back button (or the browser's) returns to the
  // menu instead of leaving the game; from the menu, Back leaves as usual.
  addEventListener("popstate", () => { if (!menu.open) openMenu(true, true); });

  // sync: preselect what is being played now (false on first load: keep the saved choice).
  // fromBack: opened by the Back button (its history entry is already gone).
  function openMenu(sync = true, fromBack = false) {
    if (!fromBack && history.state && history.state.fcGame) history.back(); // drop our entry; popstate then finds the menu open
    keepAwake(false);
    endLesson(); // the menu (or Back) leaves any lesson
    // The menu shows a cat turning on the ground: after a Model 0 lesson, go back to the last cat played.
    if (game.model.inMenu === false) {
      const id = store.get("menuModel", "B");
      setModel(FC.models.some((m) => m.id === id && m.inMenu !== false) ? id : "B");
    }
    menu.open = true;
    renderer.react(null); // no sparkles, dizzy stars or proud tail on the menu
    hideBanner();
    menu.model = game.model.id;
    if (sync) menu.mode = game.mode;
    document.body.classList.add("menu-open");
    $("menu").classList.remove("closed");
    renderer.resize(); // the side panel is hidden, so the scene fills the window
    renderer.resetView(2.4); // a step back, so the whole cat fits between the title and the buttons
    renderer.setTargetY(MENU_TARGET_Y, false); // jump straight to the cat instead of gliding down from the last drop
    buildMenu();
    $("menu-start").focus({ preventScroll: true });
  }

  function closeMenu() {
    menu.open = false;
    coatPop(false);
    Object.assign(menu, { state: "turn", x: 0, z: 0, amp: 0, nap: 0 }); // (a cat mid-walk or asleep stands up at the start)
    renderer.setWalk(0, 0);
    if (!(history.state && history.state.fcGame)) history.pushState({ fcGame: true }, "");
    keepAwake(true);
    if (menu.model !== "0") { store.set("menuModel", menu.model); store.set("menuMode", menu.mode); } // not the lessons-only Model 0
    document.body.classList.remove("menu-open");
    $("menu").classList.add("closed");
    renderer.resize();
    renderer.resetView();
    if (game.model.id !== menu.model) { $("model-select").value = menu.model; setModel(menu.model); }
    document.querySelector(`#mode-seg button[data-mode="${menu.mode}"]`).click(); // sets the mode and resets
  }

  $("menu-start").addEventListener("click", closeMenu);
  $("open-menu").addEventListener("click", () => openMenu());
  $("stage-menu").addEventListener("click", () => openMenu());
  $("model-select").addEventListener("change", () => (menu.model = $("model-select").value));

  // Behind the menu: the chosen cat stands on the ground, legs out, slowly turning.
  function menuPreview(realDt) {
    const idle = (performance.now() - lastActive) / 1000, LAP = 2 * Math.PI;
    if (menu.state === "turn" && idle > game.idle.walk) { menu.state = "walk"; menu.turned = 0; }
    if (menu.state === "curl" && idle < 0.5) { menu.state = menu.nap > 0.7 ? "wake" : "turn"; menu.wakeT = 0; } // woken up
    if (menu.state === "knead") { // treading the ground before lying down (any movement and it gives up)
      menu.kneadT += realDt;
      if (idle < 0.5) menu.state = "turn"; else if (menu.kneadT > 1.4) menu.state = "curl";
    }
    let stretch = 0;
    if (menu.state === "wake") { // up, a long arched-back stretch with a yawn, then a questioning "mrrp?"
      const t = (menu.wakeT += realDt);
      stretch = t > 0.35 && t < 1.75 ? Math.sin((Math.PI * (t - 0.35)) / 1.4) : 0;
      if (t >= 1.6 && !menu.mrrp) { menu.mrrp = true; if (FC.sound) FC.sound.mrrp(); }
      if (t > 1.9) { menu.state = "turn"; menu.mrrp = false; }
    }
    let ampTo = 0;
    if (menu.state === "circle") {
      // After its walk, it turns round on the spot, stepping, the shorter way, at an unhurried pace (easing in and
      // out), until it faces the way it will lie: so it curls up facing the camera (game.idle.face: the turn from
      // "nose to the camera" that, once curled round to its left, leaves its face toward the screen; a spine that
      // cannot bend lies straight, nose to the camera). Then it treads the ground and lies down, without turning.
      if (idle < 0.5) { menu.state = "turn"; menu.spin = null; }
      else {
        if (!menu.spin) {
          const U = FC.sim.UPRIGHT, cam = renderer.camera.position;
          const want = Math.atan2(U[6], U[0]) + (game.model.bendable !== false ? game.idle.face : 0) - Math.atan2(cam.z - menu.z, cam.x - menu.x);
          const d = Math.atan2(Math.sin(want - menu.angle), Math.cos(want - menu.angle));
          menu.spin = { from: menu.angle, d, t: 0, T: Math.max(0.6, Math.abs(d) / 1.3) };
        }
        const sp = menu.spin, u0 = Math.min(1, sp.t / sp.T);
        sp.t += realDt;
        const u = Math.min(1, sp.t / sp.T), ease = (x) => x * x * (3 - 2 * x);
        menu.angle = sp.from + sp.d * ease(u);
        const turnV = (Math.abs(sp.d) * (ease(u) - ease(u0))) / Math.max(realDt, 1e-6); // rad/s
        ampTo = Math.abs(sp.d) > 0.05 && u < 1 ? 0.45 : 0;
        menu.step += (turnV * 0.12 * realDt) / (2 * Math.PI * WALK.stride); // paws keep pace with the turn
        if (u >= 1) { menu.state = "knead"; menu.kneadT = 0; menu.spin = null; }
      }
    }
    if (menu.state === "walk") {
      // Once round a circle at walking speed, heading along it (slowing for the last bit); then, if still left
      // alone, it curls up (if not, it just goes back to turning on the spot). Speed and turn rate scale together,
      // so the path is always the same circle and closes back where it started.
      ampTo = Math.min(1, 0.2 + (LAP - menu.turned) / 0.8);
      const v = WALK.v * menu.amp, dTurn = Math.min((v / WALK.r) * realDt, LAP - menu.turned);
      menu.angle += dTurn / 2;
      const R = FC.m3.mul(FC.m3.rot([0, 1, 0], menu.angle), FC.sim.UPRIGHT); // forward = the cat's +x
      menu.x += R[0] * WALK.r * dTurn; menu.z += R[6] * WALK.r * dTurn;
      menu.angle += dTurn / 2;
      menu.turned += dTurn;
      menu.step += (v * realDt) / (2 * Math.PI * WALK.stride); // paws keep pace with the ground
      if (menu.turned >= LAP - 1e-6) { menu.state = idle > game.idle.walk ? "circle" : "turn"; menu.spin = null; menu.x = menu.z = 0; }
    }
    menu.amp += (ampTo - menu.amp) * (1 - Math.exp(-realDt / 0.25));
    if (menu.state === "walk" && menu.amp < 0.05) menu.amp = 0.05; // (gets it moving)
    renderer.setWalk(menu.step, menu.amp);
    const curl = menu.state === "curl";
    menu.nap += ((curl ? 1 : 0) - menu.nap) * (1 - Math.exp(-realDt / (curl ? 0.45 : 0.22))); // curls up, jumps up quickly
    if (menu.state === "turn") menu.angle += realDt * 0.35 * (1 - menu.nap);
    let s = neutralShape();
    s.front = s.back = 0.85 - 0.8 * menu.nap + 0.15 * stretch; // legs folded under: lying on its belly; straight out to stretch
    if ("knees" in s) s.knees = 0.15 * (1 - stretch);
    // curled round to its left, nose toward its tail (the tail is wrapped round by setMood's curl); stretching,
    // the back arched up (bent toward the belly). A bendable spine only: A just tucks its legs and straightens them.
    // (the two bends add as vectors, bend toward dir, so getting up blends smoothly into the stretch)
    if (game.model.bendable !== false && (menu.nap > 0.001 || stretch > 0)) {
      const bx = 0.6 * stretch, by = 1.74 * menu.nap; // toward the belly (arch), toward its left (curl; 1.74 rad = 100°, the limit)
      const c = { bend: Math.min(1.74, Math.hypot(bx, by)), dir: Math.atan2(by, bx) };
      s = game.model.split ? game.model.split({ ...game.model.combine(s), ...c }) : { ...s, ...c };
    }
    game.shape = s;
    game.R = FC.m3.mul(FC.m3.rot([0, 1, 0], menu.angle), FC.sim.UPRIGHT);
    game.pos = [menu.x, 0, menu.z];
    game.pos[1] = -FC.sim.lowestPoint(game.model, game.R, s, 0);
  }

  // ---------- lesson helper: moving the sliders automatically ("Do one loop") ----------
  // A queue of [control key, target] moves; each glides the control's target there over AUTO_SEG real seconds,
  // exactly as if the player dragged the slider (the physics and the lesson's checks see nothing different).
  const AUTO_SEG = 0.55;
  let autoQueue = [], autoCur = null;
  function runAuto(realDt) {
    if (!autoCur && autoQueue.length) {
      const [key, to] = autoQueue.shift();
      autoCur = { key, from: controls.targets[key] ?? 0, to, t: 0 };
    }
    if (!autoCur) return;
    autoCur.t = Math.min(1, autoCur.t + realDt / AUTO_SEG);
    const u = autoCur.t * autoCur.t * (3 - 2 * autoCur.t); // ease in and out
    controls.targets[autoCur.key] = autoCur.from + (autoCur.to - autoCur.from) * u;
    if (autoCur.t >= 1) autoCur = null;
  }

  // ---------- main loop ----------
  let last = performance.now();
  function frame(now) {
    const realDt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (menu.open) menuPreview(realDt);
    else if (!game.paused) { runAuto(realDt); simulate(realDt * simSpeed()); }
    else poseStep(realDt);
    if (game.demo && game.phase === "float" && !game.zg && !game.pilotMem.pump && Math.abs(rollError()) < 8 * deg &&
        (!game.model.bendable || Math.abs(pitchError()) < 8 * deg) && spineDeg() < 2 && !game.pilotMem.cycle) {
      game.demo = false;
      controls.enabled = true;
      controls.targets = { ...game.shape };
    }
    renderer.frozen = !menu.open && !!game.paused;
    renderer.updateCat(game.shape, game.R, game.pos);
    renderer.setCom($("com-on").checked && !menu.open);
    // lessons: always the plain studio, nothing to look at but the body (the Background box is left as it was)
    renderer.setBackground(($("bg-on").checked && !document.body.classList.contains("in-lesson")) || menu.open);
    renderer.showTwin(!menu.open);
    // the camera looks at the point halfway between the two cats (or at the cat alone, and in the menu)
    const twinOn = !!game.twin && !menu.open;
    renderer.orbit.target.x = twinOn ? TWIN_OFFSET[0] / 2 : 0;
    renderer.orbit.target.z = twinOn ? TWIN_OFFSET[2] / 2 : 0;
    if (game.twin && !menu.open) {
      // at the cat's height, but never through the ground (a twin landing crooked rests on its lowest point)
      const low = FC.sim.lowestPoint(game.twin.model, game.twin.R, game.shape, game.pos[1]);
      const tp = [game.pos[0] + TWIN_OFFSET[0], game.pos[1] + Math.max(0, -low), game.pos[2] + TWIN_OFFSET[2]];
      renderer.updateTwin(game.shape, game.twin.R, tp, game.pos, [
        `${sizeName(game.model)} · feet ${feetOff(game.model, game.R)}°`, `${sizeName(game.twin.model)} · feet ${feetOff(game.twin.model, game.twin.R)}°`]);
    }
    renderer.setWind(!menu.open && game.phase === "falling" ? game.vy : 0); // wind streaks grow with falling speed
    if (FC.sound) {
      FC.sound.wind(!menu.open && !game.paused && game.phase === "falling" ? game.vy * Math.min(1, simSpeed() * 2 + 0.3) : 0); // and the wind's roar
      // the garden's sounds: none inside the zero-g cabin or with the background off (no garden), fainter the higher up the cat is
      FC.sound.ambience((renderer.cabin && renderer.cabin.visible) || renderer.bgOn === false ? 0 : 1 / (1 + Math.max(0, renderer.orbit.target.y) / 25));
      // asleep it purrs as it drifts off, then fades out: full for 30 s, gone 20 s later (deeply asleep)
      const asleepFor = (now - lastActive) / 1000 - (game.idle.sleep - 0.6);
      const sleepPurr = Math.min(1, Math.max(0, 1 - (asleepFor - 30) / 20));
      FC.sound.purr(menu.open && renderer.mood && renderer.mood.sleep > 0 ? sleepPurr : now < petUntil ? 0.9 : now < purrUntil && !menu.open ? 0.7 : 0); // asleep, petted, or pleased with a perfect landing
    }
    // The cat's face and tail: frightened while falling (wide pupils, ears back), uneasy floating in zero g; blinking,
    // ear twitches and a lazy tail on the menu and after landing; asleep when the menu has been left alone.
    const falling = !menu.open && game.phase === "falling", idleS = (now - lastActive) / 1000;
    renderer.setMood({ fear: falling ? 1 : !menu.open && game.phase === "float" ? 0.5 : 0, alive: !falling,
      sway: menu.open || game.phase === "landed", curl: menu.open ? menu.nap : 0, sleep: menu.open && menu.state === "curl" && idleS > game.idle.sleep - 0.6 ? 1 : 0,
      // watching the mouse (on the menu, up and about, and after landing), washing a paw, kneading, yawning,
      // paddling its paws in the air while falling, and its tail up in a question mark on the menu
      look: mouse && ((menu.open && (menu.state === "turn" || menu.state === "walk") && menu.nap < 0.2) || (!menu.open && game.phase === "landed")) ? ndc(mouse.x, mouse.y) : null,
      groom: menu.open && menu.state === "turn" && menu.nap < 0.1 && idleS > 2.5 && idleS < 5.8,
      knead: menu.open && menu.state === "knead",
      yawn: menu.open && menu.state === "wake" && menu.wakeT > 0.45 && menu.wakeT < 1.55,
      flail: falling, question: menu.open && (menu.state === "turn" || menu.state === "walk" || menu.state === "wake") });
    renderer.setTargetY(menu.open ? MENU_TARGET_Y : Math.max(0.35, game.pos[1]), true, realDt);
    renderer.render();
    controls.show(game.shape);
    touchpad.show(game.shape);
    updateHud();
    updatePhysicsView();
    if (lesson) lesson.tick();
    updateMomentumArrows();
    updatePlots();
    renderer.adaptQuality(realDt);
    requestAnimationFrame(frame);
  }

  // ---------- live plots (right side of the scene) ----------
  function updatePlots() {
    if (!plots) return;
    plots.legName = game.model.kind === "model0" ? "leg" : "legs"; // Model 0 has one leg
    // Shown only once there is something to plot (not while setting up a drop).
    // (lessons always show them: the three graphs are part of every lesson)
    const want = ($("plots-on").checked || document.body.classList.contains("in-lesson")) && !menu.open;
    if (want && (game.phase === "falling" || game.phase === "float")) {
      const O = game.Omega || [0, 0, 0], speed = Math.hypot(O[0], O[1], O[2]) / deg; // angular velocity |ω⃗|, °/s
      // Angular momentum along the body's long axis x̂, about the centre of mass, and moment of inertia about
      // that same axis, split two ways: front half vs back half (by where each body's centre of mass sits,
      // x > 0 = front), and body vs legs. The plots show whichever pair is doing the work: in a mirror-symmetric
      // move (bend and twist) each half's legs cancel its own spin, so front and back are both ~0.
      // I about the axis = x̂ᵀ I_C x̂ (the body's own inertia tensor, cat frame) + m (r_y² + r_z²) (parallel axis).
      const st = FC.physics.state(game.model, game.shape, game.sdot || {});
      let front = 0, back = 0, body = 0, legs = 0, frontY = 0, backY = 0, bodyY = 0, legsY = 0;
      let rest = 0, tail = 0, restY = 0, tailY = 0; // a third pair: the tail vs everything else
      const I = { fb: [0, 0], bl: [0, 0], bt: [0, 0] }, IY = { fb: [0, 0], bl: [0, 0], bt: [0, 0] };
      for (const b of st.bodies) {
        const Ix = (b.IC ? b.IC[0] : 0) + b.m * (b.r[1] * b.r[1] + b.r[2] * b.r[2]);
        const Iy = (b.IC ? b.IC[4] : 0) + b.m * (b.r[0] * b.r[0] + b.r[2] * b.r[2]); // about ŷ through the centre of mass
        const f = b.r[0] >= 0, leg = /leg/.test(b.part || "");
        if (f) { front += b.L[0]; frontY += b.L[1]; } else { back += b.L[0]; backY += b.L[1]; }
        if (leg) { legs += b.L[0]; legsY += b.L[1]; } else { body += b.L[0]; bodyY += b.L[1]; }
        I.fb[f ? 0 : 1] += Ix; I.bl[leg ? 1 : 0] += Ix;
        IY.fb[f ? 0 : 1] += Iy; IY.bl[leg ? 1 : 0] += Iy;
        const tl = b.part === "tail";
        if (tl) { tail += b.L[0]; tailY += b.L[1]; } else { rest += b.L[0]; restY += b.L[1]; }
        I.bt[tl ? 1 : 0] += Ix; IY.bt[tl ? 1 : 0] += Iy;
      }
      // Each part's angular velocity, ω = L / I about the same axis (°/s): the average rate at which the part's
      // mass circles that axis. (A part is several bodies that don't all rotate together, so this is the
      // meaningful single number; it makes L = Iω hold exactly for every part.)
      const w = (L, Ii) => (Ii > 1e-12 ? L / Ii / deg : 0);
      const omega = { fb: [w(front, I.fb[0]), w(back, I.fb[1])], bl: [w(body, I.bl[0]), w(legs, I.bl[1])],
        fbY: [w(frontY, IY.fb[0]), w(backY, IY.fb[1])], blY: [w(bodyY, IY.bl[0]), w(legsY, IY.bl[1])],
        bt: [w(rest, I.bt[0]), w(tail, I.bt[1])], btY: [w(restY, IY.bt[0]), w(tailY, IY.bt[1])] };
      // (…Y: the same parts about the side-to-side axis ŷ, for a lesson that asks for it)
      plots.push({ t: game.clock, speed, fb: [front, back], bl: [body, legs], total: st.L[0],
        fbY: [frontY, backY], blY: [bodyY, legsY], totalY: st.L[1], I, omega, bt: [rest, tail], btY: [restY, tailY] });
    }
    const show = want && plots.samples.length > 0;
    $("plots").hidden = !show;
    document.body.classList.toggle("plots-on", show);
    if (show) plots.draw();
    updatePlotMarkers(show);
  }

  // The plots' quantities drawn on the body (world frame), in the plot lines' colours: the tilt angle
  // between "straight up" and the body's back, the axis it is turning about, and the two parts' angular
  // momentum along the body (the same pair the momentum plot shows).
  // Between movements the body is still, so the turning speed and the parts' angular momentum drop to 0;
  // with instant sliders that would make their markers blink on for one frame. The markers instead keep
  // the last turning axis and momentum directions (fixed to the body) and fade their size over ~1 s,
  // while the labels always give the value right now.
  const markHold = { t: 0, speed: 0, axis: null, L: [0, 0], sign: [1, 1], w: [0, 0], wSign: [1, 1] };
  function updatePlotMarkers(show) {
    // the markers of the plots switched on (any combination) and the one under the mouse; none chosen, none drawn
    const which = plots.active;
    if (!show || !which.size || game.phase === "landed" || game.phase === "absorbing") return renderer.setMarkers(null);
    // (paused, the held markers don't fade: they stay as they were at the moment of pausing, and once the body has
    // been moved they show that move's values exactly, which poseStep holds while the body is still)
    const now = performance.now(), fade = game.paused ? (game.posed ? 0 : 1) : Math.exp(-Math.min(0.1, (now - (markHold.t || now)) / 1000) / 0.6);
    markHold.t = now;
    const R = game.R, col = (j) => [R[j], R[3 + j], R[6 + j]]; // body axes in the world: x̂ (long axis), ŷ, ẑ (back)
    const tilt = Math.acos(Math.max(-1, Math.min(1, R[5]))) / deg;
    const O = game.Omega || [0, 0, 0], speed = Math.hypot(O[0], O[1], O[2]) / deg;
    if (speed > 1) markHold.axis = v.scale(O, 1 / Math.hypot(O[0], O[1], O[2])); // body frame, so it turns with the body
    markHold.speed = Math.max(speed, markHold.speed * fade);
    const st = FC.physics.state(game.model, game.shape, game.sdot || {});
    // the pair the plot is showing, each part's centre of mass in the world, and its arrow along ±x̂ (or ±ŷ when a
    // lesson measures the momentum about the side-to-side axis, like the inertia lesson's leg swing)
    const ax = plots.pairL && plots.pairL.endsWith("Y") ? 1 : 0, legW = plots.legName || "legs";
    const pair = plots.pair || "fb", names = pair === "fb" ? ["L front", "L back"] : pair === "bt" ? ["L body", "L tail"] : ["L body", `L ${legW}`];
    const inPart = (b, i) => (pair === "fb" ? (b.r[0] >= 0) === (i === 0) : pair === "bt" ? (b.part === "tail") === (i === 1)
      : /leg/.test(b.part || "") === (i === 1));
    const pL = plots.pairL || pair, S = plots.samples, maxL = Math.max(1e-6, ...S.map((p) => Math.max(Math.abs(p[pL][0]), Math.abs(p[pL][1]))));
    const x = col(0);
    const info = [0, 1].map((i) => {
      let m = 0, L = 0, I = 0, Ia = 0, mt = 0; const c = [0, 0, 0], ct = [0, 0, 0];
      for (const b of st.bodies) if (inPart(b, i)) {
        m += b.m; L += b.L[ax]; for (let k = 0; k < 3; k++) c[k] += b.m * b.r[k];
        if (!/leg/.test(b.part || "") && b.part !== "tail") { mt += b.m; for (let k = 0; k < 3; k++) ct[k] += b.m * b.r[k]; } // its torso
        I += (b.IC ? b.IC[0] : 0) + b.m * (b.r[1] * b.r[1] + b.r[2] * b.r[2]); // about the long axis through the centre of mass
        Ia += ax === 0 ? 0 : (b.IC ? b.IC[4] : 0) + b.m * (b.r[0] * b.r[0] + b.r[2] * b.r[2]); // about ŷ, when that is the plotted axis
      }
      if (ax === 0) Ia = I;
      if (Math.abs(L) > 1e-9) markHold.sign[i] = L >= 0 ? 1 : -1;
      markHold.L[i] = Math.max(Math.abs(L), markHold.L[i] * fade);
      const w = Ia > 1e-12 ? L / Ia / deg : 0; // this part's ω = L / I about the plotted axis, °/s
      if (Math.abs(w) > 1) markHold.wSign[i] = w >= 0 ? 1 : -1;
      markHold.w[i] = Math.max(Math.abs(w), markHold.w[i] * fade);
      const cm = v.scale(c, 1 / Math.max(m, 1e-9));
      // where its momentum arrow starts: the centre of mass of the part's torso, so the arrow starts inside the body
      // (the whole part's centre of mass can fall outside it: the back half's hind legs and tail pull it down and
      // back, out of the rump); a part with no torso (the legs, the tail) uses its own centre of mass
      const anchor = mt > 0 ? v.scale(ct, 1 / mt) : cm;
      return { m, I, cm, anchor, L, w, color: plots.C[i === 0 ? "front" : pair === "fb" ? "back" : pair === "bt" ? "tail" : "legs"] };
    });
    // per-part angular velocity: a curved arrow around the plotted axis at each part (along the long axis it sits
    // a little beyond the part's middle, clear of the inertia ring), turning the way the part turns. Each keeps its
    // own side, the first part's toward the head and the second's toward the tail: body and legs (or body and tail)
    // both have their centres of mass close to the cat's, so choosing the side by where that centre sat made the
    // two rings jump from side to side as it crossed the middle.
    const spins = info.map((p, i) => {
      const along = ax === 0 ? v.add(game.pos, v.scale(x, (i === 0 ? 1 : -1) * (Math.abs(p.cm[0]) + 0.12))) : v.add(game.pos, mv(R, p.cm));
      return { center: along, axis: v.scale(col(ax), markHold.wSign[i]), strength: markHold.w[i] / 60, color: p.color,
        name: `ω ${(pair === "fb" ? ["front", "back"] : pair === "bt" ? ["body", "tail"] : ["body", legW])[i]} ${Math.round(p.w)}°/s` };
    });
    // momentum arrows along ±x̂ from inside each part's torso (see anchor above), labelled with the part's L right now (10⁻³ kg·m²/s,
    // signed, like the plot); none at all once the (held, fading) value would read 0.0, so a still cat shows no arrows
    const parts = momentumArrows ? [] : info.map((p, i) => ({ pos: v.add(game.pos, mv(R, p.anchor)), dir: v.scale(col(ax), markHold.sign[i]),
      size: markHold.L[i] < 5e-5 ? 0 : markHold.L[i] / maxL, color: p.color, name: `${names[i]} ${(Math.abs(p.L) < 5e-5 ? 0 : p.L * 1e3).toFixed(1)}` }));
    // inertia rings: a thin ring round the long axis (the axis each I is taken about, drawn dashed), level with each
    // part, labelled with its I. All the same size (10 cm): the ring shows which axis and which part, the label how
    // much (sizes scaled to I only repeated the numbers, and less exactly).
    const inames = pair === "fb" ? ["front", "back"] : pair === "bt" ? ["body", "tail"] : ["body", legW];
    const inertia = info.map((p, i) => ({ center: v.add(game.pos, v.scale(x, p.cm[0])), axis: x, k: 0.1,
      color: p.color, name: `I ${inames[i]} ${(p.I * 1e3).toFixed(1)}` }));
    renderer.setMarkers({ com: game.pos, up: col(2), tilt, axis: markHold.axis ? mv(R, markHold.axis) : null, speed,
      turnStrength: Math.min(1, markHold.speed / 60), parts, inertia, spins, show: which });
  }

  // Model 0: an arrow for each body's angular momentum L_i (world frame), from the body's centre of mass.
  // They always add to zero: when one body turns one way, the others carry the opposite angular momentum.
  const BODY_COLORS = [0xe8833a, 0x2a78d6, 0x1baf7a];
  let momentumArrows = false; // switched on by the lessons that are about angular momentum
  function updateMomentumArrows() {
    if (menu.open || game.model.kind !== "model0" || !momentumArrows) return renderer.setVectors(null);
    const st = FC.physics.state(game.model, game.shape, game.phase === "float" ? game.sdot || {} : {});
    renderer.setVectors(st.bodies.map((b, i) => ({ v: mv(game.R, b.L), color: BODY_COLORS[i] })));
  }

  // ---------- guided lessons: menu → Lessons → Start → lesson 1, all on the game screen ----------
  // start(): pick the model and mode (as the menu does), then set panel inputs by id.
  function setInput(id, value) {
    const el = $(id);
    if (!el) return;
    if (id === "height") el.value = nearestHeightIndex(value);
    else if (el.type === "checkbox") el.checked = !!value;
    else el.value = value;
    el.dispatchEvent(new Event(el.tagName === "SELECT" || el.type === "checkbox" ? "change" : "input"));
  }
  let lessonR0 = FC.m3.I(); // orientation when a Model 0 lesson started
  const lessonApi = {
    game,
    get landings() { return game.landings; },
    set: setInput,
    start({ model, mode, inputs = {} }) {
      menu.model = model; menu.mode = mode;
      closeMenu(); // applies the model and mode, like the Start button
      for (const [id, value] of Object.entries(inputs)) setInput(id, value);
      reset();
    },
    // Model 0 (lessons 1–4): floating in zero-g practice, level, straight; leg mass as given.
    useModel0(legMass) {
      const i = FC.models.findIndex((m) => m.id === "0");
      FC.models[i] = FC.makeModel0Game(legMass);
      // 0.5× time: slow enough to watch the bodies move, quick enough that they keep up with the sliders
      this.start({ model: "0", mode: "float", inputs: { speed: 0.5 } });
      if (game.model !== FC.models[i]) setModel("0"); // already Model 0 but another leg mass: rebuild
      lessonR0 = game.R.slice();
      // Broadside view (its long axis runs left-right on screen), centred, and further back on a
      // narrow scene so the whole body fits between the lesson card (top left) and the plots (top right).
      const w = $("stage").clientWidth;
      Object.assign(renderer.orbit, { theta: 0.35, phi: 1.33, dist: Math.min(3, Math.max(1.5, (1.5 * 760) / Math.max(w, 250))) });
    },
    get model() { return game.model; },
    get m0() { return game.model.m0; },
    get s() { return game.shape; },
    get st() { return FC.physics.state(game.model, game.shape, game.phase === "float" ? game.sdot || {} : {}); },
    net: () => FC.m3.log(FC.m3.mul(game.R, FC.m3.T(lessonR0))), // rotation of the back cylinder since the start (world frame)
    // a point given in the body (cat) frame → world: pos + R (p − centre of mass)
    toWorld(p) {
      const com = FC.physics.configuration(game.model, game.shape).com;
      return v.add(game.pos, mv(game.R, v.sub(p, com)));
    },
    // Run a sequence of slider moves n times (lesson 4's "Do one loop"); autoBusy() while it runs.
    autoLoop(moves, n = 1) { for (let i = 0; i < n; i++) autoQueue.push(...moves.map((m) => m.slice())); },
    autoBusy: () => !!autoCur || autoQueue.length > 0,
    // Which pair of parts the live plots compare, and the momentum's axis (Laxis 1 = ŷ); cleared with the lesson.
    plotFocus(focus) { if (plots) { plots.focus = focus; plots.lessonPick = null; } },
    // Only the body controls a lesson needs (keys, e.g. ["psi"]; [] = none, null = all): the rest are
    // hidden in the panel and on the thumb pad and ignore their keys. With none, "Your body" is hidden.
    allowControls(list) {
      controls.setAllowed(list);
      touchpad.showAllowed();
      $("controls").closest("section").hidden = !!list && list.length === 0;
    },
    // visual aids on the scene (no effect on the physics)
    fx: {
      ghost: (on) => renderer.setGhost(on), line: (a, b) => renderer.setLine(a, b),
      glow: (i) => renderer.setGlow(i), ring: (on) => renderer.setRing(on), oneBody: (on) => renderer.setOneBody(on),
      arrows: (on) => (momentumArrows = !!on),
      clear: () => { renderer.clearFx(); momentumArrows = false; if (plots) { plots.focus = null; plots.lessonPick = null; } autoQueue = []; },
    },
  };
  let lesson = null;

  function startLesson(id) {
    if (lesson) lesson.destroy();
    closeLessonsHome();
    document.body.classList.add("in-lesson");
    FC.sound.quiet(true); // lessons are silent
    game.landings = []; // a fresh record for this lesson's checks
    lesson = FC.lessons.mount(lessonApi, $("lesson-card"), id, {
      next: (n) => startLesson(n),
      home: () => openLessonsHome(),
      exit: () => { endLesson(); openMenu(); },
    }, $("lesson-viz"));
    if (!lesson) endLesson();
    // Model 0 lessons: the panel shows only Model 0's controls (no cat modes, drop settings or Drop button).
    document.body.classList.toggle("lesson-model0", !!lesson && game.model.kind === "model0");
  }
  function endLesson() {
    if (lesson) lesson.destroy();
    lesson = null;
    document.body.classList.remove("in-lesson", "lesson-model0");
    FC.sound.quiet(false);
    applySize(); // back to the picked cat size
  }

  // The Lessons screen: an overlay like the main menu (the menu's turning cat stays behind it).
  function openLessonsHome() {
    endLesson();
    if (!menu.open) openMenu();
    $("menu").classList.add("closed");
    $("lessons-home").classList.remove("closed");
    const done = FC.lessons.progress(), L = FC.lessons.LESSONS, n = L.filter((x) => done[x.id]).length;
    const nextUp = L.find((x) => !done[x.id]);
    $("lh-count").textContent = `${n} of ${L.length} done`;
    $("lh-bar").style.width = `${(100 * n) / L.length}%`;
    $("lh-continue").hidden = !(n > 0 && nextUp);
    if (nextUp) $("lh-continue").textContent = `Continue: lesson ${nextUp.id}`;
    $("lh-list").innerHTML = L.map((x) => `<li><button data-id="${x.id}" class="${done[x.id] ? "done" : ""}">
      <span class="lh-n">${done[x.id] ? "✓" : x.id}</span><span><b>${x.title}</b><small>${x.tagline}</small></span></button></li>`).join("");
    $("lh-start").focus({ preventScroll: true });
  }
  function closeLessonsHome() {
    $("lessons-home").classList.add("closed");
    $("menu").classList.remove("closed");
  }
  const lessonsHomeOpen = () => !$("lessons-home").classList.contains("closed");
  $("menu-lessons").addEventListener("click", openLessonsHome);
  if ($("panel-lessons")) $("panel-lessons").addEventListener("click", (e) => { e.preventDefault(); openLessonsHome(); });
  $("lh-start").addEventListener("click", () => startLesson(1));
  $("lh-continue").addEventListener("click", () => { const d = FC.lessons.progress(); startLesson((FC.lessons.LESSONS.find((x) => !d[x.id]) || {}).id || 1); });
  $("lh-list").addEventListener("click", (e) => { const b = e.target.closest("button[data-id]"); if (b) startLesson(+b.dataset.id); });
  $("lh-back").addEventListener("click", () => { closeLessonsHome(); buildMenu(); });
  $("lh-reset").addEventListener("click", () => { FC.lessons.reset(); openLessonsHome(); });

  game.level = Math.min(LEVELS.length - 1, store.get("level", 0));
  initModels();
  if (FC.models.some((m) => m.id === menu.model && m.available) && menu.model !== game.model.id) {
    $("model-select").value = menu.model;
    setModel(menu.model);
  }
  // After a reload the browser keeps our old "in game" history entry: clear it rather than going back
  // (going back would leave the page or reopen the menu over whatever starts next).
  if (history.state && history.state.fcGame) history.replaceState(null, "");
  openMenu(false, true);
  // Links into the course: index.html?lessons opens the Lessons screen, ?lesson=N starts lesson N.
  const qs = new URLSearchParams(location.search);
  if (qs.has("lesson")) startLesson(+qs.get("lesson"));
  else if (qs.has("lessons")) openLessonsHome();
  FC.game = game; // handy for debugging from the console
  FC.renderer = renderer;
  FC.controls = controls; // (and the target shape the panel, keys and touch controls write)
  FC.renderer = renderer; // (and the scene, for close-up screenshots)
  requestAnimationFrame(frame);
})();
