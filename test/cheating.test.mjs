import { test } from "node:test";
import assert from "node:assert/strict";
import { applyAction, totalDice, ROLL_MIN, ROLL_MAX } from "../scripts/engine.mjs";
import { viewFor } from "../scripts/projection.mjs";
import { GM, act, reject, started, withDice, facesRng, seqRng } from "./helpers.mjs";

const base = () => withDice(started(3), [[1, 2, 3], [4, 4, 4], [5, 6, 6]]);
const ids = s => s.seats.map(x => x.id);
const peek = (s, targetId, roll = 10, passives = {}) =>
  act(s, { type: "cheat", kind: "peek", targetId, roll, passives }, { userId: "u1", rng: seqRng([0.5]) });
const swap = (s, dieIndex, roll = 10, passives = {}, userId = "u1", rng = facesRng(6)) =>
  act(s, { type: "cheat", kind: "swap", dieIndex, roll, passives }, { userId, rng });
const resolve = (s, cardId, caught, penalty) => act(s, { type: "resolveCard", cardId, caught, penalty }, { userId: GM });

test("Подсмотреть: мухлёвщик узнаёт одну случайную кость цели, Мастер получает карточку", () => {
  const s0 = base();
  const [me, target, other] = ids(s0);
  const { state: s, events } = act(s0, { type: "cheat", kind: "peek", targetId: other, roll: 14, skill: "prc", passives: { [target]: 12, [other]: 9 } }, { userId: "u1", rng: seqRng([0.7]) });
  // rng 0.7 * 3 → индекс 2 → значение 6; игроку значение пока не отдано
  assert.deepEqual(s.peeks[me], [{ cardId: s.cards[0].id, targetId: other, round: 1, status: "pending" }]);
  assert.equal(s.cards.length, 1);
  assert.deepEqual(
    (({ kind, seatId, targetId, dieIndex, value, skill, roll, likely, resolution, shown }) => ({ kind, seatId, targetId, dieIndex, value, skill, roll, likely, resolution, shown }))(s.cards[0]),
    { kind: "peek", seatId: me, targetId: other, dieIndex: 2, value: 6, skill: "prc", roll: 14, likely: false, resolution: null, shown: null }
  );
  assert.deepEqual(events, [{ type: "cheatLogged", cardId: s.cards[0].id, seatId: me, kind: "peek" }]);
  assert.equal(s.log.at(-1).public, false);
  // мухлёж разрешён не только в свой ход
  const r = act(s0, { type: "cheat", kind: "peek", targetId: me, roll: 5 }, { userId: "u2", rng: seqRng([0]) });
  assert.equal(r.state.cards[0].value, 1);
  assert.equal(r.state.peeks[target][0].value, undefined);
  reject(s0, { type: "cheat", kind: "peek", targetId: me, roll: 5 }, { userId: "u1" }, "bad-target");
  reject(s0, { type: "cheat", kind: "peek", targetId: "nobody", roll: 5 }, { userId: "u1" }, "bad-target");
  reject(s0, { type: "cheat", kind: "peek", targetId: other }, { userId: "u1" }, "no-roll");
});

test("Подменить: выбранная кость перебрасывается, карточка со старым и новым значениями", () => {
  const s0 = base();
  const { state: s } = swap(s0, 1, 11, {}, "u1", facesRng(5));
  assert.deepEqual(s.seats[0].dice, [1, 5, 3]);
  const c = s.cards[0];
  assert.deepEqual([c.kind, c.dieIndex, c.before, c.after, c.skill], ["swap", 1, 2, 5, "slt"]);
  reject(s0, { type: "cheat", kind: "swap", dieIndex: 3, roll: 1 }, { userId: "u1" }, "bad-die");
  reject(s0, { type: "cheat", kind: "juggle", roll: 1 }, { userId: "u1" }, "bad-cheat");
});

test("Мухлёж отключён: действия мухлёжа отклоняются", () => {
  const s = withDice(started(2, { cheating: false }), [[1, 2], [3, 4]]);
  reject(s, { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 }, { userId: "u1" }, "cheating-disabled");
  reject(s, { type: "cheat", kind: "peek", targetId: s.seats[1].id, roll: 10 }, { userId: "u1" }, "cheating-disabled");
});

