// Live plots on the game screen: the three ideas behind the falling cat, each against time, for any
// model (Model 0 and the cats), over the last WINDOW seconds of simulated time.
//
//   Moment of inertia I   each of two parts' moment of inertia about the body's long axis through the
//                         centre of mass (10⁻³ kg·m²): Σ x̂ᵀ I_C x̂ + m (r_y² + r_z²) over the part's bodies
//                         (each body's own inertia tensor plus the parallel-axis term). It changes when
//                         legs fold or spread: mass moves toward or away from the axis.
//   Angular velocity ω    how fast each of the same two parts turns about the same axis, in degrees per second:
//                         ω = L / I, the average rate at which the part's mass circles the axis (a part is
//                         several bodies that don't all rotate together, so this is its one meaningful rate,
//                         and L = Iω holds for each part).
//   Angular momentum L    the same two parts' angular momentum along the long axis, L⃗·x̂, and their
//                         total, which stays at zero: the parts always mirror each other (conservation).
//   The pair of parts is front half vs back half, body vs legs, or body vs tail: picked with the menu above the
//   plots (kept between visits), or on Auto, whichever is doing the work (in a mirror-symmetric bend and twist each
//   half's legs cancel its own spin, so front and back are both ~0). A lesson can fix it (focus.pair).
//
// Samples are pushed by the game each frame:
//   { t, speed (deg/s, the reference frame), fb / bl / fbY / blY: [part, part] (kg·m²/s), total / totalY,
//     I: { fb, bl } (kg·m², long axis), omega: { fb, bl, fbY, blY } (deg/s) }.
var FC = (globalThis.FC = globalThis.FC || {});

