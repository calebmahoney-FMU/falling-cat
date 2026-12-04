// The mouse pointer is a cat's paw: a tuxedo paw (black leg, white foot, pink toe beans) that curls its toes
// while a mouse button is held. Mouse only: touch screens have no pointer, and text fields keep their text cursor.
(() => {
  const OUT = "#111", FUR = "#fff", BEAN = "#f4a3b4";
  // Union outline: stroke every fur shape first, then fill them all on top, so only the outer edge stays black.
  const fur = (shapes) => shapes.map((s) => s.replace("/>", ` fill="${OUT}" stroke="${OUT}" stroke-width="2.4"/>`)).join("") +
    shapes.map((s) => s.replace("/>", ` fill="${FUR}"/>`)).join("");
  // Drawn upright in a 32 px square, then shrunk to 90% and tilted 20° left about (16, 18), like a pointer arrow.
  // The image is 34 px with a 1 px margin, so the tilted leg isn't clipped.
  const svg = (body) => `<svg xmlns="http://www.w3.org/2000/svg" width="34" height="34" viewBox="-1 -1 34 34">` +
    `<g transform="translate(16 18) rotate(-20) scale(.9) translate(-16 -18)">${body}</g></svg>`;
  const leg = `<rect x="9.5" y="24" width="13" height="9" rx="3" fill="${OUT}"/>`;

  // Open: four toes spread above the palm, each with its bean, and the big three-lobed pad.
  const open = svg(leg + fur([
    `<ellipse cx="16" cy="20.5" rx="9" ry="7.2"/>`,
    `<circle cx="6.6" cy="12.6" r="3.5"/>`, `<circle cx="12.2" cy="7.6" r="3.7"/>`,
    `<circle cx="19.8" cy="7.6" r="3.7"/>`, `<circle cx="25.4" cy="12.6" r="3.5"/>`,
  ]) + `<g fill="${BEAN}">
    <ellipse cx="6.8" cy="12.9" rx="2" ry="2.3"/><ellipse cx="12.3" cy="7.9" rx="2.1" ry="2.5"/>
    <ellipse cx="19.7" cy="7.9" rx="2.1" ry="2.5"/><ellipse cx="25.2" cy="12.9" rx="2" ry="2.3"/>
    <path d="M16 15.6c2 0 3 1.7 4.2 2.9 1.3 1.3 2.7 2 2.7 3.8 0 1.9-1.6 2.8-3.2 2.8-1.4 0-2.3-.7-3.7-.7s-2.3.7-3.7.7c-1.6 0-3.2-.9-3.2-2.8 0-1.8 1.4-2.5 2.7-3.8 1.2-1.2 2.2-2.9 4.2-2.9z"/>
  </g>`);

  // Closed: toes curled down over the palm in a tight row (beans tucked away, just a hint of pink), paw a bit smaller.
  const closed = svg(leg + fur([
    `<ellipse cx="16" cy="21" rx="8.4" ry="6.6"/>`,
    `<circle cx="8.6" cy="15.2" r="3.3"/>`, `<circle cx="13.3" cy="12.9" r="3.4"/>`,
    `<circle cx="18.7" cy="12.9" r="3.4"/>`, `<circle cx="23.4" cy="15.2" r="3.3"/>`,
  ]) + `<g stroke="${OUT}" stroke-width="1.1" stroke-linecap="round" fill="none">
    <path d="M11 15.4v2.4"/><path d="M16 13.8v2.6"/><path d="M21 15.4v2.4"/>
  </g><g fill="${BEAN}">
    <ellipse cx="8.8" cy="18" rx="1.5" ry=".8"/><ellipse cx="13.4" cy="16.2" rx="1.6" ry=".8"/>
    <ellipse cx="18.6" cy="16.2" rx="1.6" ry=".8"/><ellipse cx="23.2" cy="18" rx="1.5" ry=".8"/>
  </g>`);

  const url = (s) => `url("data:image/svg+xml,${encodeURIComponent(s)}")`;
  // Hotspot: the top of the middle toes (where the paw "touches"); the closed paw's toes sit a little lower.
  // Upright these are (16, 4) and (16, 9); after the shrink and tilt (plus the 1 px margin) they land at (13, 7) and (14, 11).
  const style = document.createElement("style");
  style.textContent = `
    html, html * { cursor: ${url(open)} 13 7, auto !important; }
    html.paw-down, html.paw-down * { cursor: ${url(closed)} 14 11, auto !important; }
    input[type="text"], input[type="number"], input[type="search"], input:not([type]), textarea, [contenteditable="true"] { cursor: text !important; }`;
  document.head.appendChild(style);

  const root = document.documentElement;
  const up = () => root.classList.remove("paw-down");
  // Capture phase on window, so a control that stops propagation (or captures the pointer) can't leave the paw stuck shut.
  addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse") root.classList.add("paw-down"); }, true);
  addEventListener("pointerup", up, true);
  addEventListener("pointercancel", up, true);
  addEventListener("blur", up);
})();