test("Вне раунда: после вскрытия и после конца игры мухлёж недоступен", () => {
  let s = act(base(), { type: "bid", count: 1, face: 4 }, { userId: "u1" }).state;
  s = act(s, { type: "challenge" }, { userId: "u2" }).state;
  assert.equal(s.phase, "revealed");
  reject(s, { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 }, { userId: "u1" }, "not-bidding");
  let t = withDice(started(2), [[1], [2]]);
  t = act(t, { type: "bid", count: 1, face: 6 }, { userId: "u1" }).state;
  t = act(t, { type: "challenge" }, { userId: "u2" }).state;
  assert.equal(t.phase, "over");
  reject(t, { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 }, { userId: "u2" }, "not-bidding");
});

test("Подсказка: Ловкость рук 12 против пассивных 10 и 15 — «вероятно заметили»", () => {
  const s0 = base();
  const [me, b, c] = ids(s0);
  const s = swap(s0, 0, 12, { [me]: 20, [b]: 10, [c]: 15 }).state;
  assert.equal(s.cards[0].likely, true);
});

test("Подсказка не заметили: результат 18 против максимума 15 — «вероятно не заметили»", () => {
  const s0 = base();
  const [me, b, c] = ids(s0);
  // своя пассивная (20) в максимум не входит
  const s = swap(s0, 0, 18, { [me]: 20, [b]: 10, [c]: 15 }).state;
  assert.equal(s.cards[0].likely, false);
});

test("Подсказка: выбывшие места в максимум пассивных не входят", () => {
  const s0 = withDice(started(3), [[1, 2], [], [3]]);
  const [me, outSeat, c] = ids(s0);
  assert.equal(swap(s0, 0, 12, { [outSeat]: 25, [c]: 10 }).state.cards[0].likely, false);
});

test("Не заметили: карточка закрывается, в публичном журнале ничего нет", () => {
  let s = swap(base(), 0).state;
  const r = resolve(s, s.cards[0].id, false);
  s = r.state;
  assert.deepEqual(s.cards[0].resolution, { caught: false });
  assert.ok(s.log.every(e => !["cheat", "cheatUnnoticed"].includes(e.kind) || !e.public));
  assert.deepEqual(r.events, [{ type: "cheatResolved", cardId: s.cards[0].id, caught: false, penalty: null }]);
  reject(s, { type: "resolveCard", cardId: s.cards[0].id, caught: true, penalty: "warn" }, { userId: GM }, "already-resolved");
  reject(swap(base(), 0).state, { type: "resolveCard", cardId: "c999", caught: false }, { userId: GM }, "no-card");
});

test("Решение Мастера: только Мастер, наказание из списка", () => {
  const s = swap(base(), 0).state;
  reject(s, { type: "resolveCard", cardId: s.cards[0].id, caught: false }, { userId: "u1" }, "not-gm");
  reject(s, { type: "resolveCard", cardId: s.cards[0].id, caught: true, penalty: "burn" }, { userId: GM }, "bad-penalty");
});

test("Потеря кости: у пойманного на кость меньше, публичная запись в журнале", () => {
  let s = swap(base(), 0).state;
  const total = totalDice(s);
  s = resolve(s, s.cards[0].id, true, "loseDie").state;
  assert.equal(s.seats[0].n, 2);
  assert.equal(s.seats[0].dice.length, 2);
  assert.equal(totalDice(s), total - 1);
  const entry = s.log.at(-1);
  assert.deepEqual([entry.kind, entry.public, entry.params.seatId, entry.params.penalty], ["caught", true, s.seats[0].id, "loseDie"]);
});

test("Последняя кость: наказание «потеря кости» выбивает место, ход переходит дальше", () => {
  let s = withDice(started(3), [[2], [3, 3], [4, 4]]);
  s = swap(s, 0).state; // ход у u1
  const r = resolve(s, s.cards[0].id, true, "loseDie");
  s = r.state;
  assert.equal(s.seats[0].out, true);
  assert.equal(s.turn, s.seats[1].id);
  assert.ok(r.events.some(e => e.type === "out"));
  // если осталось одно место — победа
  let t = withDice(started(2), [[2], [3, 3]]);
  t = swap(t, 0).state;
  t = resolve(t, t.cards[0].id, true, "loseDie").state;
  assert.equal(t.phase, "over");
  assert.equal(t.winnerId, t.seats[1].id);
});

