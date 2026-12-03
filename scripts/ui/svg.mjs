// SVG for dice and cups. Pure functions returning markup strings.
// Gradients live in svgDefs(), which the window inserts once.

const PIPS = {
  1: [[50, 50]],
  2: [[28, 28], [72, 72]],
  3: [[28, 28], [50, 50], [72, 72]],
  4: [[28, 28], [72, 28], [28, 72], [72, 72]],
  5: [[28, 28], [72, 28], [50, 50], [28, 72], [72, 72]],
  6: [[28, 26], [72, 26], [28, 50], [72, 50], [28, 74], [72, 74]]
};

/** Below this size the ornaments turn into noise, so only the frame and pips stay. */
export const SMALL = 26;

const rot = (v, k) => ((v * 37 + k * 53) % 13) - 6;

export function svgDefs() {
  return `<svg class="dt-defs" width="0" height="0" aria-hidden="true" focusable="false"><defs>
<linearGradient id="dt-ivory" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#fffaf0"/><stop offset=".6" stop-color="#eadfc4"/><stop offset="1" stop-color="#cdbf9c"/></linearGradient>
<radialGradient id="dt-pip" cx=".35" cy=".3"><stop offset="0" stop-color="#555"/><stop offset="1" stop-color="#111"/></radialGradient>
<radialGradient id="dt-pip1" cx=".35" cy=".3"><stop offset="0" stop-color="#e5584a"/><stop offset="1" stop-color="#7d1a14"/></radialGradient>
<linearGradient id="dt-wood" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#4a2a14"/><stop offset=".3" stop-color="#9c6733"/><stop offset=".55" stop-color="#b57d41"/><stop offset=".8" stop-color="#7a4a26"/><stop offset="1" stop-color="#3b200f"/></linearGradient>
<linearGradient id="dt-woodtop" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#c58d4e"/><stop offset="1" stop-color="#7d4d28"/></linearGradient>
<clipPath id="dt-cupclip"><path d="M12 6 Q30 -1 48 6 L56 40 Q30 47 4 40 Z"/></clipPath>
</defs></svg>`;
}

/** Pips of face v. small = no decorative rings. */
export function pipsSvg(v, small = false) {
  const pts = PIPS[v] || [];
  if (v === 1) {
    return (small ? "" : `<circle cx="50" cy="50" r="19" fill="none" stroke="#b8893a" stroke-width="1.8" stroke-dasharray="3 2.4"/>`)
      + `<circle cx="50" cy="50" r="${small ? 14 : 12.5}" fill="url(#dt-pip1)" stroke="#5e130e" stroke-width="1"/>`;
  }
  return pts.map(([x, y]) => small
    ? `<circle cx="${x}" cy="${y}" r="10" fill="url(#dt-pip)"/>`
    : `<circle cx="${x}" cy="${y}" r="12" fill="none" stroke="#b8893a" stroke-width="1.6"/><circle cx="${x}" cy="${y}" r="8" fill="url(#dt-pip)"/>`).join("");
}

/**
 * One die.
 * @param {number} v face 1..6
 * @param {number} s size in px
 * @param {string} cls extra classes (already prefixed)
 * @param {string} extra extra attributes (trusted markup)
 * @param {number} delay animation delay, ms
 */
export function die(v, s, cls = "", extra = "", delay = 0) {
  const small = s < SMALL;
  const ornaments = small ? "" : `<rect x="13" y="13" width="74" height="74" rx="13" fill="none" stroke="#a88a52" stroke-width="1.3" stroke-dasharray="1.5 3.2" opacity=".85"/>
<g fill="none" stroke="#9a7a3e" stroke-width="2" stroke-linecap="round" opacity=".9"><path d="M14 27 Q14 14 27 14"/><path d="M73 14 Q86 14 86 27"/><path d="M14 73 Q14 86 27 86"/><path d="M86 73 Q86 86 73 86"/></g>
<g fill="#9a7a3e" opacity=".9"><circle cx="20" cy="20" r="2.2"/><circle cx="80" cy="20" r="2.2"/><circle cx="20" cy="80" r="2.2"/><circle cx="80" cy="80" r="2.2"/></g>`;
  return `<svg class="dt-die ${cls}" ${extra} data-v="${v}"${small ? ` data-small="1"` : ""} width="${s}" height="${s}" viewBox="0 0 100 100" style="transform:rotate(${rot(v, s)}deg);animation-delay:${delay}ms" aria-label="${v}" role="img"><rect x="5" y="5" width="90" height="90" rx="20" fill="url(#dt-ivory)" stroke="#8d7c58" stroke-width="2"/><rect x="9" y="9" width="82" height="82" rx="17" fill="none" stroke="#fff" stroke-opacity=".7" stroke-width="2.5"/><path d="M12 70 Q50 96 88 70 L88 80 Q88 92 76 92 L24 92 Q12 92 12 80Z" fill="#8d7c58" opacity=".25"/>
${ornaments}<ellipse cx="34" cy="19" rx="20" ry="6" fill="#fff" opacity=".5"/><g class="dt-pp">${pipsSvg(v, small)}</g></svg>`;
}

let zz = ""; for (let x = -3; x < 66; x += 6) zz += `M${x} 26 l3 -4 l3 4 l-3 4z `;
let tri = ""; for (let x = 2; x < 64; x += 5) tri += `M${x} 12 l2.5 4.5 l2.5 -4.5 `;
let dots = ""; for (let x = 6; x < 60; x += 5) dots += `<circle cx="${x}" cy="37" r=".9"/>`;

/** Carved wooden cup. */
export function cup(cls = "", extra = "") {
  return `<svg class="dt-cup ${cls}" ${extra} viewBox="0 0 60 46"><path d="M12 6 Q30 -1 48 6 L56 40 Q30 47 4 40 Z" fill="url(#dt-wood)" stroke="#1d0f06" stroke-width="1.5"/><g clip-path="url(#dt-cupclip)"><g fill="none" stroke="#2c1608" stroke-width=".6" opacity=".35"><path d="M20 5 Q16 22 13 44"/><path d="M27 3 Q25 24 24 46"/><path d="M36 3 Q38 24 39 46"/><path d="M44 5 Q47 22 50 44"/></g><rect x="0" y="20" width="60" height="12" fill="#3a1f0d" opacity=".75"/><path d="${zz}" fill="#d9a85b" stroke="#6b3d17" stroke-width=".4"/><path d="M0 20.5 H60 M0 31.5 H60" stroke="#e1b56a" stroke-width=".8"/><path d="${tri}" fill="none" stroke="#2c1608" stroke-width="1" opacity=".7"/><g fill="#2c1608" opacity=".75">${dots}</g><path d="M0 41 H60" stroke="#2c1608" stroke-width="2.4" opacity=".6"/></g><ellipse cx="30" cy="6" rx="18" ry="4" fill="url(#dt-woodtop)" stroke="#1d0f06"/><ellipse cx="30" cy="6" rx="12" ry="2.3" fill="none" stroke="#3a1f0d" stroke-width=".7"/><path d="M15 9 L10 38" stroke="#ffffff30" stroke-width="2.6"/></svg>`;
}
