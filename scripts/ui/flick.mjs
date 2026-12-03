import { pipsSvg } from "./svg.mjs";

const flicking = new WeakSet();

/** Flickers the faces of tumbling dice inside root, then settles on the rolled value. */
export function flick(root) {
  if (!root || root.closest?.(".dt-reduced")) return;
  root.querySelectorAll(".dt-die.dt-tumble").forEach(el => {
    if (flicking.has(el)) return;
    flicking.add(el);
    const g = el.querySelector(".dt-pp");
    const fin = Number(el.dataset.v);
    const small = el.dataset.small === "1";
    const delay = parseFloat(el.style.animationDelay) || 0;
    let t = 0;
    setTimeout(function step() {
      if (!el.isConnected) return;
      if (++t > 9) { g.innerHTML = pipsSvg(fin, small); return; }
      g.innerHTML = pipsSvg(1 + Math.floor(Math.random() * 6), small);
      setTimeout(step, 60 + t * 9);
    }, delay);
  });
}