test("Ставка не принимается: последняя ставка мухлёвщика снимается, действует предыдущая, ход его", () => {
  let s = base();
  const [a, b] = ids(s);
  s = act(s, { type: "bid", count: 2, face: 3 }, { userId: "u1" }).state;
  s = act(s, { type: "bid", count: 3, face: 4 }, { userId: "u2" }).state;
  s = swap(s, 0, 10, {}, "u2").state;
  const r = resolve(s, s.cards[0].id, true, "rejectBid");
  s = r.state;
  assert.deepEqual(s.bid, { seatId: a, count: 2, face: 3 });
  assert.equal(s.bidHistory.length, 1);
  assert.equal(s.turn, b);
  assert.ok(r.events.some(e => e.type === "bidRejected"));
  assert.deepEqual(s.restricted, {});
  // снята единственная ставка — ставок нет, мухлёвщик ставит заново
  let t = act(base(), { type: "bid", count: 2, face: 3 }, { userId: "u1" }).state;
  t = swap(t, 0).state;
  t = resolve(t, t.cards[0].id, true, "rejectBid").state;
  assert.equal(t.bid, null);
  assert.equal(t.turn, a);
  act(t, { type: "bid", count: 1, face: 2 }, { userId: "u1" });
});

test("Ставка не принимается без своей ставки: на следующем ходу только «Не верю!»", () => {
  let s = base();
  const [, b] = ids(s);
  s = act(s, { type: "bid", count: 2, face: 3 }, { userId: "u1" }).state; // ход u2, последняя ставка не его
  s = swap(s, 0, 10, {}, "u3").state; // мухлюет u3
  s = resolve(s, s.cards[0].id, true, "rejectBid").state;
  assert.equal(s.restricted[s.seats[2].id], "challenge-only");
  assert.equal(s.turn, b); // ход не сдвинулся
  s = act(s, { type: "bid", count: 3, face: 3 }, { userId: "u2" }).state;
  reject(s, { type: "bid", count: 4, face: 3 }, { userId: "u3" }, "challenge-only");
  const r = act(s, { type: "challenge" }, { userId: "u3" });
  assert.deepEqual(r.state.restricted, {});
});

test("Ставка не принимается без своей ставки: если нечего оспаривать — ставка без ограничения", () => {
  // ограничение висит, но в новом раунде он начинает и ставок нет
  let s = base();
  s = act(s, { type: "bid", count: 2, face: 3 }, { userId: "u1" }).state;
  s = swap(s, 0, 10, {}, "u2").state;
  s = act(s, { type: "bid", count: 9, face: 6 }, { userId: "u2" }).state; // ставка u2 уже после мухлежа
  s = act(s, { type: "challenge" }, { userId: "u3" }).state; // u2 блефовал → теряет кость, начнёт раунд
  s = resolve(s, s.cards[0].id, true, "rejectBid").state; // фаза revealed: снимать нечего
  assert.equal(s.restricted[s.seats[1].id], "challenge-only");
  s = act(s, { type: "nextRound" }, { userId: GM }).state;
  assert.equal(s.turn, s.seats[1].id);
  s = act(s, { type: "bid", count: 1, face: 1 }, { userId: "u2" }).state;
  assert.deepEqual(s.restricted, {});
  // а если прямо сейчас его ход и ставок нет — ограничение не ставится вовсе
  let t = swap(base(), 0).state;
  t = resolve(t, t.cards[0].id, true, "rejectBid").state;
  assert.deepEqual(t.restricted, {});
});

test("Изгнание: место удалено из игры, кости не считаются при вскрытии, ход переходит дальше", () => {
  let s = withDice(started(3), [[4, 4], [4, 4, 4], [1, 2]]);
  const [a, b, c] = ids(s);
  s = act(s, { type: "bid", count: 4, face: 4 }, { userId: "u1" }).state; // ход u2
  s = swap(s, 0, 10, {}, "u2", facesRng(4)).state;
  const r = resolve(s, s.cards[0].id, true, "expel");
  s = r.state;
  const exp = s.seats[1];
  assert.deepEqual([exp.out, exp.expelled, exp.n, exp.dice], [true, true, 0, []]);
  assert.equal(s.turn, c);
  s = act(s, { type: "challenge" }, { userId: "u3" }).state;
  assert.equal(s.reveal.found, 2); // четвёрки изгнанного не считаются
  assert.equal(s.reveal.loserId, a);
  reject(s, { type: "nextRound" }, { userId: "u2" }, "not-gm");
  s = act(s, { type: "nextRound" }, { userId: GM }).state;
  assert.equal(s.seats[1].dice.length, 0);
  assert.notEqual(s.turn, b);
});

