// Hover bubbles (computers with a mouse): any element with data-tip="text", or data-tip-from="id id…"
// (the text of those elements, joined), shows a small floating bubble beside it while the mouse is over
// it. The side panel uses them for the longer descriptions (each model, each mode, the cat's strategy,
// key hints), so the panel itself stays short. Touch screens are unchanged: there the descriptions stay
// in the panel (css: they are only hidden for a fine, hovering pointer).
var FC = (globalThis.FC = globalThis.FC || {});

FC.tips = (function () {
  const bub = document.createElement("div");
  bub.id = "tip"; bub.hidden = true; bub.setAttribute("role", "tooltip");
  document.body.appendChild(bub);
  const textOf = (el) => el.dataset.tip ||
    (el.dataset.tipFrom || "").split(/\s+/).map((id) => (document.getElementById(id)?.textContent || "").trim()).filter(Boolean).join(" ");
  let cur = null;
  function place(el) {
    const r = el.getBoundingClientRect(), w = bub.offsetWidth, h = bub.offsetHeight;
    let x = r.left - w - 12; // to the left (the panel sits at the right edge)
    if (x < 8) x = Math.min(innerWidth - w - 8, r.right + 12);
    const y = Math.max(8, Math.min(innerHeight - h - 8, r.top + r.height / 2 - h / 2));
    bub.style.left = `${x}px`; bub.style.top = `${y}px`;
  }
  function show(el) {
    const t = textOf(el);
    if (!t) return hide();
    cur = el; bub.textContent = t; bub.hidden = false; place(el);
  }
  function hide() { cur = null; bub.hidden = true; }
  document.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse") return;
    const el = e.target.closest("[data-tip], [data-tip-from]");
    if (el === cur) return;
    if (el) show(el); else hide();
  });
  document.addEventListener("pointerout", (e) => { if (cur && !cur.contains(e.relatedTarget)) hide(); });
  window.addEventListener("scroll", hide, true);
  return { hide };
})();
