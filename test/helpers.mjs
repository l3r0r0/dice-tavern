import assert from "node:assert/strict";
import { createTable, applyAction } from "../scripts/engine.mjs";

export const GM = "gm";

/** Детерминированный генератор: отдаёт значения по кругу. */
export function seqRng(values) {
  let i = 0;
  return () => values[i++ % values.length];
}

/** rng, который выдаёт именно эти грани d6 по порядку. */
export const facesRng = (...faces) => seqRng(faces.map(f => (f - 0.5) / 6));

/** Простой линейный конгруэнтный генератор для «случайных» партий. */
export function lcg(seed = 1) {
  let x = seed >>> 0;
  return () => ((x = (Math.imul(x, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/** Применить действие и потребовать успеха. */
export function act(state, action, ctx) {
  const r = applyAction(state, action, { rng: lcg(7), ...ctx });
  assert.equal(r.error, undefined, `unexpected error ${r.error} for ${JSON.stringify(action)}`);
  return r;
}

/** Применить действие и потребовать отказа с кодом; состояние не меняется. */
export function reject(state, action, ctx, code) {
  const r = applyAction(state, action, { rng: lcg(7), ...ctx });
  assert.equal(r.error, code);
  assert.equal(r.state, state);
  assert.deepEqual(r.events, []);
  return r;
}

/** Лобби: места u1..uN (актёры a1..aN), по желанию — старт. */
export function lobby(n, settings = {}) {
  let s = createTable({ gmUserId: GM, settings });
  for (let i = 1; i <= n; i++) s = act(s, { type: "sit", actorId: `a${i}`, name: `Hero ${i}`, img: `h${i}.webp` }, { userId: `u${i}` }).state;
  return s;
}

export function started(n, settings = {}, rng = lcg(3)) {
  return act(lobby(n, settings), { type: "start" }, { userId: GM, rng }).state;
}

/** Подставить кости местам (тестовая подготовка состояния, не через движок). */
export function withDice(state, diceBySeat) {
  const s = structuredClone(state);
  diceBySeat.forEach((dice, i) => {
    s.seats[i].dice = [...dice];
    s.seats[i].n = dice.length;
    s.seats[i].out = dice.length === 0;
  });
  return s;
}

/** userId места по индексу. */
export const user = i => `u${i + 1}`;
