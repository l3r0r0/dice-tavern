import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderTable, canBid, cheatError } from "../scripts/ui/render.mjs";

const flat = (o, p = "") => Object.entries(o).flatMap(([k, v]) =>
  v && typeof v === "object" ? flat(v, `${p}${k}.`) : [[`${p}${k}`, v]]);
const RU = new Map(flat(JSON.parse(readFileSync(new URL("../lang/ru.json", import.meta.url), "utf8"))));
// Stub of game.i18n.format: fails on any key missing from the lang file.
const t = (key, params = {}) => {
  assert.ok(RU.has(key), `missing lang key ${key}`);
  return RU.get(key).replace(/\{(\w+)\}/g, (m, k) => (k in params ? String(params[k]) : m));
};

const seats = () => [
  { id: "s1", name: "Лира", img: "icons/lira.webp", n: 5, out: false, offline: false, dice: [6, 6, 6, 6, 6] },
  { id: "s2", name: "Торвальд", img: "icons/torv.webp", n: 4, out: false, offline: true, dice: [3, 3, 3, 3] },
  { id: "s3", name: "Ейра", img: "", n: 0, out: true, offline: false, dice: [] },
  { id: "s4", name: "Трактирщик", img: null, n: 3, out: false, offline: false, dice: [5, 5, 5] }
];
const base = (over = {}) => ({
  role: "player", me: "s1", phase: "bidding", round: 1, turn: "s1", bid: null, reveal: null, winnerId: null,
  settings: { diceCount: 5, cheating: true }, seats: seats(), peeked: [], cards: [], log: [], ...over
});
const NOW = 1000;
const render = (view, ui = {}) => renderTable(view, { now: NOW, ...ui }, t);

