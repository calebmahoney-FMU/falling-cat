// Body-control panel generated from model.controls: sliders, the bend-direction
// dial, and keyboard bindings. Holds the *target* shape the player asks for;
// the game moves the actual shape toward it at each control's muscle speed.
var FC = (globalThis.FC = globalThis.FC || {});

FC.Controls = class {
  constructor(container) {
    this.container = container;
    this.held = new Set();
    this.enabled = true;
    window.addEventListener("keydown", (e) => {
      if (e.target.tagName === "INPUT" || e.target.tagName === "SELECT") return;
      const k = e.key.toLowerCase();
      // Pick a slider: ↑ / ↓ always, and W / S when they aren't a shown control's own keys.
      if (this.model && (k === "arrowup" || k === "arrowdown" || (this.isNav(k) && (k === "w" || k === "s")))) {
        if (k.startsWith("arrow")) e.preventDefault(); // don't scroll the page
        if (!e.repeat) this.step(k === "arrowup" || k === "w" ? -1 : 1);
      }
      if (k === "arrowleft" || k === "arrowright") e.preventDefault();
      this.held.add(k);
    });
    window.addEventListener("keyup", (e) => this.held.delete(e.key.toLowerCase()));
    window.addEventListener("blur", () => this.held.clear());
  }

  build(model) {
    this.model = model;
    this.targets = {};
    this.els = {};
    this.container.innerHTML = "";
    for (const c of model.controls) {
      this.targets[c.key] = c.def;
      const wrap = document.createElement("div");
      wrap.className = "ctrl";
      wrap.innerHTML = `<div class="ctrl-head"><span>${c.label}</span><b></b></div>`;
      if (c.type === "dial" && c.mini) {
        // compact one-line dial (the tail): a small circle showing where it points, laps swept, no end stops
        wrap.classList.add("ctrl-mini");
        wrap.innerHTML = `<div class="ctrl-head"><span>${c.label}</span><canvas class="dial mini" width="64" height="64"></canvas><b></b></div>`;
        const canvas = wrap.querySelector("canvas");
        this.bindDial(canvas, c);
        this.els[c.key] = { c, valEl: wrap.querySelector(".ctrl-head b"), canvas, mini: true };
      } else if (c.type === "dial") {
        wrap.innerHTML += `<div class="dial-wrap"><canvas class="dial" width="224" height="224"></canvas>
          <div class="dial-side">Laps swept<b class="laps">0.0</b><span class="ctrl-hint">${c.hint}</span></div></div>`;
        const canvas = wrap.querySelector("canvas");
        this.bindDial(canvas, c);
        this.els[c.key] = { c, valEl: wrap.querySelector(".ctrl-head b"), canvas, laps: wrap.querySelector(".laps") };
      } else {
        const toUi = (x) => (c.unit === "deg" ? (x * 180) / Math.PI : x * 100);
        const fromUi = (x) => (c.unit === "deg" ? (x * Math.PI) / 180 : x / 100);
        wrap.innerHTML += `<input type="range" min="${toUi(c.min)}" max="${toUi(c.max)}" step="1" value="${toUi(c.def)}">
          <div class="ctrl-hint">${c.hint}</div>`;
        const input = wrap.querySelector("input");
        input.addEventListener("input", () => { if (this.enabled) this.targets[c.key] = fromUi(+input.value); });
        this.els[c.key] = { c, valEl: wrap.querySelector(".ctrl-head b"), input, toUi };
      }
      wrap.dataset.key = c.key;
      wrap.dataset.tip = `Keys: ${c.hint}`; // hover bubble on computers (the hint line itself is hidden there)
      wrap.addEventListener("pointerdown", () => this.select(c.key)); // touching a slider also picks it for the keys
      this.container.appendChild(wrap);
    }
    this.dialStart = 0;
    this.tailStart = 0; // where the tail started, for its lap count
    this.selected = null;
    this.showAllowed();
  }

  // ---------- picking a slider with the keyboard ----------
  // ↑ / ↓ (or W / S) pick a slider, ← / → (or A / D) move it at the control's own speed.
  // W, A, S and D do this only when they aren't the keys of a control that is showing
  // (e.g. in a lesson that only uses the twist); otherwise they keep their own job (bend, sweep).
  shown() { return this.model ? this.model.controls.filter((c) => this.isAllowed(c.key)) : []; }
  isNav(k) { return !this.shown().some((c) => c.keys.includes(k)); }
  select(key) {
    this.selected = key;
    this.container.querySelectorAll(".ctrl").forEach((w) => w.classList.toggle("sel", w.dataset.key === key));
  }
  step(d) {
    const list = this.shown();
    if (!list.length) return;
    const i = list.findIndex((c) => c.key === this.selected);
    this.select(list[i < 0 ? (d > 0 ? 0 : list.length - 1) : (i + d + list.length) % list.length].key);
  }

  // A lesson can limit the body controls to the ones it needs: list of keys (a key also allows
  // keys that start with it, e.g. "bend" for both joints of a flexible spine), [] for none, or
  // null for all. Hidden controls ignore their keys too. Kept across model changes.
  setAllowed(list) { this.allowed = list ? list.slice() : null; this.showAllowed(); }
  isAllowed(key) { return !this.allowed || this.allowed.some((a) => key === a || key.startsWith(a)); }
  showAllowed() {
    this.container.querySelectorAll(".ctrl").forEach((w) => (w.hidden = !this.isAllowed(w.dataset.key)));
    // keep the keyboard's chosen slider on a shown one (the first, to start with)
    const list = this.shown();
    if (list.length && !list.some((c) => c.key === this.selected)) this.select(list[0].key);
  }

  bindDial(canvas, c) {
    let active = false;
    const angleAt = (e) => {
      const r = canvas.getBoundingClientRect();
      const dx = e.clientX - (r.left + r.width / 2), dy = e.clientY - (r.top + r.height / 2);
      return c.mini ? Math.atan2(-dx, -dy) : Math.atan2(-dx, dy); // 0 = belly (bottom; the mini dial: top), +90 = cat's left (screen left)
    };
    const set = (e) => {
      if (!this.enabled) return;
      const a = angleAt(e), cur = this.targets[c.key];
      let d = (a - cur) % (2 * Math.PI);
      if (d > Math.PI) d -= 2 * Math.PI;
      if (d < -Math.PI) d += 2 * Math.PI;
      this.targets[c.key] = cur + d; // unwrapped, so laps accumulate
    };
    canvas.addEventListener("pointerdown", (e) => { active = true; canvas.setPointerCapture(e.pointerId); set(e); });
    canvas.addEventListener("pointermove", (e) => active && set(e));
    canvas.addEventListener("pointerup", () => (active = false));
  }

  // Keyboard moves targets at the control's own rate (in simulated seconds).
  applyKeys(dtSim) {
    if (!this.enabled) return;
    for (const c of this.model.controls) {
      if (!this.isAllowed(c.key)) continue;
      const [dec, inc] = c.keys;
      const dir = (this.held.has(inc) ? 1 : 0) - (this.held.has(dec) ? 1 : 0);
      if (!dir) continue;
      let t = this.targets[c.key] + dir * c.rate * dtSim;
      if (c.type !== "dial") t = Math.min(c.max, Math.max(c.min, t));
      this.targets[c.key] = t;
    }
    // the chosen slider: ← / → always, A / D when they aren't a shown control's own keys
    const c = this.model.controls.find((x) => x.key === this.selected);
    if (c && this.isAllowed(c.key)) {
      const h = (k) => this.held.has(k);
      const dir = (h("arrowright") || (h("d") && this.isNav("d")) ? 1 : 0) - (h("arrowleft") || (h("a") && this.isNav("a")) ? 1 : 0);
      if (dir) {
        let t = this.targets[c.key] + dir * c.rate * dtSim;
        if (c.type !== "dial") t = Math.min(c.max, Math.max(c.min, t));
        this.targets[c.key] = t;
      }
    }
  }

  reset() {
    for (const c of this.model.controls) this.targets[c.key] = c.def;
  }

  // Reflect actual shape and targets in the panel.
  show(shape) {
    for (const key in this.els) {
      const { c, valEl, input, toUi, canvas, laps, mini } = this.els[key];
      if (mini) {
        const lapsN = (shape[key] - this.tailStart) / (2 * Math.PI);
        valEl.textContent = `${lapsN >= 0 ? "" : "−"}${Math.abs(lapsN).toFixed(1)} laps`;
        this.drawMini(canvas, shape[key]);
      } else if (c.type === "dial") {
        const deg = ((((shape[key] * 180) / Math.PI) % 360) + 360) % 360;
        valEl.textContent = `${deg.toFixed(0)}° ${this.dirName(deg)}`;
        laps.textContent = ((shape[key] - this.dialStart) / (2 * Math.PI)).toFixed(1);
        // Needle length shows how bent the spine is (both joints together for a flexible spine).
        const spine = this.model.spineAngle ? this.model.spineAngle(shape) : shape.bend;
        this.drawDial(canvas, shape[key], this.targets[key], spine / (100 * Math.PI / 180));
      } else {
        const ui = toUi(shape[key]);
        const pct = `${Math.round(ui)}%`;
        valEl.textContent =
          c.unit === "deg" ? `${ui.toFixed(0)}°`
          : c.unit === "ext" ? (ui < 15 ? "tucked" : ui > 85 ? "spread" : pct)
          : ui < 10 ? "straight" : ui > 90 ? "fully bent" : pct;
        if (document.activeElement !== input) input.value = toUi(this.targets[key]);
      }
    }
  }

  // The tail seen from behind: where it points around its cone (0 = up, + = toward the cat's left).
  drawMini(canvas, a) {
    const g = canvas.getContext("2d"), W = canvas.width, cx = W / 2, R = W * 0.4;
    g.clearRect(0, 0, W, W);
    g.strokeStyle = "#313a4b"; g.lineWidth = 4;
    g.beginPath(); g.arc(cx, cx, R, 0, 2 * Math.PI); g.stroke();
    const x = cx - R * Math.sin(a), y = cx - R * Math.cos(a);
    g.strokeStyle = "#f29a3a"; g.lineWidth = 5; g.lineCap = "round";
    g.beginPath(); g.moveTo(cx, cx); g.lineTo(x, y); g.stroke();
    g.fillStyle = "#f29a3a"; g.beginPath(); g.arc(x, y, 6, 0, 2 * Math.PI); g.fill();
  }

  dirName(deg) {
    const names = ["toward belly", "belly-left", "toward left", "back-left", "arched back", "back-right", "toward right", "belly-right"];
    return names[Math.round(deg / 45) % 8];
  }

  // Dial = view along the spine from behind: back at top, belly at bottom, cat's left on the left.
  drawDial(canvas, actual, target, bendFrac) {
    const g = canvas.getContext("2d");
    const W = canvas.width, cx = W / 2, cy = W / 2, R = W * 0.42;
    g.clearRect(0, 0, W, W);
    g.lineWidth = 3;
    g.strokeStyle = "#313a4b";
    g.beginPath(); g.arc(cx, cy, R, 0, 2 * Math.PI); g.stroke();
    // Cat cross-section in this model's coat (outlined, so a black coat still shows on the dark panel).
    const coat = this.model.coat || { fur: "#e0883a", belly: "#f6f0e6" };
    g.fillStyle = coat.fur;
    g.beginPath(); g.arc(cx, cy, R * 0.3, Math.PI, 2 * Math.PI); g.fill();
    g.fillStyle = coat.belly;
    g.beginPath(); g.arc(cx, cy, R * 0.3, 0, Math.PI); g.fill();
    g.strokeStyle = "#9aa4b5"; g.lineWidth = 2;
    g.beginPath(); g.arc(cx, cy, R * 0.3, 0, 2 * Math.PI); g.stroke();
    g.fillStyle = "#9aa4b5";
    g.font = "20px system-ui, sans-serif";
    g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText("back", cx, cy - R - 0);
    g.fillText("belly", cx, cy + R + 0);
    g.fillText("L", cx - R - 0, cy);
    g.fillText("R", cx + R + 0, cy);
    const pt = (a, r) => [cx - r * Math.sin(a), cy + r * Math.cos(a)];
    // Target marker.
    const [tx, ty] = pt(target, R);
    g.fillStyle = "rgba(242,154,58,0.45)";
    g.beginPath(); g.arc(tx, ty, 9, 0, 2 * Math.PI); g.fill();
    // Needle: direction of bend, length shows how much bend.
    const len = R * (0.35 + 0.65 * Math.min(1, Math.max(0, bendFrac)));
    const [nx, ny] = pt(actual, len);
    g.strokeStyle = "#f29a3a"; g.lineWidth = 6; g.lineCap = "round";
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(nx, ny); g.stroke();
    g.fillStyle = "#f29a3a";
    g.beginPath(); g.arc(nx, ny, 7, 0, 2 * Math.PI); g.fill();
  }
};
