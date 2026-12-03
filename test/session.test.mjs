import { test } from "node:test";
import assert from "node:assert/strict";
import { createHost, createClient } from "../scripts/session.mjs";
import { facesRng } from "./helpers.mjs";

const GM = "gm";
const U1_DICE = [6, 2, 5, 1, 3];
const U2_DICE = [4, 4, 6, 1, 2];

function fakeSocket() {
  const sent = [];
  return {
    sent,
    emit(payload, recipients) { sent.push({ payload: JSON.parse(JSON.stringify(payload)), recipients: [...recipients] }); },
    on() {},
    to: id => sent.filter(m => m.recipients.includes(id)).map(m => m.payload),
    clear() { sent.length = 0; }
  };
}

function setup({ passive, rng = facesRng(...U1_DICE, ...U2_DICE) } = {}) {
  const socket = fakeSocket();
  const userList = [
    { id: GM, name: "GM", active: true, isGM: true, characterId: null },
    { id: "u1", name: "P1", active: true, isGM: false, characterId: "a1" },
    { id: "u2", name: "P2", active: true, isGM: false, characterId: "a2" },
    { id: "u3", name: "Watcher", active: true, isGM: false, characterId: null }
  ];
  const actorMap = {
    a1: { id: "a1", name: "Ария", img: "a1.webp", owners: ["u1"] },
    a2: { id: "a2", name: "Борин", img: "a2.webp", owners: ["u2"] },
    a3: { id: "a3", name: "Трактирщик", img: "a3.webp", owners: [] }
  };
  const updates = [];
  const host = createHost({
    userId: GM,
    socket,
    actors: { get: id => actorMap[id] ?? null },
    users: { list: () => userList },
    rng,
    passive: passive ?? (({ actorId }) => (actorId === "a2" ? 12 : 11)),
    onUpdate: (view, events) => updates.push({ view, events })
  });
  return { host, socket, updates, userList };
}

async function seated(opts) {
  const ctx = setup(opts);
  await ctx.host.handleMessage({ kind: "action", action: { type: "sit" } }, "u1");
  await ctx.host.handleMessage({ kind: "action", action: { type: "sit", actorId: "a2" } }, "u2");
  return ctx;
}

async function started(opts) {
  const ctx = await seated(opts);
  const r = await ctx.host.gmAct({ type: "start" });
  assert.equal(r.error, undefined);
  return ctx;
}

const errorsTo = (socket, id) => socket.to(id).filter(p => p.kind === "error").map(p => p.code);

function numericArrays(node, out = []) {
  if (Array.isArray(node)) {
    if (node.length && node.every(Number.isInteger)) out.push(node);
    node.forEach(x => numericArrays(x, out));
  } else if (node && typeof node === "object") Object.values(node).forEach(x => numericArrays(x, out));
  return out;
}
const containsRun = (arr, run) => arr.some((_, i) => run.every((v, k) => arr[i + k] === v));

test("createHost: стол в лобби, view разослан каждому активному адресно, Мастеру через onUpdate", () => {
  const { host, socket, updates } = setup();
  assert.equal(host.state.phase, "lobby");
  assert.equal(updates.length, 1);
  assert.equal(updates[0].view.role, "gm");
  for (const m of socket.sent) assert.equal(m.recipients.length, 1);
  assert.deepEqual(socket.sent.map(m => m.recipients[0]).sort(), ["u1", "u2", "u3"]);
  assert.ok(socket.sent.every(m => m.payload.kind === "view" && m.payload.gm === GM));
});

test("sit: имя и портрет из Actor, без actorId берётся characterId", async () => {
  const { host } = await seated();
  assert.deepEqual(host.state.seats.map(x => [x.userId, x.actorId, x.name, x.img]),
    [["u1", "a1", "Ария", "a1.webp"], ["u2", "a2", "Борин", "a2.webp"]]);
});

