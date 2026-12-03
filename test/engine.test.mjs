import { test } from "node:test";
import assert from "node:assert/strict";
import { createTable, applyAction, totalDice } from "../scripts/engine.mjs";
import { GM, act, reject, lobby, started, withDice, user, facesRng, lcg } from "./helpers.mjs";

/* ---------- table-lobby (часть движка) ---------- */

test("lobby: Игрок садится своим персонажем — место с actorId, именем и портретом", () => {
  const s = lobby(1);
  assert.equal(s.phase, "lobby");
  assert.deepEqual(
    { actorId: s.seats[0].actorId, userId: s.seats[0].userId, name: s.seats[0].name, img: s.seats[0].img },
    { actorId: "a1", userId: "u1", name: "Hero 1", img: "h1.webp" }
  );
});

test("lobby: Мастер добавляет NPC — место без userId", () => {
  const s = act(lobby(1), { type: "addSeat", actorId: "npc", name: "Innkeeper", img: null }, { userId: GM }).state;
  assert.equal(s.seats[1].userId, null);
  reject(lobby(1), { type: "addSeat", actorId: "npc" }, { userId: "u1" }, "not-gm");
});

test("lobby: Один персонаж на одно место — дубликат actorId отклоняется", () => {
  const s = lobby(2);
  reject(s, { type: "addSeat", actorId: "a1", name: "x" }, { userId: GM }, "duplicate-actor");
  reject(s, { type: "sit", actorId: "a2" }, { userId: "u9" }, "duplicate-actor");
  reject(s, { type: "sit", actorId: "a9" }, { userId: "u1" }, "already-seated");
});

test("lobby: Порядок хода — moveSeat меняет порядок, и игра идёт в этом порядке", () => {
  let s = lobby(3);
  const [a, b, c] = s.seats.map(x => x.id);
  s = act(s, { type: "moveSeat", seatId: c, dir: -1 }, { userId: GM }).state;
  assert.deepEqual(s.seats.map(x => x.id), [a, c, b]);
  reject(s, { type: "moveSeat", seatId: a, dir: -1 }, { userId: GM }, "bad-move");
  s = act(s, { type: "start" }, { userId: GM }).state;
  assert.equal(s.turn, a);
  s = act(s, { type: "bid", count: 1, face: 2 }, { userId: "u1" }).state;
  assert.equal(s.turn, c);
});

test("lobby: Удаление места до начала игры", () => {
  const s = lobby(2);
  const r = act(s, { type: "removeSeat", seatId: s.seats[0].id }, { userId: GM });
  assert.equal(r.state.seats.length, 1);
  const st = started(2);
  reject(st, { type: "removeSeat", seatId: st.seats[0].id }, { userId: GM }, "not-lobby");
});

test("lobby: Мастер назначает пользователя месту и снимает его (NPC)", () => {
  let s = lobby(2);
  s = act(s, { type: "addSeat", actorId: "npc", name: "Трактирщик" }, { userId: GM }).state;
  const [a, b, c] = s.seats.map(x => x.id);
  const r = act(s, { type: "assignSeat", seatId: c, userId: "u3", offline: true }, { userId: GM });
  s = r.state;
  assert.deepEqual([s.seats[2].userId, s.seats[2].offline], ["u3", true]);
  assert.deepEqual(r.events, [{ type: "assigned", seatId: c, userId: "u3" }]);
  s = act(s, { type: "assignSeat", seatId: a, userId: null }, { userId: GM }).state;
  assert.deepEqual([s.seats[0].userId, s.seats[0].offline], [null, false]);
  // теперь u1 свободен и может получить другое место; занятый пользователь — нет
  s = act(s, { type: "assignSeat", seatId: c, userId: "u1" }, { userId: GM }).state;
  assert.equal(s.seats[2].userId, "u1");
  reject(s, { type: "assignSeat", seatId: a, userId: "u2" }, { userId: GM }, "user-seated");
  act(s, { type: "assignSeat", seatId: b, userId: "u2" }, { userId: GM }); // своё же место — не ошибка
  act(s, { type: "assignSeat", seatId: a, userId: GM }, { userId: GM }); // любой пользователь, и Мастер тоже
  reject(s, { type: "assignSeat", seatId: a, userId: "u9" }, { userId: "u2" }, "not-gm");
  reject(s, { type: "assignSeat", seatId: "nope", userId: "u9" }, { userId: GM }, "no-seat");
  reject(s, { type: "assignSeat", seatId: a, userId: 5 }, { userId: GM }, "no-user");
  const st = act(s, { type: "start" }, { userId: GM }).state;
  reject(st, { type: "assignSeat", seatId: a, userId: "u9" }, { userId: GM }, "not-lobby");
});