test("Изгнание ставившего: его ставки снимаются, в силе предыдущая ставка, ход идёт дальше", () => {
  let s = withDice(started(3), [[4, 4], [4, 4, 4], [1, 2]]);
  const [a, b, c] = ids(s);
  s = act(s, { type: "bid", count: 2, face: 4 }, { userId: "u1" }).state;
  s = act(s, { type: "bid", count: 3, face: 4 }, { userId: "u2" }).state; // ход u3
  s = swap(s, 0, 10, {}, "u2", facesRng(4)).state;
  s = resolve(s, s.cards[0].id, true, "expel").state;
  assert.deepEqual(s.bid, { seatId: a, count: 2, face: 4 });
  assert.deepEqual(s.bidHistory.map(x => x.seatId), [a]);
  assert.equal(s.turn, c);
  reject(s, { type: "bid", count: 2, face: 3 }, { userId: "u3" }, "bid-not-higher");
  s = act(s, { type: "challenge" }, { userId: "u3" }).state;
  assert.deepEqual([s.reveal.bidderId, s.reveal.need, s.reveal.loserId], [a, 2, c]); // 2 четвёрки у u1 — ставка верна
});

test("Изгнание единственного ставившего: ставок нет, ход открывает следующий, даже с ограничением", () => {
  let s = withDice(started(3), [[4, 4], [4, 4, 4], [1, 2]]);
  const [a, , c] = ids(s);
  s = swap(s, 0, 10, {}, "u3", facesRng(1)).state;
  s = resolve(s, s.cards[0].id, true, "rejectBid").state; // u3 только оспаривает
  assert.equal(s.restricted[c], "challenge-only");
  s = act(s, { type: "bid", count: 1, face: 2 }, { userId: "u1" }).state;
  s = swap(s, 0, 10, {}, "u1", facesRng(4)).state;
  s = act(s, { type: "bid", count: 2, face: 2 }, { userId: "u2" }).state; // ход u3
  s = resolve(s, s.cards[1].id, true, "expel").state; // u1 изгнан, ставка u2 остаётся
  assert.deepEqual(s.bid, { seatId: s.seats[1].id, count: 2, face: 2 });
  // теперь изгоняем u2 по свежей карточке — ставок не осталось
  s = swap(s, 1, 10, {}, "u2", facesRng(4)).state;
  s = resolve(s, s.cards.at(-1).id, true, "expel").state;
  assert.equal(s.phase, "over"); // остался один u3
  // вариант с четырьмя местами: ставок нет, ограниченный может ставить
  let t = withDice(started(4), [[4], [4, 4], [1, 2], [3, 3]]);
  const [ta, , tc] = ids(t);
  t = swap(t, 0, 10, {}, "u3", facesRng(1)).state;
  t = resolve(t, t.cards[0].id, true, "rejectBid").state;
  t = act(t, { type: "bid", count: 1, face: 2 }, { userId: "u1" }).state;
  t = act(t, { type: "bid", count: 1, face: 3 }, { userId: "u2" }).state; // ход u3
  t = swap(t, 0, 10, {}, "u2", facesRng(4)).state;
  t = swap(t, 0, 10, {}, "u1", facesRng(4)).state;
  t = resolve(t, t.cards[1].id, true, "expel").state;
  t = resolve(t, t.cards[2].id, true, "loseDie").state; // у u1 была одна кость — выбыл
  assert.equal(t.seats[0].out, true);
  assert.equal(t.bid, null);
  assert.deepEqual(t.bidHistory, []);
  assert.equal(t.turn, tc);
  t = act(t, { type: "bid", count: 1, face: 1 }, { userId: "u3" }).state;
  assert.deepEqual(t.bid, { seatId: tc, count: 1, face: 1 });
  assert.notEqual(ta, tc);
});

test("Потеря кости посреди торгов: ставка больше костей на столе откатывается к предыдущей", () => {
  let s = withDice(started(2), [[1, 2], [3, 4]]);
  const [a] = ids(s);
  s = act(s, { type: "bid", count: 3, face: 2 }, { userId: "u1" }).state;
  s = act(s, { type: "bid", count: 4, face: 2 }, { userId: "u2" }).state; // ход u1
  s = swap(s, 0, 10, {}, "u1", facesRng(2)).state;
  s = resolve(s, s.cards[0].id, true, "loseDie").state; // на столе 3 кости
  assert.equal(totalDice(s), 3);
  assert.deepEqual(s.bid, { seatId: a, count: 3, face: 2 });
  assert.equal(s.turn, a);
});