test("sit: присланные игроком name/img игнорируются", async () => {
  const { host } = setup();
  await host.handleMessage({ kind: "action", action: { type: "sit", actorId: "a1", name: "Хакер", img: "x.png" } }, "u1");
  assert.equal(host.state.seats[0].name, "Ария");
  assert.equal(host.state.seats[0].img, "a1.webp");
});

test("sit без персонажа: ошибка движка уходит только отправителю", async () => {
  const { host, socket } = setup();
  socket.clear();
  await host.handleMessage({ kind: "action", action: { type: "sit" } }, "u3");
  assert.deepEqual(errorsTo(socket, "u3"), ["no-actor"]);
  assert.deepEqual(socket.sent.map(m => m.recipients), [["u3"]]);
  assert.equal(host.state.seats.length, 0);
});

test("адресная рассылка: каждому своя проекция, чужих костей в сообщениях игрока нет", async () => {
  const { host, socket, updates } = await seated();
  socket.clear();
  await host.gmAct({ type: "start" });
  assert.deepEqual(host.state.seats.map(x => x.dice), [U1_DICE, U2_DICE]);

  for (const m of socket.sent) assert.equal(m.recipients.length, 1, "только адресные сообщения");
  const [v1] = socket.to("u1"), [v2] = socket.to("u2");
  assert.equal(v1.view.role, "player");
  assert.deepEqual(v1.view.seats.map(x => x.dice), [U1_DICE, null]);
  assert.deepEqual(v2.view.seats.map(x => x.dice), [null, U2_DICE]);
  assert.deepEqual(socket.to("u3"), [{ kind: "closed", reason: "started" }], "без места и без зрителей — окно закрыто");
  assert.ok(v1.events.some(e => e.type === "rolled"), "события движка идут вместе с view");
  assert.deepEqual(updates.at(-1).view.seats.map(x => x.dice), [U1_DICE, U2_DICE]);

  // ставка — ещё одна рассылка; проверяем все сообщения игроку А до вскрытия
  await host.handleMessage({ kind: "action", action: { type: "bid", count: 2, face: 4 } }, "u1");
  const toA = socket.to("u1");
  assert.equal(toA.length, 2);
  const json = JSON.stringify(toA);
  assert.ok(!json.includes(U2_DICE.join(",")), "кости Б не должны уйти игроку А");
  for (const arr of numericArrays(JSON.parse(json))) assert.ok(!containsRun(arr, U2_DICE));

  // после вскрытия кости видны всем
  await host.handleMessage({ kind: "action", action: { type: "challenge" } }, "u2");
  const last = socket.to("u1").at(-1);
  assert.equal(last.view.phase, "revealed");
  assert.deepEqual(last.view.seats[1].dice, U2_DICE);
});

test("подделка: sit с чужим actorId → not-owner", async () => {
  const { host, socket } = setup();
  await host.handleMessage({ kind: "action", action: { type: "sit", actorId: "a2" } }, "u1");
  await host.handleMessage({ kind: "action", action: { type: "sit", actorId: "a3" } }, "u3");
  assert.deepEqual(errorsTo(socket, "u1"), ["not-owner"]);
  assert.deepEqual(errorsTo(socket, "u3"), ["not-owner"]);
  assert.equal(host.state.seats.length, 0);
});

test("подделка: игрок шлёт действия Мастера → forbidden, состояние не меняется", async () => {
  const { host, socket } = await seated();
  const before = host.state;
  socket.clear();
  for (const type of ["start", "nextRound", "setSettings", "addSeat", "removeSeat", "moveSeat", "resolveCard", "revealPeek", "playAs", "setOffline", "openLobby"]) {
    await host.handleMessage({ kind: "action", action: { type, settings: { diceCount: 3 }, actorId: "a3", seatId: "s1" } }, "u1");
  }
  assert.equal(host.state, before);
  assert.equal(host.state.phase, "lobby");
  assert.deepEqual(new Set(errorsTo(socket, "u1")), new Set(["forbidden"]));
  assert.ok(socket.sent.every(m => m.recipients[0] === "u1" && m.payload.kind === "error"));
});