test("lobby: Недостаточно игроков — старт с одним местом отклоняется", () => {
  reject(lobby(1), { type: "start" }, { userId: GM }, "min-seats");
  reject(lobby(2), { type: "start" }, { userId: "u1" }, "not-gm");
});

test("lobby: Старт — три места по 5 костей, кости брошены, ходит первое место", () => {
  const r = act(lobby(3), { type: "start" }, { userId: GM, rng: lcg(11) });
  const s = r.state;
  assert.equal(s.phase, "bidding");
  assert.equal(s.round, 1);
  assert.equal(s.turn, s.seats[0].id);
  for (const x of s.seats) {
    assert.equal(x.n, 5);
    assert.equal(x.dice.length, 5);
  }
  assert.ok(r.events.some(e => e.type === "rolled"));
  const custom = act(lobby(2, { diceCount: 3 }), { type: "start" }, { userId: GM }).state;
  assert.deepEqual(custom.seats.map(x => x.dice.length), [3, 3]);
});

/* ---------- liars-dice-rules ---------- */

test("Новый раунд: место с 4 костями получает ровно 4 значения от 1 до 6", () => {
  let s = withDice(started(2), [[1, 1, 1, 1, 1], [2, 2, 2, 2]]);
  s = act(s, { type: "bid", count: 1, face: 6 }, { userId: "u1" }).state; // шестёрок нет — блеф
  s = act(s, { type: "challenge" }, { userId: "u2" }).state;
  s = act(s, { type: "nextRound" }, { userId: GM, rng: lcg(9) }).state;
  assert.equal(s.seats[0].n, 4);
  assert.equal(s.seats[0].dice.length, 4);
  for (const v of s.seats[0].dice) assert.ok(Number.isInteger(v) && v >= 1 && v <= 6);
});

test("Новый раунд: значения берутся только из ctx.rng (детерминированно)", () => {
  const a = started(2, {}, lcg(42));
  const b = started(2, {}, lcg(42));
  assert.deepEqual(a.seats.map(x => x.dice), b.seats.map(x => x.dice));
  const s = act(lobby(2, { diceCount: 3 }), { type: "start" }, { userId: GM, rng: facesRng(6, 5, 4, 3, 2, 1) }).state;
  assert.deepEqual(s.seats.map(x => x.dice), [[6, 5, 4], [3, 2, 1]]);
});

test("Первая ставка: «3 × 4» принимается, ход переходит по часовой", () => {
  const s = started(3);
  const r = act(s, { type: "bid", count: 3, face: 4 }, { userId: "u1" });
  assert.deepEqual(r.state.bid, { seatId: s.seats[0].id, count: 3, face: 4 });
  assert.equal(r.state.turn, s.seats[1].id);
  assert.ok(r.events.some(e => e.type === "bid"));
});

test("Первым нельзя сказать «Не верю!»", () => {
  reject(started(2), { type: "challenge" }, { userId: "u1" }, "no-bid");
});

const afterBid = (count, face) => act(started(3), { type: "bid", count, face }, { userId: "u1" }).state;

