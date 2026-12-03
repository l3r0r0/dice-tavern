import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAction, totalDice } from "../scripts/engine.mjs";
import { viewFor } from "../scripts/projection.mjs";
import { GM, act, started, withDice, lcg, user, lobby } from "./helpers.mjs";

// Уникальные последовательности: ни одна не совпадает и не входит в другую.
const DICE = [[6, 2, 5, 1, 3], [4, 4, 6, 1, 2], [3, 5, 5, 2, 6]];
const table = () => withDice(started(3), DICE);

/** Все числовые массивы в объекте (обход структуры после JSON-сериализации). */
function numericArrays(node, out = []) {
  if (Array.isArray(node)) {
    if (node.length && node.every(Number.isInteger)) out.push(node);
    node.forEach(x => numericArrays(x, out));
  } else if (node && typeof node === "object") Object.values(node).forEach(x => numericArrays(x, out));
  return out;
}

const containsRun = (arr, run) => arr.some((_, i) => run.every((v, k) => arr[i + k] === v));

/** Значения чужих костей не встречаются ни как массив, ни как отрезок массива, ни строкой. */
function assertNoForeignDice(view, state, myIndex) {
  const json = JSON.stringify(view);
  const parsed = JSON.parse(json);
  const arrays = numericArrays(parsed);
  state.seats.forEach((seat, i) => {
    if (i === myIndex || seat.dice.length < 2) return;
    const sorted = JSON.stringify([...seat.dice].sort());
    for (const arr of arrays) {
      assert.ok(!containsRun(arr, seat.dice), `foreign dice ${seat.dice} leaked in ${JSON.stringify(arr)}`);
      assert.ok(JSON.stringify([...arr].sort()) !== sorted, `foreign dice ${seat.dice} leaked reordered as ${JSON.stringify(arr)}`);
    }
    assert.ok(!json.includes(seat.dice.join(",")), `foreign dice ${seat.dice} leaked as text`);
    assert.equal(parsed.seats[i].dice, null);
  });
  for (const k of ["cards", "bidHistory", "peeks", "seq", "gmUserId"]) {
    if (k === "cards") assert.deepEqual(parsed.cards, []);
    else assert.ok(!(k in parsed), `field ${k} must not be projected`);
  }
}

test("Игрок во время раунда: число костей у всех, свои значения, чужих нет", () => {
  const s = table();
  for (let i = 0; i < 3; i++) {
    const v = viewFor(s, user(i));
    assert.equal(v.role, "player");
    assert.equal(v.me, s.seats[i].id);
    assert.deepEqual(v.seats.map(x => x.n), [5, 5, 5]);
    assert.deepEqual(v.seats[i].dice, DICE[i]);
    assertNoForeignDice(v, s, i);
  }
});

test("Игрок во время раунда: имена, портреты и actorId мест передаются", () => {
  const v = viewFor(table(), "u1");
  assert.deepEqual(v.seats.map(x => [x.name, x.img, x.actorId]), [["Hero 1", "h1.webp", "a1"], ["Hero 2", "h2.webp", "a2"], ["Hero 3", "h3.webp", "a3"]]);
});

test("Зритель не видит ни одной кости", () => {
  const s = table();
  const v = viewFor(s, "watcher");
  assert.equal(v.role, "spectator");
  assert.equal(v.me, null);
  assert.ok(v.seats.every(x => x.dice === null));
  assertNoForeignDice(v, s, -1);
  assert.ok(viewFor(s, null).seats.every(x => x.dice === null));
});

test("После вскрытия: всем рассылаются значения всех костей раунда", () => {
  let s = act(table(), { type: "bid", count: 2, face: 5 }, { userId: "u1" }).state;
  s = act(s, { type: "challenge" }, { userId: "u2" }).state;
  for (const uid of ["u1", "u2", "u3", "watcher", GM]) assert.deepEqual(viewFor(s, uid).seats.map(x => x.dice), DICE);
  // и после конца игры
  let t = withDice(started(2), [[1], [2, 2]]);
  t = act(t, { type: "bid", count: 1, face: 6 }, { userId: "u1" }).state;
  t = act(t, { type: "challenge" }, { userId: "u2" }).state;
  assert.equal(t.phase, "over");
  assert.deepEqual(viewFor(t, "u2").seats.map(x => x.dice), [[1], [2, 2]]);
  // в новом раунде кости снова закрыты
  s = act(s, { type: "nextRound" }, { userId: GM }).state;
  assertNoForeignDice(viewFor(s, "u1"), s, 0);
});