test("подделка: bid с чужим userId в payload — используется отправитель сокета", async () => {
  const { host, socket } = await started();
  // ход у u1; u2 пытается выдать себя за u1
  await host.handleMessage({ kind: "action", userId: "u1", action: { type: "bid", count: 1, face: 2, userId: "u1" } }, "u2");
  assert.deepEqual(errorsTo(socket, "u2"), ["not-your-turn"]);
  assert.equal(host.state.bid, null);
  // сообщение «от Мастера» по сокету не принимается
  await host.handleMessage({ kind: "action", action: { type: "start" } }, GM);
  assert.equal(host.state.round, 1);
});

test("cheat: roll от клиента игрока, skill и пассивы считает хост, присланные клиентом отбрасываются", async () => {
  const { host } = await started();
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "peek", targetId: host.state.seats[1].id, roll: 14, skill: "slt", passives: { s2: 0 } } }, "u1");
  const card = host.state.cards[0];
  assert.equal(card.roll, 14);
  assert.equal(card.skill, "prc");
  assert.deepEqual(card.passives, { [host.state.seats[1].id]: 12 });
  assert.equal(card.likely, false);

  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 3 } }, "u2");
  assert.deepEqual([host.state.cards[1].roll, host.state.cards[1].skill, host.state.cards[1].likely], [3, "slt", true]);
});

test("cheat: bad-roll и no-roll — ошибка отправителю, состояние не меняется", async () => {
  const { host, socket } = await started();
  const before = host.state;
  for (const roll of [999, -50, 7.5, "12"]) {
    await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "swap", dieIndex: 0, roll } }, "u1");
  }
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "swap", dieIndex: 1 } }, "u1");
  assert.deepEqual(errorsTo(socket, "u1"), ["bad-roll", "bad-roll", "bad-roll", "bad-roll", "no-roll"]);
  assert.equal(host.state, before);
});

test("gmAct: playAs с cheat за NPC — roll из действия Мастера, пассивы хоста", async () => {
  const { host } = await seated();
  await host.gmAct({ type: "addSeat", actorId: "a3" });
  assert.equal(host.state.seats[2].name, "Трактирщик");
  await host.gmAct({ type: "start" });
  const npc = host.state.seats[2].id;
  const r = await host.gmAct({ type: "playAs", seatId: npc, action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 50, passives: {} } });
  assert.equal(r.error, undefined);
  assert.equal(host.state.cards[0].roll, 50);
  assert.deepEqual(host.state.cards[0].passives, { [host.state.seats[0].id]: 11, [host.state.seats[1].id]: 12 });
});

test("revealPeek: игроку forbidden; показ уходит только мухлёвщику, остальным ни сообщения", async () => {
  const { host, socket, updates } = await started();
  const [me, target] = host.state.seats.map(x => x.id);
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "peek", targetId: target, roll: 10 } }, "u1");
  const card = host.state.cards[0];
  // до показа: в сообщениях мухлёвщику нет значения кости (только статус)
  const lastView = id => socket.to(id).filter(p => p.kind === "view").at(-1)?.view;
  assert.deepEqual(lastView("u1").peeked, [{ targetId: target, status: "pending" }]);
  socket.clear();
  await host.handleMessage({ kind: "action", action: { type: "revealPeek", cardId: card.id, show: true } }, "u1");
  await host.handleMessage({ kind: "action", action: { type: "revealPeek", cardId: card.id, show: true } }, "u2");
  assert.deepEqual(errorsTo(socket, "u1"), ["forbidden"]);
  assert.deepEqual(errorsTo(socket, "u2"), ["forbidden"]);
  assert.equal(host.state.cards[0].shown, null);
  socket.clear();
  assert.equal((await host.gmAct({ type: "revealPeek", cardId: card.id, show: true })).error, undefined);
  assert.equal(socket.to("u2").length, 0, "сопернику (и цели) ничего");
  assert.equal(socket.to("u3").length, 0, "несидящему ничего");
  const [m] = socket.to("u1");
  assert.deepEqual(m.view.peeked, [{ targetId: target, status: "shown", value: card.value }]);
  assert.deepEqual(m.events, [{ type: "peekShown", cardId: card.id, seatId: me, shown: true }]);
  assert.ok(updates.at(-1).events.some(e => e.type === "peekShown"), "Мастер видит событие");
  assert.equal((await host.gmAct({ type: "revealPeek", cardId: card.id, show: false })).error, "already-shown");
});