FC.Plots = class {
  constructor(container) {
    this.el = container;
    this.WINDOW = 4; // simulated seconds shown
    this.samples = [];
    // One line per chart: a title, a small unit and a legend; the full meaning is the tooltip.
    const block = (key, title, unit, full) => `<div class="pl-block" data-k="${key}" title="${full}"><div class="pl-head">
      <span class="pl-title">${title} <span class="pl-unit">${unit}</span></span><div class="pl-legend"></div></div><canvas></canvas></div>`;
    const tip = " · Tap or click to show it on the body (any combination); point at it for a quick look";
    container.innerHTML = `<div class="pl-top"><select class="pl-pair" aria-label="Which two parts of the body to compare"
        title="Which two parts of the body the plots compare. Auto: whichever pair is trading the most angular momentum">
        <option value="auto">Auto</option><option value="fb">Front · back</option><option value="bl">Body · legs</option>
        <option value="bt">Body · tail</option></select><button class="pl-all" type="button">Show all on body</button></div>` +
      block("I", `<i class="pl-sw" style="--c:#c3a6ff"></i>Moment of inertia <var class="vI">I</var>`, "10⁻³ kg·m²",
        "How hard each part is to spin about the body's long axis: mass far from the axis counts more" + tip) +
      block("speed", `<i class="pl-sw" style="--c:#79e3ff"></i>Angular velocity <var>ω</var>`, "°/s",
        "How fast each part turns about the axis: ω = L / I, the average rate its mass circles the axis (so L = Iω for each part)" + tip) +
      block("L", `Angular momentum <span class="vc">L</span>`, "",
        "Two parts of the body, along its length: they always cancel, so the total stays 0 (it is conserved)" + tip);
    this.cv = {}; this.legends = {};
    container.querySelectorAll(".pl-block").forEach((b) => {
      this.cv[b.dataset.k] = b.querySelector("canvas");
      this.legends[b.dataset.k] = { el: b.querySelector(".pl-legend"), key: null };
    });
    // Which plots' markers are drawn on the body: any combination switched on by tapping/clicking each
    // plot (tap again to switch it off), "Show all" for all three, plus the one under the mouse for a
    // quick look. None chosen: no markers, the body stays clean.
    this.KEYS = ["I", "speed", "L"];
    this.hover = null; this.pinned = new Set();
    container.querySelectorAll(".pl-block").forEach((b) => {
      const k = b.dataset.k;
      b.addEventListener("pointerenter", (e) => { if (e.pointerType === "mouse") { this.hover = k; this.mark(); } });
      b.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse") { this.hover = null; this.mark(); } });
      b.addEventListener("click", () => { if (this.pinned.has(k)) this.pinned.delete(k); else this.pinned.add(k); this.mark(); });
    });
    // which pair to compare: "auto" or a pair ("fb", "bl", "bt"), kept between visits
    this.pairSel = container.querySelector(".pl-pair");
    try { this.choice = localStorage.getItem("fallingcat.plotPair") || "auto"; } catch (e) { this.choice = "auto"; }
    this.pairSel.value = this.choice;
    this.pairSel.addEventListener("change", () => {
      // In a lesson the menu starts on the lesson's pair; another pick holds for that lesson only (not saved).
      if (this.focus && this.focus.pair) this.lessonPick = this.pairSel.value;
      else {
        this.choice = this.pairSel.value;
        try { localStorage.setItem("fallingcat.plotPair", this.choice); } catch (e) { /* private mode: not kept */ }
      }
      this.pairSel.blur();
    });
    this.allBtn = container.querySelector(".pl-all");
    this.allBtn.addEventListener("click", () => {
      this.pinned = this.pinned.size === this.KEYS.length ? new Set() : new Set(this.KEYS);
      this.mark();
    });
  }

  // The plots whose markers are shown on the body (a Set of "I", "speed", "L"; empty = none).
  get active() { const s = new Set(this.pinned); if (this.hover) s.add(this.hover); return s; }
  mark() {
    const on = this.active;
    this.el.querySelectorAll(".pl-block").forEach((b) => b.classList.toggle("on", on.has(b.dataset.k)));
    const all = this.pinned.size === this.KEYS.length;
    this.allBtn.textContent = all ? "Hide all on body" : "Show all on body";
    this.allBtn.classList.toggle("on", all);
  }

  // Colours shared with the markers drawn on the body (js/render.js setMarkers).
  get C() { return { speed: "#79e3ff", front: "#f29a3a", back: "#5fb3f0", legs: "#7ee787", tail: "#d58cff", total: "#ffffff" }; }

  // The pair menu: Auto names the pair it picked; Body · tail only on a cat with a tail; a lesson that fixes the
  // pair shows it and locks the menu. Updated only when something changes.
  syncPicker(hasTail, auto, lessonPair, pick) {
    const sel = this.pairSel, leg = this.legName || "legs", key = [hasTail, auto, lessonPair, leg, pick].join("|");
    if (key === this.pickKey) return;
    this.pickKey = key;
    const nm = { fb: "Front · back", bl: `Body · ${leg}`, bt: "Body · tail" };
    sel.options[0].textContent = `Auto (${nm[auto].toLowerCase()})`;
    sel.options[2].textContent = nm.bl;
    sel.options[3].hidden = sel.options[3].disabled = !hasTail;
    sel.value = pick === "bt" && !hasTail ? "auto" : pick;
    sel.title = lessonPair ? "Which two parts of the body the plots compare. The lesson starts on the pair it is about; pick another to compare"
      : "Which two parts of the body the plots compare. Auto: whichever pair is trading the most angular momentum";
  }

  // A chart's legend (rebuilt only when it changes): the two parts, and the total if asked for.
  legend(k, names, cols, total) {
    const L = this.legends[k], key = [...names, ...cols, total].join("|");
    if (key === L.key) return;
    L.key = key;
    const item = (c, n) => `<span><i style="--c:${c}"></i>${n}</span>`;
    L.el.innerHTML = names.map((n, i) => item(cols[i], n)).join("") + (total ? item(this.C.total, "total") : "");
  }

  reset() { this.samples = []; }

  push(s) {
    const last = this.samples[this.samples.length - 1];
    if (last && s.t <= last.t) return; // time didn't advance (paused)
    this.samples.push(s);
    const t0 = s.t - this.WINDOW;
    while (this.samples.length > 2 && this.samples[1].t < t0) this.samples.shift();
  }

  draw() {
    if (this.el.hidden || !this.samples.length) return;
    const S = this.samples, C = this.C;
    const t1 = S[S.length - 1].t, t0 = Math.max(S[0].t, t1 - this.WINDOW);
    // The pair of parts doing the work (front vs back, or body vs legs); the inertia and momentum plots use the same pair.
    // A lesson can fix it (focus.pair) and measure the momentum about another body axis (focus.Laxis: 1 = ŷ, side to side).
    const size = (k) => S.reduce((a, p) => a + Math.abs(p[k][0]) + Math.abs(p[k][1]), 0);
    const F = this.focus || {};
    // Auto: front vs back, unless body vs legs (or, on a cat with a tail, body vs tail) carries clearly more
    // angular momentum over the window. The menu can hold one pair instead; a lesson's own pair wins over both.
    const hasTail = S.some((p) => p.I.bt && p.I.bt[1] > 0);
    const bt = hasTail ? size("bt") : 0, auto0 = size("bl") > 1.5 * size("fb") ? "bl" : "fb";
    const auto = bt > 1.5 * size(auto0) ? "bt" : auto0;
    // a lesson's pair is the default (the menu can still pick another for that lesson); otherwise the saved menu choice
    const pick = F.pair ? this.lessonPick || F.pair : this.choice;
    const chosen = pick !== "auto" && (pick !== "bt" || hasTail) ? pick : null;
    const k = (this.pair = chosen || auto); // remembered for the markers on the body
    this.syncPicker(hasTail, auto, F.pair, pick);
    const yAx = F.Laxis === 1 && k === F.pair; // the lesson's other momentum axis goes with its own pair only
    const kL = (this.pairL = yAx ? k + "Y" : k), totalKey = yAx ? "totalY" : "total";
    const names = k === "fb" ? ["front", "back"] : k === "bt" ? ["body", "tail"] : ["body", this.legName || "legs"];
    const cols = k === "fb" ? [C.front, C.back] : k === "bt" ? [C.front, C.tail] : [C.front, C.legs];
    const unitL = this.legends.L.el.parentElement.querySelector(".pl-unit");
    const uText = yAx ? "about ŷ, the leg's hinge axis" : "";
    if (unitL.textContent !== uText) unitL.textContent = uText;
    // Moment of inertia: from 0 up, in 10⁻³ kg·m².
    this.legend("I", names, cols, false);
    const iTop = Math.max(1, ...S.map((p) => Math.max(p.I[k][0], p.I[k][1]) * 1e3)) * 1.15;
    this.plot("I", t0, t1, { lo: 0, hi: iTop, ticks: [[iTop / 1.15, (iTop / 1.15).toFixed(1)], [0, "0"]] }, [
      { color: cols[0], get: (p) => p.I[k][0] * 1e3, width: 2 },
      { color: cols[1], get: (p) => p.I[k][1] * 1e3, width: 2 },
    ]);
    // Angular velocity of the same two parts, ω = L / I about the same axis as the momentum plot (°/s, signed:
    // the two parts turn opposite ways). Symmetric about 0.
    this.legend("speed", names, cols, false);
    const wTop = Math.max(30, ...S.map((p) => Math.max(Math.abs(p.omega[kL][0]), Math.abs(p.omega[kL][1])))) * 1.12;
    this.plot("speed", t0, t1, { lo: -wTop, hi: wTop, ticks: [[wTop / 1.12, (wTop / 1.12).toFixed(0)], [0, "0"], [-wTop / 1.12, (-wTop / 1.12).toFixed(0)]] }, [
      { color: cols[0], get: (p) => p.omega[kL][0], width: 2 },
      { color: cols[1], get: (p) => p.omega[kL][1], width: 2 },
    ]);
    // Angular momentum: the two parts filled so their mirror image is easy to see, and the total. Symmetric about 0.
    this.legend("L", names, cols, true);
    const m = Math.max(1e-4, ...S.map((p) => Math.max(Math.abs(p[kL][0]), Math.abs(p[kL][1])))) * 1.15;
    this.plot("L", t0, t1, { lo: -m, hi: m, ticks: [[0, "0"]] }, [
      { color: cols[0], get: (p) => p[kL][0], fill: true },
      { color: cols[1], get: (p) => p[kL][1], fill: true },
      { color: C.total, get: (p) => p[totalKey], width: 2 },
    ]);
  }

  // One small chart. range: { lo, hi, ticks: [[value, label], …] }; series: { color, get, width, fill }.
  plot(k, t0, t1, range, series) {
    const canvas = this.cv[k];
    const dpr = Math.min(2, devicePixelRatio || 1), W = canvas.clientWidth, H = canvas.clientHeight;
    if (!W || !H) return;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, W, H);
    const S = this.samples.filter((p) => p.t >= t0);
    const L = 26, R = 4, T = 5, B = 4, pw = W - L - R, ph = H - T - B;
    const x = (t) => L + ((t - t0) / Math.max(1e-6, t1 - t0)) * pw;
    const y = (v) => T + ph * (1 - (Math.max(range.lo, Math.min(range.hi, v)) - range.lo) / (range.hi - range.lo));
    g.font = "9.5px system-ui, sans-serif"; g.textAlign = "right"; g.textBaseline = "middle";
    for (const [v, label] of range.ticks) {
      g.strokeStyle = v === 0 ? "rgba(255,255,255,0.28)" : "rgba(255,255,255,0.1)"; g.lineWidth = 1;
      g.beginPath(); g.moveTo(L, y(v)); g.lineTo(L + pw, y(v)); g.stroke();
      g.fillStyle = "rgba(255,255,255,0.55)"; g.fillText(label, L - 4, y(v));
    }
    if (S.length < 2) return;
    const y0 = y(Math.max(range.lo, Math.min(range.hi, 0)));
    for (const s of series) {
      if (s.fill) { // shaded area between the line and zero
        g.fillStyle = s.color + "55"; g.beginPath(); g.moveTo(x(S[0].t), y0);
        for (const p of S) g.lineTo(x(p.t), y(s.get(p)));
        g.lineTo(x(S[S.length - 1].t), y0); g.closePath(); g.fill();
      }
      g.strokeStyle = s.color; g.lineWidth = s.width || 1.5; g.beginPath();
      S.forEach((p, i) => (i ? g.lineTo(x(p.t), y(s.get(p))) : g.moveTo(x(p.t), y(s.get(p)))));
      g.stroke();
    }
  }
};