test("Окно Мастера: значения костей всех мест и карточки мухлёжа", () => {
  let s = table();
  s = act(s, { type: "cheat", kind: "swap", dieIndex: 0, roll: 9, passives: { [s.seats[1].id]: 13 } }, { userId: "u1" }).state;
  const v = viewFor(s, GM);
  assert.equal(v.role, "gm");
  assert.deepEqual(v.seats.map(x => x.dice), s.seats.map(x => x.dice));
  assert.equal(v.cards.length, 1);
  assert.deepEqual(v.cards[0].passives, { [s.seats[1].id]: 13 });
  assert.ok(v.log.some(e => !e.public));
});

test("Мастер за столом своим местом остаётся в роли gm", () => {
  const s = act(lobby(1), { type: "sit", actorId: "gmchar" }, { userId: GM }).state;
  assert.equal(viewFor(s, GM).role, "gm");
});

test("Карточки мухлёжа и непубличный журнал только у Мастера; peeked только у мухлёвщика", () => {
  let s = table();
  s = act(s, { type: "cheat", kind: "peek", targetId: s.seats[2].id, roll: 9 }, { userId: "u1" }).state;
  s = act(s, { type: "cheat", kind: "swap", dieIndex: 1, roll: 9 }, { userId: "u2" }).state;
  const p1 = viewFor(s, "u1");
  assert.equal(p1.peeked.length, 1);
  assert.deepEqual(p1.peeked[0], { targetId: s.seats[2].id, status: "pending" }, "до решения Мастера — без значения");
  for (const uid of ["u1", "u2", "u3", "watcher"]) {
    const v = viewFor(s, uid);
    assert.deepEqual(v.cards, []);
    assert.ok(v.log.every(e => e.public));
    if (uid !== "u1") assert.deepEqual(v.peeked, []);
  }
  // u2 видит свою подменённую кость, но не карточку с before/after
  const p2 = viewFor(s, "u2");
  assert.deepEqual(p2.seats[1].dice, s.seats[1].dice);
  assert.ok(!JSON.stringify(p2).includes("before"));
});

test("Подсмотренное значение: до показа нет ни у кого из игроков, после — только у мухлёвщика", () => {
  // уникальная кость цели, которой нет больше ни у кого на столе (и нет среди прочих чисел view)
  const s0 = withDice(started(3), [[1, 1, 1], [2, 2, 2], [3, 3, 47]]);
  let s = act(s0, { type: "cheat", kind: "peek", targetId: s0.seats[2].id, roll: 9 }, { userId: "u1", rng: () => 0.99 }).state;
  const card = s.cards[0];
  assert.equal(card.value, 47);
  const has47 = uid => /\b47\b/.test(JSON.stringify(viewFor(s, uid)));
  for (const uid of ["u1", "u2", "watcher"]) assert.ok(!has47(uid), `до показа значение у ${uid}`);
  // у цели (u3) своя кость есть в её dice, но не в peeked и не в карточках
  const v3 = viewFor(s, "u3");
  assert.deepEqual([v3.peeked, v3.cards], [[], []]);
  assert.ok(has47(GM), "Мастер видит кость на карточке");
  assert.equal(viewFor(s, GM).cards[0].value, 47);
  assert.deepEqual(viewFor(s, GM).peeked, []);

  s = act(s, { type: "revealPeek", cardId: card.id, show: true }, { userId: GM }).state;
  assert.deepEqual(viewFor(s, "u1").peeked, [{ targetId: s.seats[2].id, status: "shown", value: 47 }]);
  for (const uid of ["u2", "watcher"]) assert.ok(!has47(uid), `после показа значение у ${uid}`);
  assert.deepEqual(viewFor(s, "u3").peeked, []);

  // «Не показывать»: статус есть только у мухлёвщика, значения нет
  let h = act(s0, { type: "cheat", kind: "peek", targetId: s0.seats[2].id, roll: 9 }, { userId: "u1", rng: () => 0.99 }).state;
  h = act(h, { type: "revealPeek", cardId: h.cards[0].id, show: false }, { userId: GM }).state;
  assert.deepEqual(viewFor(h, "u1").peeked, [{ targetId: s0.seats[2].id, status: "hidden" }]);
  assert.ok(!/\b47\b/.test(JSON.stringify(viewFor(h, "u1"))));
});