test("revealPeek со зрителями: зритель не получает ни значения, ни события показа", async () => {
  const { host, socket } = await seated();
  await host.gmAct({ type: "setSettings", settings: { allowSpectators: true } });
  await host.gmAct({ type: "start" });
  const target = host.state.seats[1].id;
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "peek", targetId: target, roll: 10 } }, "u1");
  socket.clear();
  await host.gmAct({ type: "revealPeek", cardId: host.state.cards[0].id, show: false });
  assert.deepEqual(socket.to("u1").map(p => p.view.peeked), [[{ targetId: target, status: "hidden" }]]);
  assert.equal(socket.to("u2").length, 0);
  assert.equal(socket.to("u3").length, 0);
});

test("gmAct: ошибка возвращается Мастеру, игрокам ничего не уходит", async () => {
  const { host, socket } = setup();
  socket.clear();
  const r = await host.gmAct({ type: "start" });
  assert.equal(r.error, "min-seats");
  assert.equal(socket.sent.length, 0);
});

test("userChanged: место помечается offline и снова online, новый пользователь получает view", async () => {
  const { host, socket, userList } = await started();
  userList[2].active = false;
  socket.clear();
  await host.userChanged("u2", false);
  assert.equal(host.state.seats[1].offline, true);
  assert.equal(socket.to("u2").length, 0);
  userList[2].active = true;
  await host.userChanged("u2", true);
  assert.equal(host.state.seats[1].offline, false);
  assert.equal(socket.to("u2").at(-1).view.seats[1].offline, false);
});

test("close: closed всем сидящим и зрителям, состояние очищено", async () => {
  const { host, socket } = await seated();
  socket.clear();
  await host.close();
  assert.equal(host.state, null);
  assert.deepEqual(socket.sent.map(m => m.recipients[0]).sort(), ["u1", "u2", "u3"]);
  assert.ok(socket.sent.every(m => m.payload.kind === "closed" && m.recipients.length === 1));
  socket.clear();
  await host.handleMessage({ kind: "action", action: { type: "bid", count: 1, face: 2 } }, "u1");
  assert.deepEqual(errorsTo(socket, "u1"), ["no-table"]);
  assert.equal((await host.gmAct({ type: "start" })).error, "no-table");
  await host.gmAct({ type: "openLobby" });
  assert.equal(host.state.phase, "lobby");
});

test("клиент: send адресно Мастеру, принимает view/closed/error", () => {
  const socket = fakeSocket();
  const got = { views: [], closed: 0, errors: [] };
  const client = createClient({
    userId: "u1", socket,
    onView: (v, e) => got.views.push([v, e]),
    onClosed: () => got.closed++,
    onError: code => got.errors.push(code)
  });
  assert.equal(client.send({ type: "bid", count: 1, face: 2 }), false);
  assert.deepEqual(got.errors, ["no-gm"]);

  const view = { role: "player", phase: "lobby" };
  client.handleMessage({ kind: "view", view, events: [{ type: "seated" }], gm: GM });
  assert.deepEqual(client.view, view);
  assert.deepEqual(got.views, [[view, [{ type: "seated" }]]]);

  assert.equal(client.send({ type: "bid", count: 1, face: 2 }), true);
  assert.deepEqual(socket.sent, [{ payload: { kind: "action", action: { type: "bid", count: 1, face: 2 } }, recipients: [GM] }]);

  client.handleMessage({ kind: "error", code: "not-your-turn" });
  assert.deepEqual(got.errors, ["no-gm", "not-your-turn"]);
  client.handleMessage({ kind: "closed" });
  assert.equal(got.closed, 1);
  assert.equal(client.view, null);
});