// HTML of one seat block.
const seatHtml = (html, id) => {
  const i = html.indexOf(`data-seat="${id}"`);
  assert.ok(i > 0, `seat ${id} not rendered`);
  const ends = [html.indexOf(`class="dt-seat`, i), html.indexOf(`class="dt-bar"`, i)].filter(n => n > 0);
  const j = ends.length ? Math.min(...ends) : -1;
  return html.slice(i, j < 0 ? undefined : j);
};
const dieValues = h => [...h.matchAll(/class="dt-die[^"]*"[^>]*data-v="(\d)"/g)].map(m => +m[1]);
const button = (html, action) => html.match(new RegExp(`<button[^>]*data-action="${action}"[^>]*>`))?.[0];

test("(a) player before reveal: no values of other dice, even if the view leaks them or they are null", () => {
  const leaked = base();
  const clean = base({ seats: seats().map(s => (s.id === "s1" ? s : { ...s, dice: s.id === "s2" ? null : undefined })) });
  for (const v of [leaked, clean]) {
    const html = render(v);
    assert.deepEqual(dieValues(seatHtml(html, "s1")), [6, 6, 6, 6, 6]);
    for (const id of ["s2", "s3", "s4"]) assert.deepEqual(dieValues(seatHtml(html, id)), [], id);
    assert.match(seatHtml(html, "s2"), /dt-cup/);
    assert.match(seatHtml(html, "s2"), /dt-cnt">4</);
  }
});

test("(a) after reveal everyone's dice are shown and matches are highlighted", () => {
  const html = render(base({ phase: "revealed", turn: null, bid: { seatId: "s4", count: 4, face: 3 },
    reveal: { face: 3, found: 4, need: 4, challengerId: "s1", bidderId: "s4", loserId: "s1" } }));
  assert.deepEqual(dieValues(seatHtml(html, "s2")), [3, 3, 3, 3]);
  assert.equal((seatHtml(html, "s2").match(/dt-hit/g) || []).length, 4);
  assert.match(html, /dt-up/);
});

test("(b) names and portraits of all seats, fallback icon when img is empty", () => {
  const html = render(base());
  for (const s of seats()) assert.match(seatHtml(html, s.id), new RegExp(`dt-name">${s.name}<`));
  assert.match(seatHtml(html, "s1"), /<img class="dt-av" src="icons\/lira.webp"/);
  assert.match(seatHtml(html, "s2"), /<img class="dt-av" src="icons\/torv.webp"/);
  for (const id of ["s3", "s4"]) {
    assert.match(seatHtml(html, id), /dt-av-fallback/);
    assert.doesNotMatch(seatHtml(html, id), /<img/);
  }
});

test("(b) names and image paths are escaped", () => {
  const v = base();
  v.seats[1] = { ...v.seats[1], name: `<script>x</script>`, img: `a" onerror="x` };
  const html = render(v);
  assert.doesNotMatch(html, /<script>/);
  assert.doesNotMatch(html, /" onerror=/);
});

test("(c) turn highlight, out and offline marks", () => {
  const html = render(base({ turn: "s4" }));
  assert.match(html, /class="dt-seat dt-turn" data-seat="s4"/);
  assert.doesNotMatch(html, /dt-turn" data-seat="s1"/);
  const out = seatHtml(html, "s3");
  assert.match(html, /class="dt-seat dt-out" data-seat="s3"/);
  assert.doesNotMatch(out, /dt-cup/);
  assert.match(out, /выбыл/);
  assert.match(html, /dt-offline" data-seat="s2"/);
  assert.match(seatHtml(html, "s2"), /не в сети/);
});

test("(d) cheat tab and others' dice only for the GM", () => {
  const card = { id: "c1", round: 1, kind: "swap", seatId: "s1", dieIndex: 0, before: 2, after: 6, skill: "slt", roll: 12,
    passives: { s2: 10, s4: 15 }, likely: true, resolution: null };
  const player = render(base({ cards: [card] }), { asideOpen: true, tab: "cheat" });
  assert.doesNotMatch(player, /data-tab="cheat"/);
  assert.doesNotMatch(player, /dt-card/);
  assert.doesNotMatch(player, /Мастеру:/);
  assert.match(player, /dt-rules/);

  const gm = render(base({ role: "gm", me: null, cards: [card] }), { asideOpen: true, tab: "cheat" });
  assert.match(gm, /data-tab="cheat"/);
  assert.match(gm, /data-action="resolve" data-card="c1" data-caught="true"/);
  assert.match(gm, /Вероятно заметили/);
  assert.match(gm, /Ловкость рук/);
  assert.deepEqual(dieValues(seatHtml(gm, "s2")), [3, 3, 3, 3]);
  assert.deepEqual(dieValues(seatHtml(gm, "s4")), [5, 5, 5]);
  assert.match(seatHtml(gm, "s2"), /dt-xray/);

  const gmRules = render(base({ role: "gm", me: null }), { asideOpen: true, tab: "rules" });
  assert.match(gmRules, /dt-gmnote/);
});

test("(e) invalid bid: Bid disabled with a hint", () => {
  const v = base({ bid: { seatId: "s4", count: 3, face: 4 } });
  for (const [c, f] of [[3, 4], [3, 2], [2, 6]]) {
    const html = render(v, { selCount: c, selFace: f });
    assert.match(button(html, "bid"), /disabled/, `${c}x${f}`);
    assert.match(html, /Нужно больше костей или значение выше/);
  }
  const ok = render(v, { selCount: 3, selFace: 5 });
  assert.doesNotMatch(button(ok, "bid"), /disabled/);
  assert.match(button(ok, "bid"), /data-count="3" data-face="5"/);
  assert.doesNotMatch(button(ok, "challenge"), /disabled/);
  assert.equal(canBid(v, 13, 6), false); // 12 dice on the table
  assert.equal(canBid(v, 12, 1), true);
});

test("(e) not my turn: all action buttons disabled, hint names who plays", () => {
  const html = render(base({ turn: "s2", bid: { seatId: "s1", count: 2, face: 3 } }), { selCount: 5, selFace: 6 });
  assert.match(button(html, "bid"), /disabled/);
  assert.match(button(html, "challenge"), /disabled/);
  assert.match(button(html, "count-inc"), /disabled/);
  assert.match(html, /Ходит Торвальд…/);
});

test("no bid yet: challenge disabled on my turn", () => {
  const html = render(base(), { selCount: 1, selFace: 2 });
  assert.doesNotMatch(button(html, "bid"), /disabled/);
  assert.match(button(html, "challenge"), /disabled/);
});

test("cheat buttons only for a seated player with cheating enabled", () => {
  assert.match(render(base()), /data-action="cheat-mode" data-mode="peek"/);
  assert.doesNotMatch(render(base({ settings: { diceCount: 5, cheating: false } })), /cheat-mode/);
  assert.doesNotMatch(render(base({ role: "gm", me: null })), /cheat-mode/);
  assert.doesNotMatch(render(base({ role: "spectator", me: null })), /cheat-mode/);
  const peek = render(base(), { cheatMode: "peek" });
  assert.match(seatHtml(peek, "s2"), /data-action="peek" data-target="s2"/);
  assert.doesNotMatch(seatHtml(peek, "s3"), /data-action="peek"/);
  const swap = render(base(), { cheatMode: "swap" });
  assert.equal((seatHtml(swap, "s1").match(/data-action="swap"/g) || []).length, 5);
});

test("spectator sees no dice before reveal", () => {
  const html = render(base({ role: "spectator", me: null }));
  for (const s of seats()) assert.deepEqual(dieValues(seatHtml(html, s.id)), [], s.id);
});

test("winner with name and portrait; GM gets play again / close", () => {
  const v = base({ phase: "over", turn: null, winnerId: "s2" });
  const html = render(v);
  assert.match(html, /dt-winner"><img class="dt-av" src="icons\/torv.webp" alt="">Торвальд/);
  assert.doesNotMatch(html, /play-again/);
  assert.match(render({ ...v, role: "gm", me: null }), /data-action="play-again"/);
});

test("animations follow ui timestamps and are off with reducedMotion", () => {
  const ui = { rollUntil: NOW + 500, bidUntil: NOW + 500 };
  const v = base({ bid: { seatId: "s4", count: 2, face: 2 } });
  const on = render(v, ui);
  assert.match(on, /dt-tumble/);
  assert.match(on, /dt-shake/);
  assert.match(on, /dt-pop/);
  const off = render(v, { ...ui, reducedMotion: true });
  assert.match(off, /class="dt-root dt-reduced"/);
  assert.doesNotMatch(off, /dt-tumble|dt-shake|dt-pop/);
  assert.doesNotMatch(render(v, { rollUntil: NOW - 1 }), /dt-tumble/);
  const shout = render(base({ phase: "revealed", reveal: { face: 2, found: 1, need: 2, challengerId: "s2", bidderId: "s4", loserId: "s4" } }), { shoutUntil: NOW + 1 });
  assert.match(shout, /dt-shout">Не верю!<small>Торвальд/);
});

test("log line shows the newest entry, full log on demand", () => {
  const log = [{ id: 1, kind: "x", public: true, key: "DICE_TAVERN.Plate.BidBy", params: { name: "A" } },
    { id: 2, kind: "x", public: true, key: "DICE_TAVERN.Plate.BidBy", params: { name: "B" } }];
  const html = render(base({ log }));
  assert.match(html, /data-action="toggle-log"[^>]*>B ставит</);
  assert.doesNotMatch(html, /dt-logfull/);
  assert.match(render(base({ log }), { logOpen: true }), /dt-logfull"><div>B ставит<\/div><div>A ставит/);
});

test("engine log entries: every kind has a lang string and seat ids become names", async () => {
  const { createTable, applyAction } = await import("../scripts/engine.mjs");
  const gm = "gm";
  let s = createTable({ gmUserId: gm });
  const step = (a, userId = gm, rng = () => 0.99) => { const r = applyAction(s, a, { userId, rng }); assert.equal(r.error, undefined, a.type); s = r.state; };
  step({ type: "addSeat", actorId: "a1", name: "Лира" });
  step({ type: "addSeat", actorId: "a2", name: "Торвальд" });
  step({ type: "start" });
  step({ type: "playAs", seatId: s.seats[0].id, action: { type: "cheat", kind: "peek", targetId: s.seats[1].id, roll: 5, passives: {} } });
  step({ type: "resolveCard", cardId: s.cards[0].id, caught: false });
  step({ type: "playAs", seatId: s.seats[0].id, action: { type: "cheat", kind: "swap", dieIndex: 0, roll: 5, passives: {} } });
  step({ type: "resolveCard", cardId: s.cards[1].id, caught: true, penalty: "loseDie" });
  step({ type: "playAs", seatId: s.seats[0].id, action: { type: "bid", count: 9, face: 6 } });
  step({ type: "playAs", seatId: s.seats[1].id, action: { type: "challenge" } });
  const kinds = new Set(s.log.map(e => e.kind));
  for (const k of ["round", "bid", "reveal", "cheat", "cheatUnnoticed", "caught"]) assert.ok(kinds.has(k), k);

  const view = { ...base({ role: "gm", me: null }), seats: s.seats.map(x => ({ ...x })), log: s.log };
  const html = render(view, { logOpen: true }).split('class="dt-logfull"')[1];
  assert.doesNotMatch(html, /DICE_TAVERN\.|\{\w+\}|s\d+\b/);
  assert.match(html, /Лира: «9 × 6»/);
  assert.match(html, /Торвальд: «Не верю!» Под стаканами \d+ × 6 \(нужно 9\) — Торвальд теряет кость/);
  assert.match(html, /Мастер: Лира пойман \(Подменить кость\) → Потеря кости/);
  assert.match(html, /Мастер: Лира — не заметили/);
  // out / winner strings exist and take a name
  for (const k of ["out", "winner"]) assert.match(t(`DICE_TAVERN.Log.${k}`, { name: "X" }), /X/);
});

test("expelled seat stays visible: dimmed, name and portrait kept", () => {
  const v = base();
  v.seats[1] = { ...v.seats[1], n: 0, out: true, expelled: true, dice: [] };
  const h = seatHtml(render(v), "s2");
  assert.match(h, /dt-name">Торвальд</);
  assert.match(h, /<img class="dt-av" src="icons\/torv.webp"/);
  assert.match(h, /выгнан/);
  assert.doesNotMatch(h, /dt-cup/);
});

test("GM acts only for seats nobody else controls; log hidden on request", () => {
  const v = base({ role: "gm", me: null, bid: { seatId: "s4", count: 1, face: 2 } });
  v.seats = v.seats.map(s => ({ ...s, userId: s.id === "s1" ? "u1" : s.id === "s2" ? "u2" : null }));
  assert.match(button(render({ ...v, turn: "s1" }), "challenge"), /disabled/);    // online player
  assert.doesNotMatch(button(render({ ...v, turn: "s2" }), "challenge"), /disabled/); // offline player
  assert.doesNotMatch(button(render({ ...v, turn: "s4" }), "challenge"), /disabled/); // NPC
  assert.doesNotMatch(render(base(), { hideLog: true }), /dt-logline/);
});

test("penalty choice survives a redraw: the option stored in ui.penalty is selected", () => {
  const card = id => ({ id, round: 1, kind: "peek", seatId: "s1", targetId: "s2", skill: "prc", roll: 9, passives: {}, likely: false, resolution: null });
  const html = render(base({ role: "gm", me: null, cards: [card("c1"), card("c2")] }), { asideOpen: true, tab: "cheat", penalty: { c2: "expel" } });
  const select = id => html.match(new RegExp(`<select name="penalty" data-card="${id}">.*?</select>`))[0];
  assert.match(select("c2"), /<option value="expel" selected>/);
  assert.equal((select("c2").match(/selected/g) || []).length, 1);
  assert.doesNotMatch(select("c1"), /selected/);
});

test("peek card for the GM: who, whose die and its value, show/hide buttons apart from caught/not caught", () => {
  const card = (over = {}) => ({ id: "c1", round: 1, kind: "peek", seatId: "s1", targetId: "s2", dieIndex: 2, value: 3, shown: null,
    skill: "prc", roll: 9, passives: { s2: 12 }, likely: true, resolution: null, ...over });
  const gm = c => render(base({ role: "gm", me: null, cards: [c] }), { asideOpen: true, tab: "cheat" });
  const html = gm(card());
  assert.match(html, /Лира заглядывает под стакан: Торвальд/);
  assert.match(html, /Кость №3: 3/);
  assert.match(html, /Внимательность/);
  assert.match(html, /Торвальд 12/);
  assert.match(html, /Вероятно заметили/);
  assert.match(html, /data-action="reveal-peek" data-card="c1" data-show="true">Показать значение</);
  assert.match(html, /data-action="reveal-peek" data-card="c1" data-show="false">Не показывать</);
  assert.match(html, /data-action="resolve" data-card="c1" data-caught="true"/);
  // caught already decided: the show buttons stay, the card is not dimmed
  const caught = gm(card({ resolution: { caught: true, penalty: "warn" } }));
  assert.match(caught, /data-action="reveal-peek"/);
  assert.doesNotMatch(caught, /data-action="resolve"/);
  assert.doesNotMatch(caught, /dt-card dt-done/);
  // shown / not shown / stale: no buttons, a note instead
  assert.match(gm(card({ shown: true })), /Значение показано игроку/);
  assert.match(gm(card({ shown: false })), /Значение не показано/);
  const stale = gm(card({ round: 0, stale: true }));
  assert.doesNotMatch(stale, /data-action="reveal-peek"/);
  assert.match(stale, /Значение не показано/);
  // swap cards have no show buttons
  assert.doesNotMatch(gm({ ...card(), kind: "swap", before: 2, after: 5 }), /reveal-peek/);
});

test("cheater's own status on the target seat: GM decides, value, or nothing seen; none after the reveal", () => {
  const status = peeked => seatHtml(render(base({ peeked })), "s2");
  assert.match(status([{ targetId: "s2", status: "pending" }]), /Мастер решает…/);
  assert.doesNotMatch(status([{ targetId: "s2", status: "pending" }]), /dt-seen/);
  assert.match(status([{ targetId: "s2", status: "hidden" }]), /Ничего не разглядел/);
  const shown = status([{ targetId: "s2", status: "shown", value: 4 }]);
  assert.match(shown, /dt-seen/);
  assert.doesNotMatch(shown, /Мастер решает/);
  assert.doesNotMatch(seatHtml(render(base({ peeked: [{ targetId: "s2", status: "pending" }] })), "s4"), /Мастер решает/);
  assert.doesNotMatch(render(base({ phase: "revealed", reveal: { face: 2, found: 0, need: 1 }, peeked: [{ targetId: "s2", status: "pending" }] })), /Мастер решает/);
});

test("peek status sits under the tray, wraps and repeats itself in a tooltip", () => {
  const s2 = seatHtml(render(base({ peeked: [{ targetId: "s2", status: "pending" }] })), "s2");
  const tray = s2.match(/<div class="dt-tray">[\s\S]*?<\/div>(?=<div class="dt-peekst)/)?.[0];
  assert.ok(tray, "status follows the tray");
  assert.doesNotMatch(tray, /Мастер решает/);
  assert.match(s2, /<div class="dt-peekst dt-peek-pending" title="Мастер решает…"><i class="fa-solid fa-hourglass-half" aria-hidden="true"><\/i> Мастер решает…<\/div>/);
  assert.match(seatHtml(render(base({ peeked: [{ targetId: "s2", status: "hidden" }] })), "s2"), /dt-peek-hidden" title="Ничего не разглядел"><i class="fa-solid fa-eye-slash"/);
});

test("table content lives in one scalable stage; seats keep their ellipse positions (7 seats)", () => {
  const names = ["Лоренц", "Джек Блэк", "Карион", "Араниель", "Атара", "Ленхерроу", "Корин"];
  const seven = names.map((name, i) => ({ id: `p${i}`, name, img: "", n: 5, out: false, offline: false, dice: [1, 2, 3, 4, 5] }));
  const html = render(base({ me: "p0", turn: "p0", seats: seven }));
  assert.match(html, /<div class="dt-table"><div class="dt-stage"><div class="dt-mat"><\/div>/);
  const stage = html.slice(html.indexOf('class="dt-stage"'), html.indexOf('class="dt-bar"'));
  for (const n of names) assert.ok(stage.includes(n), n);
  assert.match(seatHtml(html, "p0"), /style="left:50\.00%;top:86\.00%"/);
  assert.match(seatHtml(html, "p1"), /style="left:21\.07%;top:72\.45%"/);
});

test("cheatError: client-side check before the skill dialog", () => {
  assert.equal(cheatError(base(), { kind: "peek", targetId: "s2" }), null);
  assert.equal(cheatError(base(), { kind: "swap", dieIndex: 4 }), null);
  assert.equal(cheatError(base(), { kind: "swap", dieIndex: 5 }), "bad-die");
  assert.equal(cheatError(base(), { kind: "peek", targetId: "s1" }), "bad-target");
  assert.equal(cheatError(base(), { kind: "peek", targetId: "s3" }), "bad-target"); // out
  assert.equal(cheatError(base(), { kind: "peek", targetId: "zz" }), "bad-target");
  assert.equal(cheatError(base(), { kind: "juggle" }), "bad-cheat");
  assert.equal(cheatError(base({ settings: { cheating: false } }), { kind: "swap", dieIndex: 0 }), "cheating-disabled");
  assert.equal(cheatError(base({ phase: "revealed" }), { kind: "swap", dieIndex: 0 }), "not-bidding");
  assert.equal(cheatError(base({ role: "spectator", me: null }), { kind: "swap", dieIndex: 0 }), "not-seated");
  assert.equal(cheatError(base({ me: "s3" }), { kind: "swap", dieIndex: 0 }), "seat-out");
});
