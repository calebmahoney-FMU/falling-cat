// Guided lessons: a short, visual course from Model 0 (two cylinders and a leg) to
// the four cats. Little reading, more seeing: each lesson has a one-line goal, a few
// short steps checked live, a visual on the scene that shows the idea as it happens,
// and a two-sentence takeaway with a link to the math on the physics page.
//
// Everything runs inside the game (index.html). The game passes an `api`:
//   game, start({ model, mode, inputs }), landings (one record per landing: model, mode,
//   height, worst, bend, legs, impact, v, d, demo, optimized, n), set(id, value)
//   Model 0 (lessons 1–4): useModel0(legMass), s (shape), st (FC.physics.state now),
//   net() (rotation vector of the back cylinder since the lesson started, world frame)
//   toWorld(p) (a point in the body frame → world), fx: { ghost(on), line(a, b), glow(i), ring(on) }
// Progress is kept in this browser (localStorage).
var FC = (globalThis.FC = globalThis.FC || {});

FC.lessons = (function () {
  const deg = Math.PI / 180;
  const KEY = "fallingcat.lessons", VKEY = "fallingcat.lessons.v";
  const save = (p) => { try { localStorage.setItem(KEY, JSON.stringify(p)); } catch {} };
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  // Saved progress follows the lessons when they are renumbered (each step runs once):
  //   version 2 put two lessons between 3 and 4, so old lessons 4–7 became 6–9;
  //   version 3 swapped lessons 1 and 2 (zero angular momentum first: the simplest thing to see);
  //   version 4 (Dec 2026): inertia first again (1 ↔ 2), the falling model A lesson (6) dropped, model B's
  //   lesson moved into zero g as lesson 6 (new), and the falling model B lesson (7) became the final
  //   "Put it together" (9); landing 8 → 7, flexible spine 9 → 8.
  try {
    const v = +(localStorage.getItem(VKEY) || 1);
    if (v < 4) {
      let p = read(), q = {};
      const remap = (map) => { q = {}; for (const k in p) if (map[k] !== null) q[map[k] ?? k] = p[k]; p = q; };
      if (v < 2) { q = {}; for (const k in p) q[+k >= 4 ? +k + 2 : k] = p[k]; p = q; }
      if (v < 3) remap({ 1: 2, 2: 1 });
      remap({ 1: 2, 2: 1, 6: null, 7: 9, 8: 7, 9: 8 });
      save(p); localStorage.setItem(VKEY, "4");
    }
  } catch {}
  const load = read;
  const f = (x, d = 0) => (Math.abs(x) < 0.5 * 10 ** -d ? 0 : x).toFixed(d);

  // Landings since a step began (cat lessons).
  const newLandings = (api, mem) => api.landings.slice(mem.from || 0);
  const beginLandings = (api, mem) => { mem.from = api.landings.length; };
  const rolled = (api) => 180 - Math.abs(FC.sim.rollError(api.game.R)) / deg; // a cat dropped upside down: how far it has turned over
  // Exact targets are forgiving: a slider or key is hard to stop on one number, so "back to 0" counts
  // anywhere within TOL (6°) of it, and legs count as tucked below 25% and spread above 75%.
  // "d° or more" targets are kept as asked.
  const TOL = 6 * deg;
  const near0 = (x) => Math.abs(x) <= TOL;
  const atLeast = (x, d) => x >= (d - 0.5) * deg; // "d° or more" stays as asked (a value shown as d° counts)
  const tucked = (x) => x < 0.25, spread = (x) => x > 0.75;
  const legsText = (s) => `front legs ${tucked(s.front) ? "tucked" : spread(s.front) ? "spread" : "half"}, back ${tucked(s.back) ? "tucked" : spread(s.back) ? "spread" : "half"}`;

  // Lesson 4: one Model 0 loop per step. A loop counts once the body has been folded and twisted at the same
  // time and is back at the start shape; its turn is the rotation since the step began (body frame), and it
  // must go the same way as the first loop (twisting before folding runs the loop backwards and undoes a turn).
  const turnSince = (api, R0) => FC.m3.log(FC.m3.mul(FC.m3.T(R0), api.game.R)); // body-frame rotation vector
  // One full-size loop for the "Do one loop" button: fold, twist, unfold, untwist (in the direction of your own first loop).
  const loopMoves = (mem) => {
    const [sa, sp] = mem.signs || [1, 1];
    return [["alpha", 90 * deg * sa], ["psi", 180 * deg * sp], ["alpha", 0], ["psi", 0]];
  };
  // Lesson 5's loop for model A: tuck the front legs (back spread), twist all the way, swap legs, untwist.
  // It twists the way you already twisted, if you have, so repeated loops keep turning the cat the same way.
  const catLoop = (api, mem) => {
    const tw = api.game.shape.twist;
    if (!mem.twSign) mem.twSign = Math.abs(tw) > 5 * deg ? Math.sign(tw) : 1;
    return [["front", 0], ["back", 1], ["twist", 180 * deg * mem.twSign], ["front", 1], ["back", 0], ["twist", 0]];
  };
  function loopStep(k) {
    return {
      text: `Loop ${k}: fold, twist, unfold, untwist.`,
      begin(api, mem) { mem.R0 = api.game.R.slice(); mem.corner = false; mem.warn = ""; },
      status(api, mem) {
        const s = api.s, total = `${f(FC.m3.v.norm(api.net()) / deg)}° so far`;
        if (mem.warn) return `${mem.warn} · ${total}`;
        const next = !mem.corner ? (Math.abs(s.alpha) < 60 * deg ? "fold the leg (α to ±90°)" : "twist (ψ to ±180°)")
          : !near0(s.alpha) ? "unfold the leg (α to 0)" : "untwist (ψ to 0)";
        return `Now: ${next} · ${total}`;
      },
      check(api, mem) {
        const s = api.s;
        if (Math.abs(s.alpha) >= 60 * deg && Math.abs(s.psi) >= 60 * deg) {
          mem.corner = true; mem.warn = "";
          if (!mem.signs) mem.signs = [Math.sign(s.alpha) || 1, Math.sign(s.psi) || 1]; // the "Do one loop" button copies your direction
        }
        if (!mem.corner || !near0(s.psi) || !near0(s.alpha)) return false;
        mem.corner = false;
        const r = turnSince(api, mem.R0), turn = FC.m3.v.norm(r) / deg;
        if (mem.axis && FC.m3.v.dot(r, mem.axis) < 0) { mem.warn = "That loop ran backwards (twist came first) and undid a turn"; mem.R0 = api.game.R.slice(); return false; }
        if (turn < 5) { mem.warn = `That loop turned only ${f(turn)}°: fold before you twist`; mem.R0 = api.game.R.slice(); return false; }
        mem.axis = mem.axis || r;
        (mem.loops = mem.loops || []).push(turn);
        mem.total = FC.m3.v.norm(api.net()) / deg;
        return true;
      },
    };
  }

  // ---------- the equations each lesson shows (live numbers) ----------
  // I about the long axis x̂ through the whole cat's centre of mass: a body's own I_xx plus m d², d = its distance from that axis.
  const IxOf = (b) => (b.IC ? b.IC[0] : 0) + b.m * (b.r[1] * b.r[1] + b.r[2] * b.r[2]);
  // the state right now, with the shape's rates (lessons 6, 9, 10 read Ω and h while the body moves)
  const live = (api) => FC.physics.state(api.game.model, api.game.shape, api.game.sdot || {});
  const VI = `<var class="vI">I</var>`;
  const eqBox = (main, ...lines) => `<div class="lv-eq"><div class="lv-eq-main">${main}</div>${lines.filter(Boolean).map((l) => `<div>${l}</div>`).join("")}</div>`;
  // Two groups of parts about the long axis through the centre of mass: each one's I, its L and ω = L / I (°/s).
  // The two L always add to zero, so I_A ω_A = −I_B ω_B.
  const groups = (st, inA) => {
    const g = [{ I: 0, L: 0 }, { I: 0, L: 0 }];
    for (const x of st.bodies) { const k = inA(x) ? 0 : 1; g[k].I += IxOf(x); g[k].L += x.L[0]; }
    return g.map((q) => ({ ...q, w: q.I > 1e-12 ? q.L / q.I / deg : 0 }));
  };
  const m0Front = (b) => b.part !== "back cylinder"; // Model 0: the front cylinder carries the leg
  const catFront = (b) => b.r[0] >= 0; // a cat's front half: the parts ahead of the centre of mass (as the live plots split it)
  const wTxt = (x) => (Math.abs(x) < 0.5 ? "0" : f(x));
  const catBody = (b) => !/leg/.test(b.part || ""); // a cat's body (everything but the legs), as the live plots split it
  // conservation, as angular velocities: front vs back (lesson 8), or body vs legs (lessons 6 and 9, where a bend and
  // sweep trades its angular momentum between the body and the legs)
  const consEq = (st, inA, sub = ["f", "b"], names = "f = front half, b = back half") => {
    const [a, b] = groups(st, inA), [p, q] = sub;
    return eqBox(`${VI}<sub>${p}</sub><var>ω</var><sub>${p}</sub> = −${VI}<sub>${q}</sub><var>ω</var><sub>${q}</sub>`,
      `${f(a.I * 1e3, 1)} × ${wTxt(a.w)}°/s = −${f(b.I * 1e3, 1)} × ${wTxt(b.w)}°/s <small>(${VI} in 10⁻³ kg·m²; ${names})</small>`);
  };
  const bodyLegsEq = (st) => consEq(st, catBody, ["body", "legs"], "about the long axis");
  // conservation, as turn angles (lessons 3, 4, 5)
  const angleEq = (st, inA) => {
    const [a, b] = groups(st, inA);
    return eqBox(`${VI}<sub>f</sub> θ<sub>f</sub> = −${VI}<sub>b</sub> θ<sub>b</sub>: the lighter half turns further`,
      `Now: ${VI}<sub>f</sub> = <b>${f(a.I * 1e3, 2)}</b>, ${VI}<sub>b</sub> = <b>${f(b.I * 1e3, 2)}</b> <small>(10⁻³ kg·m², about the long axis)</small>`);
  };

  // ---------- small on-scene visuals (HTML) ----------
  const viz = {
    meter: (label, frac, note) => `<div class="lv-label">${label}</div>
      <div class="lv-meter"><div style="width:${Math.max(2, Math.min(100, 100 * frac))}%"></div></div><div class="lv-note">${note}</div>`,
    // two signed bars from a centre line, and their sum
    balance: (a, b, scale, labels) => {
      const w = (x) => `${Math.min(50, (50 * Math.abs(x)) / scale)}%`, side = (x) => (x >= 0 ? "left:50%" : "right:50%");
      return `<div class="lv-label">Angular momentum along the body</div>
        <div class="lv-bal"><i style="${side(a)};width:${w(a)};background:#e8833a"></i><span>${labels[0]}</span></div>
        <div class="lv-bal"><i style="${side(b)};width:${w(b)};background:#2a78d6"></i><span>${labels[1]}</span></div>
        <div class="lv-note">Front + back = <b>${f(a + b, 1) === "-0.0" ? "0.0" : f(a + b, 1)}</b> (always zero)</div>`;
    },
    bars: (items) => {
      const max = Math.max(1, ...items.map((x) => x.value));
      return `<div class="lv-label">Hit on landing (× body weight)</div><div class="lv-bars">${items.map((x) =>
        `<div><b>${f(x.value)}×</b><i style="height:${Math.max(4, (64 * x.value) / max)}px;background:${x.color}"></i><span>${x.label}</span></div>`).join("")}</div>`;
    },
    badges: (rows) => `<div class="lv-label">Ready to land?</div><table class="lv-badges"><tr><th></th><th>feet</th><th>spine</th><th>legs</th></tr>${rows.map((r) =>
      `<tr><td>${r.label}</td>${r.ok.map((ok) => `<td class="${ok ? "y" : "n"}">${ok ? "✓" : "✗"}</td>`).join("")}</tr>`).join("")}</table>`,
  };

  const LESSONS = [
    // ---------------------------------------------------------------- Model 0
    {
      id: 1, title: "Inertia", tagline: "Fold the leg: the moment of inertia drops.",
      controls: ["alpha"], // body controls this lesson needs
      goal: "Fold the leg and watch the moment of inertia about the long axis.", math: "inertia",
      // The live plots compare the leg with the body (both cylinders). Folding the leg swings it about its hinge,
      // the body's side-to-side axis ŷ, so the angular momentum plot shows that axis (the body tips the other way);
      // the moment of inertia plot stays about the long axis, the axis this lesson is about.
      setup(api, mem) {
        api.useModel0(0.3); api.fx.ghost(true); api.fx.oneBody(true); const st = api.st; mem.J0 = st.J[0]; mem.d0 = Math.hypot(st.bodies[2].r[1], st.bodies[2].r[2]);
        if (api.plotFocus) api.plotFocus({ pair: "bl", Laxis: 1 });
      },
      steps: [
        { text: "Fold the leg forward: leg angle <var>α</var> to 80° or more.", status: (api) => `α = ${f(api.s.alpha / deg)}°`,
          check(api, mem) {
            if (!atLeast(api.s.alpha, 80) || !near0(api.s.beta)) return false;
            const st = api.st; mem.J1 = st.J[0]; mem.d1 = Math.hypot(st.bodies[2].r[1], st.bodies[2].r[2]); return true;
          } },
      ],
      // a dashed line: the leg's distance d from the long axis (through the centre of mass)
      frame(api) {
        const conf = api.st.conf, p = conf.bodies[2].p;
        api.fx.line(api.toWorld(p), api.toWorld([p[0], conf.com[1], conf.com[2]]));
      },
      viz(api, mem) {
        const st = api.st, j = st.J[0], leg = st.bodies[2], d = Math.hypot(leg.r[1], leg.r[2]), own = leg.IC[0];
        return viz.meter("Moment of inertia about the long axis", j / mem.J0,
          `${f(100 * (j / mem.J0 - 1))}% · leg ${f(100 * d)} cm from the axis (dashed line)`) +
          eqBox(`${VI} = Σ (${VI}<sub>own</sub> + <var>m d</var>²)`,
            `Leg: ${f(own * 1e3, 2)} + ${leg.m.toFixed(2)} kg × (${d.toFixed(3)} m)² = ${f(own * 1e3, 2)} + ${f(leg.m * d * d * 1e3, 2)} = <b>${f(IxOf(leg) * 1e3, 2)}</b>`,
            `Body + leg: ${VI} = <b>${f(j * 1e3, 2)}</b> <small>(${VI} in 10⁻³ kg·m², about the long axis)</small>`);
      },
      takeaway: (api, mem) => `Folding the leg moved its mass from ${f(100 * mem.d0)} cm to ${f(100 * mem.d1)} cm from the long axis, and the moment of
        inertia of body + leg about that axis dropped <b>${f(100 * (1 - mem.J1 / mem.J0))}%</b>. Each bit of mass counts as <var>m d</var>², so mass close
        to an axis barely counts: tucking a leg in makes the moment of inertia much smaller.`,
    },
    {
      id: 2, title: "Zero angular momentum", tagline: "Twist one half: the other turns back.",
      plots: { pair: "fb" }, // the graphs start on front vs back: the halves twist against each other
      controls: ["psi"], // body controls this lesson needs
      goal: "Twist the front half and watch what the back half does.", math: "momentum",
      // The leg has its real mass (0.3 kg), as drawn: the front half (cylinder + leg) is harder to turn than the back.
      setup(api) { api.useModel0(0.3); api.fx.ghost(true); },
      steps: [
        { text: "Twist: <var>ψ</var> to +90° or more.", status: (api) => `ψ = ${f(api.s.psi / deg)}°`,
          check(api, mem) { if (!atLeast(api.s.psi, 90) || !near0(api.s.beta)) return false; mem.psi = api.s.psi; mem.net = api.net()[0]; return true; } },
        { text: "Untwist: <var>ψ</var> back to 0.", status: (api) => `ψ = ${f(api.s.psi / deg)}°`,
          check(api, mem) { if (!near0(api.s.psi)) return false; mem.back = FC.m3.v.norm(api.net()); return true; } },
      ],
      // The live equation: the front half is the front cylinder plus the leg hinged to it (bodies 0 and 2).
      viz(api, mem) {
        const b = api.st.bodies, a = (b[0].L[0] + b[2].L[0]) * 1e3, c = b[1].L[0] * 1e3;
        // I about the long axis through the centre of mass; ω = L/I (°/s): I_f ω_f = −I_b ω_b, live
        const Ix = (k) => (b[k].IC ? b[k].IC[0] : 0) + b[k].m * (b[k].r[1] * b[k].r[1] + b[k].r[2] * b[k].r[2]);
        const If = (Ix(0) + Ix(2)) * 1e3, Ib = Ix(1) * 1e3, wf = If ? a / If / deg : 0, wb = Ib ? c / Ib / deg : 0;
        const w = (x) => (Math.abs(x) < 0.5 ? "0" : f(x));
        return eqBox(`${VI}<sub>f</sub><var>ω</var><sub>f</sub> = −${VI}<sub>b</sub><var>ω</var><sub>b</sub>`,
            `${f(If, 2)} × ${w(wf)}°/s = −${f(Ib, 2)} × ${w(wb)}°/s <small>(${VI} in 10⁻³ kg·m²; f = front + leg, b = back)</small>`);
      },
      // The halves turn opposite ways about the shared axis; together they make up the twist ψ.
      takeaway: (api, mem) => {
        const back = Math.abs(mem.net / deg), front = mem.psi / deg - back;
        return `You twisted the halves ${f(mem.psi / deg)}° apart. The back half turned <b>${f(back)}°</b> one way, but the front half,
          which carries the leg, only <b>${f(front)}°</b> the other way: its leg gives it more moment of inertia (lesson 1), so it is harder to turn. Their angular momenta
          were still equal and opposite, <var class="vI">I</var><sub>f</sub><var>ω</var><sub>f</sub> = −<var class="vI">I</var><sub>b</sub><var>ω</var><sub>b</sub>, so the total stayed exactly zero
          and the half with more <var class="vI">I</var> turned less. Untwisting undid it, and the body ended up right back on its ghost.`;
      },
    },
    {
      id: 3, title: "A loop makes a turn", tagline: "Same moves in a loop: the whole body turns.",
      plots: { pair: "fb" }, // the graphs start on front vs back: the loop is the halves twisting with the leg folded
      controls: ["alpha", "psi"], // body controls this lesson needs
      goal: "Get back to the starting shape, but turned.", math: "geometry",
      setup(api) { api.useModel0(0.3); api.fx.ghost(true); },
      steps: [
        { text: "Fold the leg: <var>α</var> ≥ 80°.", status: (api) => `α = ${f(api.s.alpha / deg)}°`, check: (api) => atLeast(api.s.alpha, 80) },
        { text: "Twist: <var>ψ</var> ≥ 110°.", status: (api) => `ψ = ${f(api.s.psi / deg)}°`, check: (api) => atLeast(api.s.psi, 110) },
        { text: "Unfold the leg: <var>α</var> back to 0.", status: (api) => `α = ${f(api.s.alpha / deg)}°`, check: (api) => near0(api.s.alpha) },
        { text: "Untwist: <var>ψ</var> back to 0.", status: (api) => `ψ = ${f(api.s.psi / deg)}°`,
          check(api, mem) {
            const s = api.s;
            if (!near0(s.psi) || !near0(s.alpha) || !near0(s.beta)) return false;
            mem.turn = FC.m3.v.norm(api.net()) / deg; return true;
          } },
      ],
      viz: (api) => angleEq(api.st, m0Front),
      takeaway: (api, mem) => `Your body is back in its starting shape, yet it has turned <b>${f(mem.turn)}°</b> from the ghost. Twisting with the leg folded and
        untwisting with it down don't cancel, and that mismatch is the turn: rotating with nothing to push against.`,
    },
    {
      id: 4, title: "Turns add up", tagline: "Repeat the loop: each one adds the same turn.",
      plots: { pair: "fb" }, // the graphs start on front vs back, as in lesson 3
      controls: ["alpha", "psi"], // body controls this lesson needs
      goal: "Do the loop three times. Bigger loops (fold 90°, twist 180°) turn more.", math: "geometry",
      setup(api) { api.useModel0(0.3); api.fx.ghost(true); },
      steps: [1, 2, 3].map(loopStep),
      // Buttons on the card that run full-size loops for you at a steady pace (the sliders move by themselves),
      // in the same direction as your own first loop if you did one. They count like hand-made loops.
      actions: [
        { label: "Do one loop", run: (api, mem) => api.autoLoop(loopMoves(mem), 1) },
        { label: "Do 3 loops", run: (api, mem) => api.autoLoop(loopMoves(mem), 3) },
      ],
      viz(api, mem) {
        const loops = mem.loops || [];
        return           `<div class="lv-note">${loops.length ? loops.map((t, i) => `Loop ${i + 1}: <b>${f(t)}°</b>`).join(" · ") : "Each loop's turn shows here."}</div>` +
          angleEq(api.st, m0Front);
      },
      takeaway: (api, mem) => `Your loops turned ${mem.loops.map((t) => `${f(t)}°`).join(", ")}: together <b>${f(mem.total)}°</b> from the ghost` +
        (Math.abs(mem.loops.reduce((a, b) => a + b, 0) - mem.total) > 10 ? " (a loop run backwards undid part of it)." : ".") +
        ` The same loop always gives the same small turn (a full-size one about 39° for this body), so repeating it adds up. That is how a cat gets all the way over.`,
    },
    {
      id: 5, title: "Same trick on a cat", tagline: "Tucked legs do the leg's job. No gravity yet.",
      plots: { pair: "fb" }, // the graphs start on front vs back: the tucked half turns further
      controls: ["twist", "front", "back"], // body controls this lesson needs
      goal: "Turn model A from upside down to feet-down, floating with no clock.", math: "tuck-turn",
      setup(api, mem) {
        api.start({ model: "A", mode: "float", inputs: { start: "upside", speed: 0.15, "coach-on": true } });
        mem.r0 = rolled(api);
      },
      steps: [
        { text: "Tuck the front legs <kbd>Z</kbd>, keep the back legs spread <kbd>V</kbd>.", short: "Tuck the front legs, back legs spread.",
          status: (api) => legsText(api.game.shape), check: (api) => tucked(api.game.shape.front) && spread(api.game.shape.back) },
        { text: "Twist all the way <kbd>E</kbd> or <kbd>Q</kbd>.", short: "Twist all the way.",
          status: (api) => `twist ${f(api.game.shape.twist / deg)}°`,
          check: (api) => atLeast(Math.abs(api.game.shape.twist), 150) && tucked(api.game.shape.front) },
        { text: "Swap legs: spread the front <kbd>X</kbd>, tuck the back <kbd>C</kbd>.", short: "Swap legs: front out, back tucked.",
          status: (api) => legsText(api.game.shape), check: (api) => spread(api.game.shape.front) && tucked(api.game.shape.back) },
        { text: "Untwist back to 0.", short: "Untwist back to 0.", status: (api) => `twist ${f(api.game.shape.twist / deg)}°`,
          check(api, mem) { if (!near0(api.game.shape.twist)) return false; mem.cycle = rolled(api) - mem.r0; return true; } },
        { text: "Repeat, following the coach, until your feet point down.", short: "Repeat until your feet point down.",
          status: (api) => `${f(180 - rolled(api))}° to go`,
          check: (api) => rolled(api) >= 160 && Math.abs(api.game.shape.twist) < 2 * TOL },
      ],
      // Buttons that run full loops for you (tuck front, twist all the way, swap legs, untwist) at a steady pace,
      // as lesson 4's do. They count like hand-made loops.
      actions: [
        { label: "Do one loop", run: (api, mem) => api.autoLoop(catLoop(api, mem), 1) },
        { label: "Do 3 loops", run: (api, mem) => api.autoLoop(catLoop(api, mem), 3) },
      ],
      // the half with tucked legs (the light one) glows
      frame(api) { const s = api.game.shape; api.fx.glow(Math.abs(s.front - s.back) > 0.4 ? (s.front < s.back ? 0 : 1) : null); },
      viz: (api) => angleEq(api.st, catFront),
      takeaway: (api, mem) => `One tuck, twist, swap, untwist cycle turned the cat <b>${f(mem.cycle)}°</b>. It's Model 0's loop: the tucked legs play the folded leg,
        making that half light so it turns further. Repeating it got you upright. Next, a much faster way to turn: bending the spine.`,
    },
    {
      id: 6, title: "Bend and sweep (model B)", tagline: "Bend the spine and sweep the bend around. No gravity yet.",
      plots: { pair: "bl" }, // the graphs start on body vs legs: in a bend and sweep they carry most of the angular momentum
      controls: ["bend", "dir"], // body controls this lesson needs
      goal: "Turn model B over with one sweep of a bent spine, floating with no clock.", math: "bend-twist",
      setup(api, mem) {
        api.start({ model: "B", mode: "float", inputs: { start: "upside", speed: 0.15, "coach-on": true } });
        api.fx.ring(true);
        mem.r0 = rolled(api);
      },
      steps: [
        { text: "Bend the spine most of the way: bend to 80° or more <kbd>W</kbd>.", short: "Bend the spine to 80° or more.",
          status: (api) => `bend ${f(api.game.shape.bend / deg)}°`,
          check(api, mem) { if (!atLeast(api.game.shape.bend, 80)) return false; mem.dir0 = api.game.shape.dir; mem.rBend = rolled(api); return true; } },
        { text: "Sweep the bend once around the ring: hold <kbd>A</kbd> or <kbd>D</kbd>, or circle the dial. The dot on the ring shows where it bends.",
          short: "Sweep the bend once around the ring.",
          status: (api, mem) => `${f((100 * Math.abs(api.game.shape.dir - mem.dir0)) / (2 * Math.PI))}% of a lap`,
          check(api, mem) { if (Math.abs(api.game.shape.dir - mem.dir0) < 2 * Math.PI * 0.97) return false; mem.lap = rolled(api) - mem.rBend; return true; } },
        { text: "Straighten the spine: bend back to 0 <kbd>S</kbd>.", short: "Straighten: bend back to 0.",
          status: (api) => `bend ${f(api.game.shape.bend / deg)}°`,
          check(api, mem) { if (!near0(api.game.shape.bend)) return false; mem.turn = rolled(api) - mem.r0; return true; } },
      ],
      viz: (api) => bodyLegsEq(live(api)),
      takeaway: (api, mem) => `One sweep of the bent spine turned the cat <b>${f(mem.lap)}°</b>, ${(mem.lap / 64).toFixed(1)}× the 64° of a whole tuck-and-turn cycle in lesson 5 (a fuller bend turns even more),
        and in a single smooth move. As the bend sweeps one way round, the whole body rolls the other way. That's why cats that can bend land from much lower drops.`,
    },
    // ---------------------------------------------------------------- the cats, landing
    {
      id: 9, title: "Put it together (model B)", tagline: "A real drop: bend, sweep, land.",
      plots: { pair: "bl" }, // the graphs start on body vs legs, as in lesson 6
      controls: ["bend", "dir", "front", "back"], // body controls this lesson needs
      goal: "Turn model B over while falling and land on your feet.", math: "bend-twist",
      setup(api) { api.start({ model: "B", mode: "free", inputs: { start: "upside", height: 3, speed: 0.15, "air-on": true, "coach-on": true } }); api.fx.ring(true); },
      steps: [
        { short: "Drop, bend, sweep once around, straighten, legs out. Land on your feet.",
          text: "Drop from 3 m, then do lesson 6's move against the clock: bend, sweep the bend once around the ring, straighten, and spread your legs. Land on your feet.",
          begin: beginLandings,
          check(api, mem) { const ok = newLandings(api, mem).find((x) => x.model === "B" && !x.demo && x.worst < 45); if (ok) mem.l = ok; return !!ok; } },
      ],
      viz: (api) => bodyLegsEq(live(api)),
      takeaway: (api, mem) => `You landed with your feet ${f(mem.l.worst)}° from straight down after a ${f(mem.l.height)} m drop, using only changes of shape:
        your total angular momentum stayed zero the whole way down. That's the whole course: inertia, zero angular momentum, loops that add up, and a
        bent spine that turns a cat over in one sweep.`,
    },
    {
      id: 7, title: "Landing", tagline: "Same drop, two cats: soft vs hard.",
      plots: { pair: "bl" }, // the graphs start on body vs legs: model C's reflex works mostly through its legs
      controls: [], // body controls this lesson needs
      goal: "Compare landing on folding knees with landing on rigid legs.", math: "landing",
      setup(api) { api.start({ model: "C", mode: "watch", inputs: { gravity: "earth", roll: 180, pitch: 0, delay: 60, strategy: "reflex", height: 3, speed: 0.3, "air-on": true } }); },
      steps: [
        { short: "Tap Drop: model C (knees) from 3 m.", text: "Drop model C (folding knees) from 3 m.", begin: beginLandings,
          check(api, mem) { const l = newLandings(api, mem).find((x) => x.model === "C" && x.mode === "watch" && Math.abs(x.height - 3) < 0.01); if (l) mem.c = l; return !!l; } },
        { short: "Switch Model to B (rigid legs), drop again.", text: "Switch the Model to <b>B</b> (rigid legs) in the panel and drop again.", begin: beginLandings,
          check(api, mem) { const l = newLandings(api, mem).find((x) => x.model === "B" && x.mode === "watch" && Math.abs(x.height - 3) < 0.01); if (l) mem.b = l; return !!l; } },
      ],
      // The bars, then where each number comes from: the body slows steadily over the stopping distance d,
      // so a = v²/(2d) and the ground pushes with F = m(g + a), i.e. F / mg = 1 + v²/(2gd) body weights.
      viz(api, mem) {
        const items = [], rows = [], G = 9.81;
        // enough digits that the sum checks out by hand
        const row = (name, l) => `<div class="lv-eq-row"><b>${name}</b> 1 + ${l.v.toFixed(2)}² / (2 × ${G} × ${l.d.toFixed(3)}) = <b>${f(l.impact)}×</b>
          <span>hit at ${l.v.toFixed(1)} m/s, stopped over ${f(100 * l.d)} cm</span></div>`;
        if (mem.c) { items.push({ label: "C: knees", value: mem.c.impact, color: "#1baf7a" }); rows.push(row("C:", mem.c)); }
        if (mem.b) { items.push({ label: "B: rigid", value: mem.b.impact, color: "#ef5d5d" }); rows.push(row("B:", mem.b)); }
        const eq = `<div class="lv-eq">Force from the ground ÷ body weight:<div class="lv-eq-main"><var>F</var> / <var>mg</var> = 1 + <var>v</var>² / (2<var>g d</var>)</div>
          <var>v</var> = landing speed, <var>d</var> = stopping distance (how far the body sinks while the legs give)</div>`;
        return items.length ? viz.bars(items) + eq + rows.join("") : `<div class="lv-label">Hit on landing</div><div class="lv-note">Drop to see it.</div>` + eq;
      },
      takeaway: (api, mem) => `Both cats hit the ground at the same speed, but folding knees stopped the body over ${f(100 * mem.c.d)} cm instead of
        ${f(100 * mem.b.d)} cm, so the hit was <b>${f(mem.b.impact / mem.c.impact)}× gentler</b> (${f(mem.c.impact)}× vs ${f(mem.b.impact)}× body weight).`,
    },
    {
      id: 8, title: "The flexible spine (model D)", tagline: "Front half first: ready in time.",
      plots: { pair: "fb" }, // the graphs start on front vs back: model D turns its front half first
      controls: [], // body controls this lesson needs
      goal: "Land perfectly from just 0.5 m.", math: "moves",
      setup(api) { api.start({ model: "D", mode: "watch", inputs: { gravity: "earth", roll: 180, pitch: 0, delay: 0, strategy: "reflex", height: 0.5, speed: 0.3, "air-on": true } }); },
      steps: [
        { short: "Tap Drop with the Reflex strategy.", text: "Drop with the <b>Reflex</b> strategy.", begin: beginLandings,
          check(api, mem) { const l = newLandings(api, mem).find((x) => x.model === "D" && !x.optimized && Math.abs(x.height - 0.5) < 0.01); if (l) mem.r = l; return !!l; } },
        { short: "Set Cat's strategy to Optimized, drop again.", text: "Set <b>Cat's strategy</b> to <b>Optimized</b> in the panel and drop again.", begin: beginLandings,
          check(api, mem) { const l = newLandings(api, mem).find((x) => x.model === "D" && x.optimized && Math.abs(x.height - 0.5) < 0.01); if (l) mem.o = l; return !!l; } },
      ],
      viz(api, mem) {
        const ok = (x) => [x.worst < 20, x.bend < 25, x.legs > 0.7], rows = [];
        if (mem.r) rows.push({ label: "Reflex", ok: ok(mem.r) });
        if (mem.o) rows.push({ label: "Optimized", ok: ok(mem.o) });
        const eq = consEq(live(api), catFront);
        return (rows.length ? viz.badges(rows) : `<div class="lv-label">Ready to land?</div><div class="lv-note">Feet down, spine straight, legs out. Drop to see.</div>`) + eq;
      },
      takeaway: (api, mem) => {
        const r = mem.r, o = mem.o, oOk = o.worst < 20 && o.bend < 25 && o.legs > 0.7;
        // describe what this run's reflex actually did
        const reflex = r.worst < 20 ? "The reflex got its feet down, but its spine was still bent at touchdown"
          : r.bend > 25 ? "The reflex ran out of time: still turning, spine bent, at touchdown" : "The reflex landed with its feet off";
        return `${reflex}. The optimized move turns the light front half first, so ${oOk ? "everything was ready in time" : "it got closer to ready"}.
          It's a fixed routine, though: from higher up, the adaptable reflex wins.`;
      },
    },
    // ---------------------------------------------------------------- bonus
    {
      id: 10, title: "Bonus: the tail (model B)", tagline: "Sweep the tail round: the body turns back, a little.",
      controls: ["tail"], // body controls this lesson needs
      goal: "Turn the cat over using only its tail, floating with no clock.", math: "momentum",
      setup(api, mem) {
        api.start({ model: "B", mode: "float", inputs: { start: "upside", speed: 0.5, "coach-on": false } });
        api.fx.ghost(true);
        if (api.plotFocus) api.plotFocus({ pair: "bt" });
        mem.r0 = rolled(api); mem.t0 = api.game.shape.tail || 0;
      },
      steps: [
        { text: "Sweep the tail once round: hold <kbd>I</kbd> (or <kbd>U</kbd> the other way), or drag the small Tail dial round.",
          short: "Sweep the tail once round.",
          status: (api, mem) => `${f((100 * Math.abs((api.game.shape.tail || 0) - mem.t0)) / (2 * Math.PI))}% of a lap`,
          check(api, mem) {
            if (Math.abs((api.game.shape.tail || 0) - mem.t0) < 2 * Math.PI * 0.97) return false;
            mem.lap = rolled(api) - mem.r0; mem.t1 = api.game.shape.tail; return true;
          } },
        { text: "Keep going: four more laps, the same way.", short: "Four more laps.",
          status: (api, mem) => `${f(Math.abs((api.game.shape.tail || 0) - mem.t1) / (2 * Math.PI), 1)} of 4 laps`,
          check(api, mem) {
            if (Math.abs((api.game.shape.tail || 0) - mem.t1) < 4 * 2 * Math.PI * 0.97) return false;
            mem.total = rolled(api) - mem.r0; return true;
          } },
      ],
      viz: (api, mem) => {
        // ω = L / I for the tail and for the rest of the cat, about the long axis through the centre of mass
        const st = live(api); let Lt = 0, Lb = 0, It = 0, Ib = 0;
        for (const b of st.bodies) if (b.part === "tail") { Lt += b.L[0]; It += IxOf(b); } else { Lb += b.L[0]; Ib += IxOf(b); }
        const wt = It ? Lt / It / deg : 0, wb = Ib ? Lb / Ib / deg : 0, w = (x) => (Math.abs(x) < 0.5 ? "0" : f(x));
        return           `<div class="lv-note">Tail: ${f(Math.abs((api.game.shape.tail || 0) - (mem.t0 || 0)) / (2 * Math.PI), 1)} laps swept</div>` +
          eqBox(`${VI}<sub>t</sub><var>ω</var><sub>t</sub> = −${VI}<sub>b</sub><var>ω</var><sub>b</sub>`,
            `${f(It * 1e3, 2)} × ${w(wt)}°/s = −${f(Ib * 1e3, 1)} × ${w(wb)}°/s <small>(${VI} in 10⁻³ kg·m²; t = tail, b = the rest of the cat)</small>`);
      },
      takeaway: (api, mem) => `Each lap of the tail turned the body about <b>${f(mem.lap)}°</b> the other way (five laps: ${f(mem.total)}°), against
        about 120° for one sweep of the bent spine in lesson 6. It is the same law: the tail's angular momentum round the body's axis is matched by the
        body's, the other way. But the tail is light (60 g, 1.5% of the cat) and stays close to the axis, so its moment of inertia is small and
        the body barely turns. Real cats right themselves mainly with the spine and legs; tailless Manx cats land on their feet too.`,
    },
  ].sort((a, b) => a.id - b.id); // listed and played in id order

  // ---------------------------------------------------------------- the lesson card (on the game screen)
  // mount(api, container, id, on, vizEl): runs lesson `id`, draws its card into `container` (over the scene)
  // and its live visual into `vizEl`. on: { next(id), home(), exit() } for the buttons.
  // Returns { lesson, tick() (call every frame), destroy() }.
  function mount(api, container, id, on = {}, vizEl = null) {
    const L = LESSONS.find((x) => x.id === id);
    if (!L || !container) return null;
    const mem = {};
    let step = 0, finished = false, lastHtml = "", lastViz = "", alive = true;
    container.hidden = false;
    container.classList.add("lesson-card");
    container.classList.toggle("folded", matchMedia("(max-width: 760px)").matches); // phones: one line, tap to open
    api.fx.clear();
    L.setup && L.setup(api, mem);
    if (L.plots && api.plotFocus) api.plotFocus(L.plots); // the graphs start on the pair this lesson is about
    if (api.allowControls) api.allowControls(L.controls ?? null); // only the body controls this lesson needs
    L.steps[0].begin && L.steps[0].begin(api, mem);
    if (vizEl) vizEl.hidden = !L.viz;
    const next = LESSONS.find((x) => x.id === L.id + 1);
    const plain = (html) => { const d = document.createElement("div"); d.innerHTML = html; return d.textContent.replace(/\s+/g, " ").trim(); };
    function render() {
      const cur = L.steps[Math.min(step, L.steps.length - 1)];
      const items = L.steps.map((s, i) => {
        const cls = i < step || finished ? "done" : i === step ? "now" : "";
        const st = i === step && !finished && s.status ? `<span class="st">${s.status(api, mem)}</span>` : "";
        return `<li class="${cls}">${s.text}${st}</li>`;
      }).join("");
      const fold = finished ? "Done ✓ Tap to see why it worked" : `${cur.short || plain(cur.text)}${cur.status ? ` · <i>${cur.status(api, mem)}</i>` : ""}`;
      const html =
        `<div class="lc-head" data-act="fold"><span class="lk">Lesson ${L.id} of ${LESSONS.length}</span><b class="lc-title">${L.title}</b>` +
        `<span class="lc-fold">${fold}</span><span class="lc-caret" aria-hidden="true"></span></div>` +
        `<div class="lc-body"><p class="lc-goal">${L.goal}</p>` +
        (finished ? `<div class="done-box"><p class="ok">✓ Done</p><p>${mem.takeaway}</p>
            <a class="lc-math" href="physics.html#${L.math}" target="_blank" rel="noopener">See the math →</a></div>` : `<ol>${items}</ol>`) +
        // the lesson's own helper buttons (e.g. "Do one loop"), greyed out while one is running
        (!finished && L.actions ? `<div class="lc-actions">${L.actions.map((a, i) =>
          `<button data-act="do-${i}"${api.autoBusy && api.autoBusy() ? " disabled" : ""}>${a.label}</button>`).join("")}</div>` : "") +
        `<div class="nav">${finished && next ? `<button class="primary" data-act="next">Next: ${next.title} →</button>` : ""}` +
        `${finished && !next ? `<button class="primary" data-act="home">Course complete ✓</button>` : ""}` +
        `<button data-act="home">All lessons</button><button data-act="exit">Exit</button></div></div>`;
      if (html !== lastHtml) {
        container.innerHTML = html; lastHtml = html;
        // the live equations sit in the card, right under the lesson's goal
        const goal = container.querySelector(".lc-goal");
        if (vizEl && goal) goal.after(vizEl);
      }
      if (vizEl && L.viz) { const v = L.viz(api, mem); if (v !== lastViz) { vizEl.innerHTML = v; lastViz = v; } }
    }
    const onClick = (e) => {
      const b = e.target.closest("[data-act]");
      if (!b) return;
      const act = b.dataset.act;
      if (act === "fold") container.classList.toggle("folded");
      else if (act === "next" && on.next) on.next(next.id);
      else if (act === "home" && on.home) on.home();
      else if (act === "exit" && on.exit) on.exit();
      else if (act.startsWith("do-") && L.actions && !(api.autoBusy && api.autoBusy())) { L.actions[+act.slice(3)].run(api, mem); render(); }
    };
    container.addEventListener("click", onClick);
    render();
    let tickN = 0;
    return {
      lesson: L,
      tick() {
        if (!alive) return;
        if (L.frame) L.frame(api, mem); // scene effects follow the body every frame
        if (++tickN % 4) return; // checks and text at ~15 Hz
        if (!finished && L.steps[step].check(api, mem)) {
          // a short buzz on phones that allow it (setting: fallingcat.vibrate)
          try {
            if (navigator.vibrate && JSON.parse(localStorage.getItem("fallingcat.vibrate") ?? "true") &&
                (!navigator.userActivation || navigator.userActivation.hasBeenActive)) // only after the user has tapped
              navigator.vibrate(step + 1 >= L.steps.length ? [40, 60, 40] : 30);
          } catch {}
          step++;
          if (step >= L.steps.length) {
            finished = true;
            mem.takeaway = L.takeaway(api, mem);
            const p = load(); p[L.id] = true; save(p);
            container.classList.remove("folded"); // open the card to show the takeaway
          } else L.steps[step].begin && L.steps[step].begin(api, mem);
        }
        render();
      },
      destroy() {
        alive = false;
        container.removeEventListener("click", onClick);
        if (vizEl) { vizEl.innerHTML = ""; vizEl.hidden = true; container.after(vizEl); }
        container.innerHTML = "";
        container.hidden = true;
        api.fx.clear();
        if (api.allowControls) api.allowControls(null); // every control back outside the lessons
      },
    };
  }

  return { LESSONS, mount, progress: load, reset: () => save({}) };
})();
