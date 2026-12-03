import { test } from "node:test";
import assert from "node:assert/strict";
import { createDnd5eAdapter } from "../scripts/adapters/dnd5e.mjs";

/** Подставной Roll: «бросает» d20 = 7 и подставляет @mod. */
class FakeRoll {
  static made = [];
  constructor(formula, data) { this.formula = formula; this.data = data; FakeRoll.made.push(this); }
  async evaluate() { this.total = 7 + this.data.mod; return this; }
}

function makeGame({ systemId = "dnd5e", rollSkill, type = "character" } = {}) {
  const messages = [];
  const actor = {
    id: "a1",
    type,
    system: { skills: { prc: { total: 3, mod: 1, passive: 13 }, slt: { total: 5, mod: 2 } } },
    rollSkill
  };
  return { messages, actor, game: { system: { id: systemId }, actors: { get: id => (id === "a1" ? actor : null) }, messages } };
}

test("dnd5e: штатный rollSkill с окном настройки (configure: true) и без сообщения в чат", async () => {
  FakeRoll.made = [];
  const calls = [];
  const { game, messages } = makeGame({
    rollSkill: async (...args) => { calls.push(args); return [{ total: 17 }]; }
  });
  const ad = createDnd5eAdapter({ game, Roll: FakeRoll });
  assert.equal(ad.supported, true);
  assert.equal(await ad.rollSkill({ actorId: "a1", skill: "slt" }), 17);
  assert.deepEqual(calls, [[{ skill: "slt" }, { configure: true }, { create: false }]]);
  assert.equal(messages.length, 0);
  assert.equal(FakeRoll.made.length, 0);
  assert.equal(ad.passive({ actorId: "a1" }), 13);
});

test("другая система: запасной бросок 1d20 + модификатор, пассив 10 + mod", async () => {
  FakeRoll.made = [];
  let called = false;
  const { game } = makeGame({ systemId: "pf2e", rollSkill: async () => { called = true; return [{ total: 99 }]; } });
  delete game.actors.get("a1").system.skills.prc.passive;
  const ad = createDnd5eAdapter({ game, Roll: FakeRoll });
  assert.equal(ad.supported, false);
  assert.equal(await ad.rollSkill({ actorId: "a1", skill: "slt" }), 12);
  assert.equal(called, false);
  assert.equal(FakeRoll.made[0].formula, "1d20 + @mod");
  assert.deepEqual(FakeRoll.made[0].data, { mod: 5 });
  assert.equal(ad.passive({ actorId: "a1" }), 13); // 10 + prc.total 3
});

test("окно закрыто без броска ([] или null) — null, мухлёж отменяется, запасного броска нет", async () => {
  for (const result of [[], null]) {
    FakeRoll.made = [];
    const { game } = makeGame({ rollSkill: async () => result });
    const ad = createDnd5eAdapter({ game, Roll: FakeRoll });
    assert.equal(await ad.rollSkill({ actorId: "a1", skill: "prc" }), null);
    assert.equal(FakeRoll.made.length, 0);
  }
});

test("сбой rollSkill уходит исключением (клиент покажет roll-failed); нет актёра — тихий бросок с mod 0", async () => {
  const { game } = makeGame({ rollSkill: async () => { throw new Error("boom"); } });
  const ad = createDnd5eAdapter({ game, Roll: FakeRoll });
  await assert.rejects(ad.rollSkill({ actorId: "a1", skill: "prc" }), /boom/);
  assert.equal(await ad.rollSkill({ actorId: "zzz", skill: "prc" }), 7);
  assert.equal(ad.passive({ actorId: "zzz" }), 10);
});

test("dnd5e: штатный rollSkill только для character и npc, прочие типы — запасной бросок", async () => {
  for (const [type, native] of [["character", true], ["npc", true], ["vehicle", false], ["group", false], [null, false]]) {
    FakeRoll.made = [];
    let called = 0;
    const { game } = makeGame({ type, rollSkill: async () => { called++; return [{ total: 17 }]; } });
    const ad = createDnd5eAdapter({ game, Roll: FakeRoll });
    assert.equal(await ad.rollSkill({ actorId: "a1", skill: "slt" }), native ? 17 : 12, String(type));
    assert.equal(called, native ? 1 : 0, String(type));
    assert.equal(FakeRoll.made.length, native ? 0 : 1, String(type));
  }
});