test("Изгнание: если остался один — победа", () => {
  let s = withDice(started(2), [[1, 2], [3, 4]]);
  s = swap(s, 0).state;
  s = resolve(s, s.cards[0].id, true, "expel").state;
  assert.equal(s.phase, "over");
  assert.equal(s.winnerId, s.seats[1].id);
});

test("Предупреждение: только публичная запись в журнале, без механики", () => {
  let s = swap(base(), 0).state;
  const before = structuredClone(s);
  s = resolve(s, s.cards[0].id, true, "warn").state;
  assert.deepEqual(s.seats, before.seats);
  assert.deepEqual([s.bid, s.turn, s.restricted], [before.bid, before.turn, before.restricted]);
  assert.deepEqual([s.log.at(-1).kind, s.log.at(-1).public, s.log.at(-1).params.penalty], ["caught", true, "warn"]);
});

test("Решение после раунда: карточка помечена «прошлый раунд», потеря кости бьёт по текущему числу", () => {
  let s = swap(base(), 0).state;
  const cardId = s.cards[0].id;
  s = act(s, { type: "bid", count: 1, face: 1 }, { userId: "u1" }).state;
  s = act(s, { type: "challenge" }, { userId: "u2" }).state; // единица есть → u2 теряет
  s = act(s, { type: "nextRound" }, { userId: GM }).state;
  assert.equal(s.cards[0].stale, true);
  const n = s.seats[0].n;
  s = resolve(s, cardId, true, "loseDie").state;
  assert.equal(s.cards[0].stale, true);
  assert.equal(s.seats[0].n, n - 1);
  assert.equal(s.seats[0].dice.length, n - 1);
});

test("Мухлёж остался незамеченным: остальные участники не получают информации", () => {
  let s = swap(base(), 0).state;
  s = act(s, { type: "cheat", kind: "peek", targetId: s.seats[2].id, roll: 3 }, { userId: "u1", rng: seqRng([0]) }).state;
  for (const c of s.cards) s = resolve(s, c.id, false).state;
  for (const uid of ["u2", "u3", "spectator"]) {
    const v = viewFor(s, uid);
    assert.deepEqual(v.cards, []);
    assert.deepEqual(v.peeked, []);
    assert.ok(!v.log.some(e => /cheat/i.test(e.kind)));
    assert.ok(!JSON.stringify(v).includes(s.cards[0].id));
  }
  assert.equal(viewFor(s, GM).cards.length, 2);
  assert.equal(viewFor(s, "u1").peeked.length, 1);
});

test("Проверка навыка: движок принимает готовый результат и не бросает d20 сам", () => {
  let calls = 0;
  const rng = () => { calls++; return 0.99; };
  const r = applyAction(base(), { type: "cheat", kind: "swap", dieIndex: 0, roll: 17, skill: "slt" }, { userId: "u1", rng });
  assert.equal(r.state.cards[0].roll, 17);
  assert.equal(calls, 1); // один вызов — переброс кости, не проверка
});

/* ---------- показ подсмотренного значения ---------- */

const reveal = (s, cardId, show, userId = GM) => applyAction(s, { type: "revealPeek", cardId, show }, { userId, rng: seqRng([0]) });

test("Подсмотреть: до решения Мастера peeks без значения, после «Показать» — значение только у мухлёвщика", () => {
  const s0 = base();
  const [me, , other] = ids(s0);
  let s = peek(s0, other).state; // rng 0.5 → индекс 1 у [5, 6, 6] → 6
  const cardId = s.cards[0].id;
  assert.equal(s.peeks[me][0].status, "pending");
  assert.ok(!("value" in s.peeks[me][0]));
  const r = reveal(s, cardId, true);
  assert.equal(r.error, undefined);
  s = r.state;
  assert.deepEqual(s.peeks[me], [{ cardId, targetId: other, round: 1, status: "shown", value: 6 }]);
  assert.equal(s.cards[0].shown, true);
  assert.deepEqual(r.events, [{ type: "peekShown", cardId, seatId: me, shown: true }]);
  assert.equal(s.cards[0].resolution, null, "показ не решает «заметили или нет»");
});