test("клиент + хост через общий поддельный сокет: полный круг", async () => {
  const { host, socket } = setup();
  const client = createClient({ userId: "u1", gmUserId: GM, socket });
  for (const m of socket.to("u1")) client.handleMessage(m);
  assert.equal(client.view.role, "spectator");
  client.send({ type: "sit" });
  const out = socket.sent.at(-1);
  await host.handleMessage(out.payload, "u1");
  client.handleMessage(socket.to("u1").at(-1));
  assert.equal(client.view.role, "player");
  assert.equal(client.view.seats[0].name, "Ария");
});

test("cheat: события мухлёжа не уходят остальным игрокам, карточка и событие видны Мастеру", async () => {
  const { host, socket, updates } = await started();
  socket.clear();
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 } }, "u1");
  const evTypes = id => socket.to(id).filter(p => p.kind === "view").flatMap(p => p.events.map(e => e.type));
  assert.ok(evTypes("u1").includes("cheatLogged"), "мухлюющий видит своё событие");
  assert.ok(!evTypes("u2").includes("cheatLogged"), "соперник не видит");
  assert.ok(!evTypes("u3").includes("cheatLogged"), "зритель не видит");
  assert.ok(updates.at(-1).events.some(e => e.type === "cheatLogged"), "Мастер видит");
  const cardId = host.state.cards[0].id;
  socket.clear();
  await host.gmAct({ type: "resolveCard", cardId, caught: false });
  for (const id of ["u1", "u2", "u3"]) assert.ok(!evTypes(id).includes("cheatResolved"));
});

test("hello: поздно зашедший получает свою проекцию адресно; без стола и от Мастера — ничего", async () => {
  const { host, socket } = await started();
  socket.clear();
  await host.handleMessage({ kind: "hello", userId: "u2" }, "u1");
  assert.deepEqual(socket.sent.map(m => m.recipients), [["u1"]]);
  const [m] = socket.sent;
  assert.equal(m.payload.kind, "view");
  assert.equal(m.payload.gm, GM);
  assert.deepEqual(m.payload.events, []);
  assert.deepEqual(m.payload.view, JSON.parse(JSON.stringify(host.viewFor("u1"))));
  assert.deepEqual(m.payload.view.seats.map(x => x.dice), [U1_DICE, null]);
  socket.clear();
  await host.handleMessage({ kind: "hello" }, GM);
  await host.handleMessage({ kind: "hello" }, null);
  await host.close();
  socket.clear();
  await host.handleMessage({ kind: "hello" }, "u1");
  assert.equal(socket.sent.length, 0);
});

test("assignSeat: только Мастер; offline по активности пользователя; игроку forbidden", async () => {
  const { host, socket, userList } = await seated();
  await host.gmAct({ type: "addSeat", actorId: "a3" });
  const npc = host.state.seats[2].id;
  userList[3].active = false;
  assert.equal((await host.gmAct({ type: "assignSeat", seatId: npc, userId: "u3" })).error, undefined);
  assert.deepEqual([host.state.seats[2].userId, host.state.seats[2].offline], ["u3", true]);
  assert.equal((await host.gmAct({ type: "assignSeat", seatId: npc, userId: "u1" })).error, "user-seated");
  assert.equal((await host.gmAct({ type: "assignSeat", seatId: npc, userId: "ghost" })).error, "no-user");
  assert.equal((await host.gmAct({ type: "assignSeat", seatId: npc, userId: null })).error, undefined);
  assert.equal(host.state.seats[2].userId, null);
  socket.clear();
  await host.handleMessage({ kind: "action", action: { type: "assignSeat", seatId: npc, userId: "u2" } }, "u2");
  assert.deepEqual(errorsTo(socket, "u2"), ["forbidden"]);
  assert.equal(host.state.seats[2].userId, null);
});