test("Больше костей: на «3 × 5» ставка «4 × 2» принимается", () => {
  const s = act(afterBid(3, 5), { type: "bid", count: 4, face: 2 }, { userId: "u2" }).state;
  assert.deepEqual([s.bid.count, s.bid.face], [4, 2]);
});

test("То же число, значение выше: на «3 × 2» ставка «3 × 4» принимается", () => {
  const s = act(afterBid(3, 2), { type: "bid", count: 3, face: 4 }, { userId: "u2" }).state;
  assert.deepEqual([s.bid.count, s.bid.face], [3, 4]);
});

test("Ставка не выше: на «3 × 4» отклоняются «3 × 4», «3 × 2», «2 × 6»; ход остаётся", () => {
  const s = afterBid(3, 4);
  for (const [count, face] of [[3, 4], [3, 2], [2, 6]]) reject(s, { type: "bid", count, face }, { userId: "u2" }, "bid-not-higher");
  assert.equal(s.turn, s.seats[1].id);
  for (const bad of [{ count: 0, face: 3 }, { count: 4, face: 7 }, { count: 4, face: 0 }, { count: 4.5, face: 3 }, { count: "4", face: 3 }])
    reject(s, { type: "bid", ...bad }, { userId: "u2" }, "bad-bid");
});

test("Слишком много костей: за столом 9 костей, «10 × 3» отклоняется", () => {
  const s = withDice(started(2), [[1, 2, 3, 4, 5], [1, 2, 3, 4]]);
  assert.equal(totalDice(s), 9);
  reject(s, { type: "bid", count: 10, face: 3 }, { userId: "u1" }, "too-many-dice");
  act(s, { type: "bid", count: 9, face: 3 }, { userId: "u1" });
});

test("Пропуск выбывшего: ход получает ближайшее следующее место с костями", () => {
  const s = withDice(started(4), [[1, 2], [], [3, 4], [5]]);
  const r = act(s, { type: "bid", count: 1, face: 2 }, { userId: "u1" });
  assert.equal(r.state.turn, s.seats[2].id);
  const r2 = act(withDice(r.state, [[1, 2], [], [3, 4], []]), { type: "bid", count: 2, face: 2 }, { userId: "u3" });
  assert.equal(r2.state.turn, s.seats[0].id); // по кругу через двух выбывших
});

function challengeWith(fours, count = 3) {
  const others = [1, 2, 3, 5, 6];
  const d1 = [...Array(fours).fill(4), ...others].slice(0, 5);
  let s = withDice(started(3), [d1, [1, 2, 3, 5, 6], [1, 2, 3, 5, 6]]);
  s = act(s, { type: "bid", count, face: 4 }, { userId: "u1" }).state;
  return act(s, { type: "challenge" }, { userId: "u2" });
}

test("Ставка выполнена: «3 × 4», четыре четвёрки — кость теряет оспоривший", () => {
  const { state: s, events } = challengeWith(4);
  assert.equal(s.phase, "revealed");
  assert.deepEqual(s.reveal, { face: 4, found: 4, need: 3, challengerId: s.seats[1].id, bidderId: s.seats[0].id, loserId: s.seats[1].id });
  assert.deepEqual(s.seats.map(x => x.n), [5, 4, 5]);
  assert.deepEqual(events.map(e => e.type), ["challenged", "revealed", "lostDie"]);
});

test("Ставка ровно выполнена: «3 × 4», ровно три четвёрки — кость теряет оспоривший", () => {
  const { state: s } = challengeWith(3);
  assert.equal(s.reveal.found, 3);
  assert.equal(s.reveal.loserId, s.seats[1].id);
});

test("Блеф раскрыт: «3 × 4», две четвёрки — кость теряет автор ставки", () => {
  const { state: s } = challengeWith(2);
  assert.equal(s.reveal.found, 2);
  assert.equal(s.reveal.loserId, s.seats[0].id);
  assert.deepEqual(s.seats.map(x => x.n), [4, 5, 5]);
});