test("Проекция — копия: изменение view не трогает state", () => {
  const s = table();
  const v = viewFor(s, GM);
  v.seats[0].dice[0] = 99;
  v.settings.cheating = "x";
  assert.equal(s.seats[0].dice[0], 6);
  assert.equal(s.settings.cheating, true);
});

test("Перебор случайных партий с мухлежом: чужие кости ни разу не утекли игроку до вскрытия", () => {
  let checks = 0;
  for (let seed = 1; seed <= 40; seed++) {
    const rng = lcg(seed);
    let s = started(4, { diceCount: 4 }, rng);
    for (let step = 0; step < 400 && s.phase !== "over"; step++) {
      if (s.phase === "revealed") {
        for (let i = 0; i < 4; i++) assert.ok(viewFor(s, user(i)).seats.every((x, k) => JSON.stringify(x.dice) === JSON.stringify(s.seats[k].dice)));
        s = act(s, { type: "nextRound" }, { userId: GM, rng }).state;
        continue;
      }
      for (let i = 0; i < 4; i++) {
        assertNoForeignDiceLoose(viewFor(s, user(i)), s, i);
        checks++;
      }
      const ti = s.seats.findIndex(x => x.id === s.turn);
      const roll = rng();
      let r;
      if (roll < 0.15) {
        const ci = s.seats.findIndex((x, k) => !x.out && k !== ti);
        r = applyAction(s, { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 }, { userId: user(ci), rng });
      } else if (roll < 0.25) {
        const target = s.seats.find((x, k) => !x.out && k !== ti);
        r = applyAction(s, { type: "cheat", kind: "peek", targetId: target.id, roll: 10 }, { userId: user(ti), rng });
      } else if (roll < 0.3 && s.cards.some(c => !c.resolution)) {
        const c = s.cards.find(c => !c.resolution);
        r = applyAction(s, { type: "resolveCard", cardId: c.id, caught: rng() < 0.5, penalty: ["loseDie", "rejectBid", "warn"][Math.floor(rng() * 3)] }, { userId: GM, rng });
      } else if (s.bid && (rng() < 0.35 || s.bid.count >= totalDice(s) || s.restricted[s.turn])) {
        r = applyAction(s, { type: "challenge" }, { userId: user(ti), rng });
      } else {
        const prev = s.bid ?? { count: 0, face: 6 };
        r = applyAction(s, { type: "bid", count: prev.count + 1, face: 1 + Math.floor(rng() * 6) }, { userId: user(ti), rng });
      }
      assert.equal(r.error, undefined, `seed ${seed} step ${step}: ${r.error}`);
      s = r.state;
    }
  }
  assert.ok(checks > 1000);
});

/**
 * Для случайных костей короткие совпадения возможны случайно (свой массив [3,3] может
 * совпасть с чужим), поэтому проверяем структуру: поля dice чужих мест равны null, а в
 * остальных местах проекции нет массива, равного чужому набору целиком.
 */
function assertNoForeignDiceLoose(view, state, myIndex) {
  const parsed = JSON.parse(JSON.stringify(view));
  const own = JSON.stringify(state.seats[myIndex].dice);
  const others = state.seats.filter((x, i) => i !== myIndex && x.dice.length > 1).map(x => JSON.stringify(x.dice));
  parsed.seats.forEach((x, i) => { if (i !== myIndex) assert.equal(x.dice, null); });
  for (const arr of numericArrays(parsed)) {
    const a = JSON.stringify(arr);
    if (a === own) continue;
    assert.ok(!others.includes(a), `foreign dice ${a} leaked`);
  }
  assert.deepEqual(parsed.cards, []);
  assert.ok(parsed.log.every(e => e.public));
}
