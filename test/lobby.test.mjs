import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderLobby } from "../scripts/ui/lobby.mjs";

const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) =>
  v && typeof v === "object" ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v]]);
const RU = new Map(flat(JSON.parse(readFileSync(new URL("../lang/ru.json", import.meta.url), "utf8"))));
const t = (key, params = {}) => {
  assert.ok(RU.has(key), `missing lang key ${key}`);
  return RU.get(key).replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
};

const seats = () => [
  { id: "s1", actorId: "a1", userId: "u1", name: "Лира", img: "icons/lira.webp", offline: false },
  { id: "s2", actorId: "a2", userId: null, name: "Трактирщик", img: null, offline: false }
];
const view = (over = {}) => ({ role: "gm", me: null, phase: "lobby", settings: { diceCount: 5, cheating: true }, seats: seats(), ...over });
const button = (html, action) => html.match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>`))?.[0];

test("names and portraits, fallback icon, NPC tag", () => {
  const html = renderLobby(view(), {}, t);
  assert.match(html, /<img class="dt-av" src="icons\/lira.webp" alt=""><span class="dt-name">Лира</);
  assert.match(html, /dt-av-fallback"><i class="fa-solid fa-user"[^>]*><\/i><\/span><span class="dt-name">Трактирщик<\/span><span class="dt-tag">NPC/);
});

test("names are escaped", () => {
  const v = view();
  v.seats[0].name = "<b>x</b>";
  assert.doesNotMatch(renderLobby(v, {}, t), /<b>x<\/b>/);
});

test("GM controls: order, remove, NPC list, dice, cheating, start", () => {
  const html = renderLobby(view(), { npcOptions: [{ id: "a9", name: "Стражник" }] }, t);
  assert.match(button(html, "seat-up"), /data-seat="s1"[^>]*disabled/);
  assert.match(html, /data-action="seat-down" data-seat="s1"/);
  assert.match(button(html, "seat-remove"), /data-seat="s1"/);
  assert.match(html, /<option value="a9">Стражник<\/option>/);
  assert.match(html, /name="diceCount"[^>]*value="5"/);
  assert.match(html, /name="cheating" checked/);
  assert.doesNotMatch(button(html, "start"), /disabled/);
  assert.match(html, /Перетащите актёра/);
  assert.equal(button(html, "sit"), undefined);
});

test("Start disabled with fewer than two seats; empty table message", () => {
  const one = renderLobby(view({ seats: seats().slice(0, 1) }), {}, t);
  assert.match(button(one, "start"), /disabled/);
  assert.match(one, /Нужно минимум два места/);
  const empty = renderLobby(view({ seats: [] }), {}, t);
  assert.match(empty, /За столом пока никого/);
  assert.match(button(empty, "start"), /disabled/);
});

test("player: no GM controls; sit with one, several or no characters", () => {
  const p = view({ role: "spectator" });
  const one = renderLobby(p, { myCharacters: [{ id: "a5", name: "Ейра" }] }, t);
  for (const a of ["seat-up", "seat-remove", "add-npc", "start"]) assert.equal(button(one, a), undefined, a);
  assert.doesNotMatch(one, /name="diceCount"/);
  assert.match(button(one, "sit"), /data-actor="a5"/);

  const many = renderLobby(p, { myCharacters: [{ id: "a5", name: "Ейра" }, { id: "a6", name: "Бран" }] }, t);
  assert.match(many, /<select name="character"><option value="a5">Ейра<\/option><option value="a6">Бран/);
  assert.doesNotMatch(button(many, "sit"), /data-actor|disabled/);

  const none = renderLobby(p, { myCharacters: [] }, t);
  assert.match(button(none, "sit"), /disabled/);
  assert.match(none, /нужен ваш персонаж/);
});

test("seated player sees a waiting note instead of the sit button", () => {
  const html = renderLobby(view({ role: "player", me: "s1" }), {}, t);
  assert.equal(button(html, "sit"), undefined);
  assert.match(html, /Вы за столом/);
  assert.match(html, /class="dt-lseat dt-me" data-seat="s1"/);
});

test("NPC and character choices survive a redraw via ui.npcId / ui.characterId", () => {
  const npcs = [{ id: "a8", name: "Стражник" }, { id: "a9", name: "Повар" }];
  assert.match(renderLobby(view(), { npcOptions: npcs, npcId: "a9" }, t), /<option value="a9" selected>Повар/);
  assert.doesNotMatch(renderLobby(view(), { npcOptions: npcs }, t).match(/<select name="npc".*?<\/select>/)[0], /selected/);
  const chars = [{ id: "a5", name: "Ейра" }, { id: "a6", name: "Тим" }];
  const html = renderLobby(view({ role: "spectator" }), { myCharacters: chars, characterId: "a6" }, t);
  assert.match(html, /<option value="a6" selected>Тим/);
  assert.doesNotMatch(html, /<option value="a5" selected/);
});

test("GM assigns the controlling user: select per seat, NPC option, current or pending choice selected", () => {
  const users = [{ id: "u1", name: "Аня" }, { id: "u2", name: "Боря" }];
  const sel = (html, id) => html.match(new RegExp(`<select name="assign" data-seat="${id}"[^>]*>.*?</select>`))?.[0];
  const html = renderLobby(view(), { users }, t);
  assert.match(sel(html, "s1"), /<option value="u1" selected>Аня/);
  assert.match(sel(html, "s2"), /<option value="" selected>— NPC \(Мастер\) —/);
  assert.match(sel(html, "s2"), /<option value="u2">Боря/);
  const pending = renderLobby(view(), { users, assign: { s2: "u2" } }, t);
  assert.match(sel(pending, "s2"), /<option value="u2" selected>Боря/);
  assert.doesNotMatch(sel(pending, "s2"), /<option value="" selected/);
  assert.equal(sel(renderLobby(view({ role: "spectator" }), { users }, t), "s1"), undefined);
  // controller not in the list is still shown as selected
  assert.match(sel(renderLobby(view(), { users: [] }, t), "s1"), /<option value="u1" selected>u1/);
});

test("GM: allow spectators checkbox reflects settings; players do not see it", () => {
  assert.match(renderLobby(view(), {}, t), /<input type="checkbox" name="allowSpectators">\s*Разрешить зрителей/);
  assert.match(renderLobby(view({ settings: { diceCount: 5, cheating: true, allowSpectators: true } }), {}, t), /name="allowSpectators" checked/);
  assert.doesNotMatch(renderLobby(view({ role: "spectator" }), { myCharacters: [] }, t), /allowSpectators/);
});
