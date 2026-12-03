import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// window.mjs reads foundry.* at import time: a minimal stub is enough for the pure parts.
globalThis.foundry = { applications: { api: { ApplicationV2: class {} } }, utils: { debounce: f => f } };
const { DiceTavernWindow, STAGE, ASIDE, stageScale, fitSize, nextSize, withSize } = await import("../scripts/ui/window.mjs");
const CSS = readFileSync(new URL("../styles/dice-tavern.css", import.meta.url), "utf8");

test("window is resizable, limited to 95% of the screen", () => {
  assert.equal(DiceTavernWindow.DEFAULT_OPTIONS.window.resizable, true);
  assert.match(CSS, /#dice-tavern\s*\{[^}]*max-width:\s*95vw;[^}]*max-height:\s*95vh/);
});

test("stage constants match the stylesheet", () => {
  assert.match(CSS, new RegExp(`\\.dt-stage \\{[^}]*width: ${STAGE.width}px; height: ${STAGE.height}px`));
  assert.match(CSS, new RegExp(`\\.dt-aside \\{[^}]*width: ${ASIDE}px`));
  assert.match(CSS, /\.dt-main \{ width: 600px;/);
});

test("stageScale: 1 at the minimum, the tighter side wins, never below 1", () => {
  assert.equal(stageScale(600, 350), 1);
  assert.equal(stageScale(1200, 700), 2);
  assert.equal(stageScale(1200, 525), 1.5);
  assert.equal(stageScale(900, 2000), 1.5);
  assert.equal(stageScale(500, 300), 1);
});

test("fitSize raises explicit sizes to the minimum and leaves auto alone", () => {
  assert.deepEqual(fitSize({ width: 300, height: 900, left: 5 }, { width: 634, height: 500 }), { width: 634, height: 900, left: 5 });
  assert.deepEqual(fitSize({ width: "auto", height: "auto" }, { width: 634, height: 500 }), { width: "auto", height: "auto" });
  assert.deepEqual(fitSize({ width: 300, height: 200 }, null), { width: 300, height: 200 });
});

test("nextSize: saved size per mode, aside delta on toggle, otherwise auto", () => {
  const saved = { main: { width: 900, height: 600 }, aside: { width: 1300, height: 700 } };
  assert.deepEqual(nextSize({ saved, aside: false }), { width: 900, height: 600 });
  assert.deepEqual(nextSize({ saved, aside: true }), { width: 1300, height: 700 });
  assert.deepEqual(nextSize({ saved: {}, aside: false }), { width: "auto", height: "auto" });
  assert.deepEqual(nextSize({ saved: undefined, aside: true, current: { width: 800, height: 500 } }), { width: "auto", height: "auto" });
  assert.deepEqual(nextSize({ saved: { main: saved.main }, aside: true, current: { width: 800, height: 500 }, toggled: true }), { width: 800 + ASIDE, height: 500 });
  assert.deepEqual(nextSize({ saved: {}, aside: false, current: { width: 1100, height: 500 }, toggled: true }), { width: 1100 - ASIDE, height: 500 });
  assert.deepEqual(nextSize({ saved: {}, aside: true, current: { width: "auto", height: "auto" }, toggled: true }), { width: "auto", height: "auto" });
  // broken stored values are ignored
  assert.deepEqual(nextSize({ saved: { main: { width: "x", height: 600 } }, aside: false }), { width: "auto", height: "auto" });
});

test("withSize: rounds, keeps the other mode, skips unchanged and auto", () => {
  const saved = { aside: { width: 1300, height: 700 } };
  assert.deepEqual(withSize(saved, false, { width: 900.4, height: 600.6 }), { aside: saved.aside, main: { width: 900, height: 601 } });
  assert.equal(withSize({ main: { width: 900, height: 601 } }, false, { width: 900.2, height: 600.9 }), null);
  assert.equal(withSize(saved, true, { width: "auto", height: "auto" }), null);
  assert.deepEqual(withSize(undefined, true, { width: 1000, height: 500 }), { aside: { width: 1000, height: 500 } });
});
