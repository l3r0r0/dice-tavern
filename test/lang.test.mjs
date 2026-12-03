import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) =>
  v && typeof v === "object" ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v]]);
const load = l => new Map(flat(JSON.parse(readFileSync(new URL(`../lang/${l}.json`, import.meta.url), "utf8"))));
const en = load("en"), ru = load("ru");

test("en and ru have the same keys, all non-empty and prefixed", () => {
  assert.deepEqual([...en.keys()].sort(), [...ru.keys()].sort());
  for (const [k, v] of [...en, ...ru]) {
    assert.ok(k.startsWith("DICE_TAVERN."), k);
    assert.ok(typeof v === "string" && v.trim(), k);
  }
});

test("en and ru use the same placeholders", () => {
  const ph = s => (s.match(/\{\w+\}/g) || []).sort().join();
  for (const [k, v] of en) assert.equal(ph(v), ph(ru.get(k)), k);
});

test("every key referenced in scripts/ui exists in both files", () => {
  const dir = new URL("../scripts/ui/", import.meta.url);
  const used = new Set();
  for (const f of readdirSync(dir).filter(f => f.endsWith(".mjs"))) {
    for (const m of readFileSync(new URL(f, dir), "utf8").matchAll(/["'`](DICE_TAVERN\.[A-Za-z0-9_.]+)["'`]/g)) used.add(m[1]);
  }
  assert.ok(used.size > 30, `only ${used.size} keys found`);
  for (const k of used) {
    assert.ok(en.has(k), `en missing ${k}`);
    assert.ok(ru.has(k), `ru missing ${k}`);
  }
});