test("Вскрытие: единицы не джокеры", () => {
  let s = withDice(started(2), [[1, 1, 1], [1, 4]]);
  s = act(s, { type: "bid", count: 2, face: 4 }, { userId: "u1" }).state;
  s = act(s, { type: "challenge" }, { userId: "u2" }).state;
  assert.equal(s.reveal.found, 1);
  assert.equal(s.reveal.loserId, s.seats[0].id);
});

test("Потеря кости: следующий раунд начинает потерявший, у него на кость меньше", () => {
  let { state: s } = challengeWith(4); // теряет seat 2
  s = act(s, { type: "nextRound" }, { userId: GM, rng: lcg(2) }).state;
  assert.equal(s.round, 2);
  assert.equal(s.turn, s.seats[1].id);
  assert.equal(s.seats[1].dice.length, 4);
  assert.equal(s.bid, null);
  assert.deepEqual(s.bidHistory, []);
  reject(s, { type: "nextRound" }, { userId: GM }, "not-revealed");
});

test("Выбывание: потерявший последнюю кость выбывает, раунд начинает следующий с костями", () => {
  let s = withDice(started(3), [[2, 3], [5], [6, 6]]);
  s = act(s, { type: "bid", count: 1, face: 6 }, { userId: "u1" }).state;
  s = act(s, { type: "bid", count: 2, face: 5 }, { userId: "u2" }).state; // блеф: пятёрок 1
  const r = act(s, { type: "challenge" }, { userId: "u3" });
  s = r.state;
  assert.equal(s.seats[1].out, true);
  assert.equal(s.seats[1].n, 0);
  assert.ok(r.events.some(e => e.type === "out" && e.seatId === s.seats[1].id));
  assert.equal(s.phase, "revealed");
  s = act(s, { type: "nextRound" }, { userId: GM }).state;
  assert.equal(s.turn, s.seats[2].id);
  assert.deepEqual(s.seats[1].dice, []);
  reject(s, { type: "bid", count: 1, face: 1 }, { userId: "u2" }, "seat-out");
});

test("Последний с костями: игра завершена, победитель определён", () => {
  let s = withDice(started(2), [[3], [3, 3]]);
  s = act(s, { type: "bid", count: 2, face: 3 }, { userId: "u1" }).state;
  const r = act(s, { type: "challenge" }, { userId: "u2" }); // найдено 3 ≥ 2 → теряет u2
  assert.equal(r.state.phase, "revealed");
  let t = withDice(started(2), [[3], [3, 3]]);
  t = act(t, { type: "bid", count: 1, face: 2 }, { userId: "u1" }).state;
  const end = act(t, { type: "challenge" }, { userId: "u2" }); // двоек 0 < 1 → теряет u1, последняя кость
  assert.equal(end.state.phase, "over");
  assert.equal(end.state.winnerId, end.state.seats[1].id);
  assert.ok(end.events.some(e => e.type === "over"));
  reject(end.state, { type: "nextRound" }, { userId: GM }, "not-revealed");
  // сыграть ещё раз тем же составом
  const again = act(end.state, { type: "start" }, { userId: GM }).state;
  assert.equal(again.phase, "bidding");
  assert.deepEqual(again.seats.map(x => x.n), [5, 5]);
});

test("Ход не в свою очередь: ставка отклоняется, состояние не меняется", () => {
  const s = started(3);
  reject(s, { type: "bid", count: 1, face: 2 }, { userId: "u2" }, "not-your-turn");
  reject(s, { type: "bid", count: 1, face: 2 }, { userId: "stranger" }, "not-seated");
  reject(s, { type: "bid", count: 1, face: 2 }, { userId: GM }, "not-seated");
});