test("незамеченный мухлёж: остальным не приходит сообщений, в их журнале нет пропусков", async () => {
  const { host, socket } = await started();
  const s2 = host.state.seats[1].id;
  socket.clear();
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "peek", targetId: s2, roll: 10 } }, "u1");
  await host.gmAct({ type: "resolveCard", cardId: host.state.cards[0].id, caught: false });
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 } }, "u1");
  await host.gmAct({ type: "resolveCard", cardId: host.state.cards[1].id, caught: false });
  assert.equal(socket.to("u2").length, 0, "соперник ничего не получил");
  assert.equal(socket.to("u3").length, 0, "зритель ничего не получил");
  assert.ok(socket.to("u1").length > 0, "мухлюющий видит свой подсмотр и подмену");
  await host.handleMessage({ kind: "action", action: { type: "bid", count: 1, face: 2 } }, "u1");
  assert.equal(socket.to("u3").length, 0, "зрителей нет: несидящему ничего");
  for (const id of ["u2"]) {
    const msgs = socket.to(id);
    assert.equal(msgs.length, 1, id);
    assert.deepEqual(msgs[0].view.log.map(e => e.id), msgs[0].view.log.map((_, i) => i + 1), id);
    assert.ok(msgs[0].view.log.every(e => e.public), id);
  }
});

test("cheat: недопустимое действие отклоняется хостом той же ошибкой, что у движка", async () => {
  const off = await seated();
  await off.host.gmAct({ type: "setSettings", settings: { cheating: false } });
  await off.host.gmAct({ type: "start" });
  await off.host.handleMessage({ kind: "action", action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 } }, "u1");
  assert.deepEqual(errorsTo(off.socket, "u1"), ["cheating-disabled"]);

  const { host, socket } = await started();
  const me = host.state.seats[0].id;
  const cases = [
    [{ kind: "peek", targetId: me }, "bad-target"],
    [{ kind: "peek", targetId: "nobody" }, "bad-target"],
    [{ kind: "swap", dieIndex: 9 }, "bad-die"],
    [{ kind: "juggle" }, "bad-cheat"]
  ];
  for (const [a] of cases) await host.handleMessage({ kind: "action", action: { type: "cheat", roll: 10, ...a } }, "u1");
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 } }, "u3");
  assert.deepEqual(errorsTo(socket, "u1"), cases.map(c => c[1]));
  assert.deepEqual(errorsTo(socket, "u3"), ["not-seated"]);
  // Мастер за игрока в сети — not-controllable
  const r = await host.gmAct({ type: "playAs", seatId: me, action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 } });
  assert.equal(r.error, "not-controllable");
  assert.equal(host.state.cards.length, 0);
});

/* ---------- зрители по разрешению Мастера ---------- */

test("приглашение: в лобби view получают все активные пользователи, включая несидящих", async () => {
  const { socket } = await seated();
  for (const id of ["u1", "u2", "u3"]) {
    const v = socket.to(id).filter(p => p.kind === "view").at(-1);
    assert.equal(v.view.phase, "lobby", id);
  }
  assert.equal(socket.to("u3").at(-1).view.role, "spectator");
});

test("старт без зрителей: несидящему один closed/started, дальше никаких view; сидящие и Мастер как раньше", async () => {
  const { host, socket, updates } = await seated();
  socket.clear();
  await host.gmAct({ type: "start" });
  await host.handleMessage({ kind: "action", action: { type: "bid", count: 2, face: 4 } }, "u1");
  await host.handleMessage({ kind: "action", action: { type: "challenge" } }, "u2");
  await host.gmAct({ type: "nextRound" });
  assert.deepEqual(socket.to("u3"), [{ kind: "closed", reason: "started" }]);
  for (const id of ["u1", "u2"]) {
    const msgs = socket.to(id);
    assert.ok(msgs.length >= 3 && msgs.every(p => p.kind === "view" && p.view.role === "player"), id);
  }
  assert.equal(updates.at(-1).view.role, "gm");
  assert.ok(updates.at(-1).view.seats.every(x => Array.isArray(x.dice)), "Мастер видит все кости");
});