test("«Не показывать»: значение не уходит, статус «ничего не разглядел», повторно решить нельзя", () => {
  const s0 = base();
  const [me, , other] = ids(s0);
  let s = peek(s0, other).state;
  const cardId = s.cards[0].id;
  s = act(s, { type: "revealPeek", cardId, show: false }, { userId: GM }).state;
  assert.deepEqual(s.peeks[me], [{ cardId, targetId: other, round: 1, status: "hidden" }]);
  assert.equal(s.cards[0].shown, false);
  reject(s, { type: "revealPeek", cardId, show: true }, { userId: GM }, "already-shown");
  // и после показа — тоже один раз
  const t = act(peek(s0, other).state, { type: "revealPeek", cardId, show: true }, { userId: GM }).state;
  reject(t, { type: "revealPeek", cardId, show: false }, { userId: GM }, "already-shown");
});

test("revealPeek: только Мастер, только карточка подсматривания, не после смены раунда", () => {
  const s0 = base();
  const [, , other] = ids(s0);
  let s = peek(s0, other).state;
  const cardId = s.cards[0].id;
  reject(s, { type: "revealPeek", cardId, show: true }, { userId: "u1" }, "not-gm");
  reject(s, { type: "revealPeek", cardId, show: true }, { userId: "u2" }, "not-gm");
  reject(s, { type: "revealPeek", cardId: "c999", show: true }, { userId: GM }, "no-card");
  const sw = swap(s, 0).state;
  reject(sw, { type: "revealPeek", cardId: sw.cards[1].id, show: true }, { userId: GM }, "not-peek");
  // раунд сменился: карточка устарела, показать нельзя, peeks очищены
  s = act(s, { type: "bid", count: 1, face: 1 }, { userId: "u1" }).state;
  s = act(s, { type: "challenge" }, { userId: "u2" }).state;
  s = act(s, { type: "nextRound" }, { userId: GM }).state;
  reject(s, { type: "revealPeek", cardId, show: true }, { userId: GM }, "stale-card");
  assert.deepEqual(s.peeks, {});
  // а решение «заметили/не заметили» по устаревшей карточке по-прежнему доступно
  act(s, { type: "resolveCard", cardId, caught: false }, { userId: GM });
});

test("Показ и поимка независимы: любой порядок, наказание применяется, значение показывается", () => {
  const s0 = base();
  const [me, , other] = ids(s0);
  // сначала поймали, потом показали
  let a = peek(s0, other).state;
  const id = a.cards[0].id;
  a = resolve(a, id, true, "loseDie").state;
  assert.equal(a.seats[0].n, 2);
  a = act(a, { type: "revealPeek", cardId: id, show: true }, { userId: GM }).state;
  assert.equal(a.peeks[me][0].status, "shown");
  // сначала не показали, потом «не заметили»
  let b = peek(s0, other).state;
  b = act(b, { type: "revealPeek", cardId: id, show: false }, { userId: GM }).state;
  b = resolve(b, id, false).state;
  assert.deepEqual([b.cards[0].shown, b.cards[0].resolution], [false, { caught: false }]);
  // наказание по подсматриванию: подсказка «вероятно заметили» считается по присланному roll
  const [, t2, t3] = ids(s0);
  const c = peek(s0, other, 9, { [t2]: 10, [t3]: 8 }).state;
  assert.equal(c.cards[0].likely, true);
  assert.equal(peek(s0, other, 10, { [t2]: 10, [t3]: 8 }).state.cards[0].likely, false);
});

test("bad-roll: не целое или вне [ROLL_MIN, ROLL_MAX] — отказ без изменений", () => {
  const s0 = base();
  const [, , other] = ids(s0);
  for (const roll of [ROLL_MIN - 1, ROLL_MAX + 1, 12.5, "15", NaN, Infinity, true]) {
    reject(s0, { type: "cheat", kind: "swap", dieIndex: 0, roll }, { userId: "u1" }, "bad-roll");
    reject(s0, { type: "cheat", kind: "peek", targetId: other, roll }, { userId: "u1" }, "bad-roll");
  }
  for (const roll of [ROLL_MIN, 0, ROLL_MAX]) swap(s0, 0, roll);
  // проверка цели раньше броска: неверная цель отклоняется той же ошибкой при любом roll
  reject(s0, { type: "cheat", kind: "swap", dieIndex: 9, roll: 999 }, { userId: "u1" }, "bad-die");
});