test("Допустимые действия: Мастер ходит за NPC и за отключившееся место, но не за игрока в сети", () => {
  let s = act(lobby(1), { type: "addSeat", actorId: "npc", name: "Innkeeper" }, { userId: GM }).state;
  s = act(s, { type: "start" }, { userId: GM }).state;
  const [p, npc] = s.seats;
  reject(s, { type: "playAs", seatId: p.id, action: { type: "bid", count: 1, face: 3 } }, { userId: GM }, "not-controllable");
  reject(s, { type: "playAs", seatId: npc.id, action: { type: "bid", count: 1, face: 3 } }, { userId: "u1" }, "not-gm");
  s = act(s, { type: "bid", count: 1, face: 3 }, { userId: "u1" }).state;
  s = act(s, { type: "playAs", seatId: npc.id, action: { type: "bid", count: 2, face: 3 } }, { userId: GM }).state;
  assert.equal(s.bid.seatId, npc.id);
  s = act(s, { type: "setOffline", userId: "u1", offline: true }, { userId: GM }).state;
  assert.equal(s.seats[0].offline, true);
  s = act(s, { type: "playAs", seatId: p.id, action: { type: "challenge" } }, { userId: GM }).state;
  assert.equal(s.phase, "revealed");
});

test("Подделанное действие: ход другого места через чужой seatId в действии игнорируется", () => {
  const s = started(2);
  // u2 пытается выдать себя за место u1, подставив seatId — движок берёт место по отправителю
  reject(s, { type: "bid", seatId: s.seats[0].id, count: 1, face: 2 }, { userId: "u2" }, "not-your-turn");
  reject(s, { type: "playAs", seatId: s.seats[0].id, action: { type: "bid", count: 1, face: 2 } }, { userId: "u2" }, "not-gm");
});

test("Движок не мутирует входное состояние", () => {
  const s = started(3);
  const snapshot = structuredClone(s);
  act(s, { type: "bid", count: 2, face: 3 }, { userId: "u1" });
  applyAction(s, { type: "challenge" }, { userId: "u1", rng: lcg(1) });
  assert.deepEqual(s, snapshot);
  reject(createTable({ gmUserId: GM }), { type: "nope" }, {}, "unknown-action");
});

test("Случайная партия до победителя: инварианты держатся", () => {
  for (let seed = 1; seed <= 30; seed++) {
    const rng = lcg(seed);
    let s = started(4, {}, rng);
    for (let step = 0; step < 2000 && s.phase !== "over"; step++) {
      if (s.phase === "revealed") { s = act(s, { type: "nextRound" }, { userId: GM, rng }).state; continue; }
      const i = s.seats.findIndex(x => x.id === s.turn);
      const total = totalDice(s);
      let action;
      if (s.bid && (rng() < 0.4 || s.bid.count >= total)) action = { type: "challenge" };
      else {
        const prev = s.bid ?? { count: 1, face: 0 };
        action = prev.face < 6 && rng() < 0.5 ? { type: "bid", count: prev.count, face: prev.face + 1 } : { type: "bid", count: Math.min(total, prev.count + 1), face: 1 + Math.floor(rng() * 6) };
        if (!(action.count > prev.count || action.face > prev.face)) action = { type: "challenge" };
      }
      const r = applyAction(s, action, { userId: user(i), rng });
      assert.equal(r.error, undefined, `seed ${seed}: ${r.error}`);
      s = r.state;
      for (const x of s.seats) {
        assert.ok(x.n >= 0);
        assert.equal(x.out, x.n === 0);
        if (s.phase === "bidding") assert.equal(x.dice.length, x.n);
      }
      if (s.phase === "bidding") assert.ok(!seatOut(s, s.turn));
    }
    assert.equal(s.phase, "over", `seed ${seed} did not finish`);
    assert.equal(s.seats.filter(x => !x.out).length, 1);
  }
});

const seatOut = (s, id) => s.seats.find(x => x.id === id).out;