test("hello несидящего во время игры и после её конца → closed/started, не view", async () => {
  const { host, socket } = await started();
  socket.clear();
  await host.handleMessage({ kind: "hello" }, "u3");
  assert.deepEqual(socket.sent, [{ payload: { kind: "closed", reason: "started" }, recipients: ["u3"] }]);
  socket.clear();
  await host.handleMessage({ kind: "hello" }, "u1");
  assert.equal(socket.sent[0].payload.kind, "view", "сидящий получает проекцию");
  // конец игры: состояние хоста переводится в over напрямую, сам путь к победе покрыт тестами движка
  Object.assign(host.state, { phase: "over", winnerId: host.state.seats[0].id, turn: null });
  assert.equal(host.state.phase, "over");
  socket.clear();
  await host.handleMessage({ kind: "hello" }, "u3");
  assert.deepEqual(socket.to("u3"), [{ kind: "closed", reason: "started" }]);
  // «Сыграть ещё»: старт из over снова не шлёт несидящему view
  socket.clear();
  assert.equal((await host.gmAct({ type: "start" })).error, undefined);
  assert.ok(!socket.to("u3").some(p => p.kind === "view"));
  assert.ok(socket.to("u1").some(p => p.kind === "view" && p.view.phase === "bidding"));
});

test("userChanged: несидящий зашёл во время игры без зрителей — ему ничего", async () => {
  const { host, socket } = await started();
  socket.clear();
  await host.userChanged("u3", true);
  assert.equal(socket.to("u3").length, 0);
});

test("зрители переключены во время игры: включили — view, выключили — один closed/started", async () => {
  const { host, socket } = await started();
  await host.gmAct({ type: "setSettings", settings: { allowSpectators: true } });
  assert.equal(socket.to("u3").at(-1).kind, "view", "включили зрителей — проекция пришла");
  await host.gmAct({ type: "setSettings", settings: { allowSpectators: false } });
  assert.deepEqual(socket.to("u3").at(-1), { kind: "closed", reason: "started" });
  socket.clear();
  await host.gmAct({ type: "setSettings", settings: { allowSpectators: false } });
  assert.equal(socket.to("u3").length, 0, "закрытие уходит один раз");
});

test("зрители разрешены: несидящий получает view без чужих костей и без карточек, hello тоже", async () => {
  const { host, socket } = await seated();
  await host.gmAct({ type: "setSettings", settings: { allowSpectators: true } });
  socket.clear();
  await host.gmAct({ type: "start" });
  await host.handleMessage({ kind: "action", action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 10 } }, "u1");
  await host.handleMessage({ kind: "hello" }, "u3");
  const msgs = socket.to("u3");
  assert.ok(msgs.length >= 2 && msgs.every(p => p.kind === "view" && p.view.role === "spectator"));
  const json = JSON.stringify(msgs);
  assert.ok(host.state.cards.length > 0, "карточка мухлёжа есть у Мастера");
  for (const m of msgs) {
    assert.deepEqual(m.view.seats.map(x => x.dice), [null, null]);
    assert.deepEqual(m.view.cards, []);
    assert.deepEqual(m.view.peeked, []);
  }
  for (const d of host.state.seats.map(x => x.dice)) {
    for (const arr of numericArrays(JSON.parse(json))) assert.ok(!containsRun(arr, d), "чужие кости не уходят зрителю");
  }
  assert.ok(!json.includes("cheatLogged"));
});

test("клиент: closed с reason передаётся в onClosed", () => {
  const reasons = [];
  const client = createClient({ userId: "u3", gmUserId: GM, socket: fakeSocket(), onClosed: r => reasons.push(r) });
  client.handleMessage({ kind: "view", view: { role: "spectator", phase: "lobby" }, events: [], gm: GM });
  client.handleMessage({ kind: "closed", reason: "started" });
  assert.equal(client.view, null);
  client.handleMessage({ kind: "closed" });
  assert.deepEqual(reasons, ["started", null]);
});
