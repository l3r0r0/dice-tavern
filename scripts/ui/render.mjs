// Pure rendering of the table window from a view (projection). No DOM, no Foundry.
// Interaction is exposed only through data-action attributes for delegated handlers.
import { die, cup } from "./svg.mjs";

const FACES = [1, 2, 3, 4, 5, 6];

const KIND = { peek: "DICE_TAVERN.Card.Kind.peek", swap: "DICE_TAVERN.Card.Kind.swap" };
const SKILL = { prc: "DICE_TAVERN.Skill.prc", slt: "DICE_TAVERN.Skill.slt" };
// Codes are the engine's PENALTIES.
export const PENALTY = {
  loseDie: "DICE_TAVERN.Penalty.loseDie",
  rejectBid: "DICE_TAVERN.Penalty.rejectBid",
  expel: "DICE_TAVERN.Penalty.expel",
  warn: "DICE_TAVERN.Penalty.warn"
};
// Seat ids in log params become seat names under these param names.
const LOG_NAMES = { seatId: "name", loserId: "loser", bidderId: "bidder", challengerId: "challenger", targetId: "target" };

const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ESC[c]);

/** Bold/italic markers from lang strings (**b**, *i*) to markup. Lang files are trusted. */
const md = s => String(s).replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/\*(.+?)\*/g, "<i>$1</i>");

export const totalDice = view => (view.seats || []).reduce((a, s) => a + (s.out ? 0 : s.n || 0), 0);

/** Same rule as the engine: more dice, or as many with a higher face; never more than on the table. */
export function canBid(view, count, face) {
  if (!Number.isInteger(count) || !Number.isInteger(face) || face < 1 || face > 6) return false;
  if (count < 1 || count > totalDice(view)) return false;
  const b = view.bid;
  return !b || count > b.count || (count === b.count && face > b.face);
}

/**
 * Client-side check of a cheat against the player's own view, before the skill dialog opens.
 * Returns the engine's error code or null. The host checks again; this only spares a pointless dialog.
 */
export function cheatError(view, a) {
  const seats = view?.seats || [];
  const me = seats.find(s => s.id === view?.me);
  if (!view?.settings?.cheating) return "cheating-disabled";
  if (view.phase !== "bidding") return "not-bidding";
  if (view.role !== "player" || !me) return "not-seated";
  if (me.out) return "seat-out";
  if (a?.kind === "peek") {
    const t = seats.find(s => s.id === a.targetId);
    return !t || t.out || !(t.n > 0) || t.id === me.id ? "bad-target" : null;
  }
  if (a?.kind === "swap") return Number.isInteger(a.dieIndex) && a.dieIndex >= 0 && a.dieIndex < me.n ? null : "bad-die";
  return "bad-cheat";
}

/**
 * @param {object} view projection from viewFor()
 * @param {object} ui local interface state, never sent over the network
 * @param {(key: string, params?: object) => string} t localization
 * @returns {string} window HTML
 */
export function renderTable(view, ui = {}, t = k => k) {
  const now = ui.now ?? Date.now();
  const live = k => !ui.reducedMotion && (ui[k] || 0) > now;
  // Dynamic values are escaped before they reach the lang template.
  const tx = (key, params) => t(key, params && Object.fromEntries(Object.entries(params).map(([k, v]) => [k, esc(v)])));

  const seats = view.seats || [];
  const byId = id => seats.find(s => s.id === id);
  const nameOf = id => byId(id)?.name ?? "?";
  const gm = view.role === "gm";
  const player = view.role === "player";
  const mine = view.me != null ? byId(view.me) : null;
  const revealed = view.phase === "revealed" || view.phase === "over";
  const bidding = view.phase === "bidding";
  const cheating = !!view.settings?.cheating && player && !!mine && !mine.out && bidding;
  const cheatMode = cheating ? ui.cheatMode : null;
  const tab = gm && ui.tab === "cheat" ? "cheat" : "rules";

  const portrait = (s, cls = "dt-av") => s?.img
    ? `<img class="${cls}" src="${esc(s.img)}" alt="">`
    : `<span class="${cls} dt-av-fallback"><i class="fa-solid fa-user" aria-hidden="true"></i></span>`;

  // --- seats around the table, own seat at the bottom, clockwise
  const start = Math.max(0, seats.findIndex(s => s.id === view.me));
  const seatHtml = seats.map((s, i) => {
    const pos = (i - start + seats.length) % seats.length;
    const a = (90 + pos * 360 / seats.length) * Math.PI / 180;
    const x = (50 + Math.cos(a) * 37).toFixed(2), y = (50 + Math.sin(a) * 36).toFixed(2);
    const isMe = s.id === view.me;
    const active = !s.out && (s.n || 0) > 0;
    const turn = bidding && view.turn === s.id;
    const sz = isMe ? 36 : 22;
    // Other players' dice are shown only to the GM or after the reveal, whatever the view carries.
    const showDice = Array.isArray(s.dice) && active && (isMe || gm || revealed);

    let tray = "";
    if (showDice) {
      s.dice.slice(0, s.n).forEach((v, k) => {
        let c = revealed && v === view.reveal?.face ? "dt-hit" : "";
        let delay = 0;
        if (live("rollUntil")) { c += " dt-tumble"; delay = k * 85 + pos * 40; }
        else if (revealed && !isMe && live("revealUntil")) { c += " dt-drop"; delay = k * 70 + pos * 40; }
        else if (isMe && live("swapUntil") && k === ui.swapIndex) c += " dt-tumble";
        let attrs = "";
        if (isMe && cheatMode === "swap") { c += " dt-pick"; attrs = `data-action="swap" data-index="${k}"`; }
        tray += die(v, sz, c.trim(), attrs, delay);
      });
    } else if (active) {
      for (let k = 0; k < s.n; k++) tray += `<span class="dt-slot" style="width:${sz * 0.5}px"></span>`;
    }

    let cupHtml = "";
    if (active && !isMe) {
      const pick = cheatMode === "peek";
      const cls = revealed ? "dt-up" : [gm ? "dt-xray" : "", pick ? "dt-pick" : "", live("rollUntil") ? "dt-shake" : ""].join(" ").trim();
      cupHtml = cup(cls, pick ? `data-action="peek" data-target="${esc(s.id)}"` : "");
    }
    // Only the cheater's view carries peeked: the value after the GM shows it (in the tray), otherwise a status under the tray.
    const peeks = revealed ? [] : (view.peeked || []).filter(p => p.targetId === s.id);
    const isShown = p => p.status === "shown" && p.value != null;
    const seen = peeks.filter(isShown).map(p => `<span class="dt-seen">${die(p.value, 18)}</span>`).join("");
    // The status wraps under the tray instead of widening it; the title repeats it in case it is still cut.
    const peekStatus = peeks.filter(p => !isShown(p)).map(p => {
      const hidden = p.status === "hidden";
      const text = tx(hidden ? "DICE_TAVERN.Peek.Nothing" : "DICE_TAVERN.Peek.Pending");
      return `<div class="dt-peekst dt-peek-${hidden ? "hidden" : "pending"}" title="${text}"><i class="fa-solid ${hidden ? "fa-eye-slash" : "fa-hourglass-half"}" aria-hidden="true"></i> ${text}</div>`;
    }).join("");
    const tags = (s.out ? `<span class="dt-tag">${tx(s.expelled ? "DICE_TAVERN.Seat.Expelled" : "DICE_TAVERN.Seat.Out")}</span>` : "")
      + (s.offline ? `<span class="dt-tag dt-tag-off">${tx("DICE_TAVERN.Seat.Offline")}</span>` : "");
    const gmTag = gm && (s.sleight != null || s.passive != null)
      ? `<div class="dt-gmtag">${tx("DICE_TAVERN.Seat.GmTag", { sleight: s.sleight ?? "—", passive: s.passive ?? "—" })}</div>` : "";
    const cls = ["dt-seat", isMe && "dt-me", turn && "dt-turn", s.out && "dt-out", s.offline && "dt-offline"].filter(Boolean).join(" ");
    return `<div class="${cls}" data-seat="${esc(s.id)}" style="left:${x}%;top:${y}%"><div class="dt-who">${portrait(s)}<span class="dt-name">${esc(s.name)}</span>${tags}</div>${gmTag}<div class="dt-tray">${tray}${cupHtml}${active ? `<span class="dt-cnt">${s.n}</span>` : ""}${seen}</div>${peekStatus}</div>`;
  }).join("");

  // --- bid plate in the centre
  const b = view.bid, R = view.reveal;
  let plate;
  if (view.phase === "over") {
    const w = byId(view.winnerId);
    plate = `<small>${tx("DICE_TAVERN.Plate.Winner")}</small><b class="dt-winner">${portrait(w)}${esc(w?.name ?? "")}</b>`;
  } else if (view.phase === "revealed" && R) {
    plate = `<small>${tx("DICE_TAVERN.Plate.Found", { count: R.need, face: R.face })}</small><b>${R.found} × ${die(R.face, 26)}</b>`;
  } else if (b) {
    plate = `<small>${tx("DICE_TAVERN.Plate.BidBy", { name: nameOf(b.seatId) })}</small><b>${b.count} × ${die(b.face, 26)}</b>`;
  } else if (bidding) {
    plate = `<small>${tx("DICE_TAVERN.Plate.NoBids")}</small><b class="dt-plate-turn">${tx("DICE_TAVERN.Plate.Turn", { name: nameOf(view.turn) })}</b>`;
  } else {
    plate = `<small>${tx("DICE_TAVERN.Plate.Lobby")}</small>`;
  }
  const fx = live("shoutUntil") && R
    ? `<div class="dt-shout">${tx("DICE_TAVERN.Shout")}<small>${esc(nameOf(R.challengerId))}</small></div>` : "";

  // --- action bar
  const total = totalDice(view);
  const count = Math.min(Math.max(1, ui.selCount ?? 1), Math.max(1, total));
  const face = FACES.includes(ui.selFace) ? ui.selFace : 2;
  // The GM plays only for seats nobody else controls: NPCs and offline players.
  const turnSeat = byId(view.turn);
  const gmCan = gm && !!turnSeat && (turnSeat.userId == null || !!turnSeat.offline);
  const canAct = bidding && view.turn != null && (gmCan || (player && view.turn === view.me && !!mine && !mine.out));
  const ok = canAct && canBid(view, count, face);
  const dis = on => (on ? "" : " disabled");
  let bar;
  if (view.phase === "revealed") {
    bar = `<span class="dt-hint">${tx("DICE_TAVERN.Bar.Revealed")}</span>`
      + (gm ? `<button type="button" class="dt-btn dt-pri" data-action="next-round">${tx("DICE_TAVERN.Bar.NextRound")}</button>` : "");
  } else if (view.phase === "over") {
    bar = `<span class="dt-hint"></span>`
      + (gm ? `<button type="button" class="dt-btn dt-pri" data-action="play-again">${tx("DICE_TAVERN.Bar.PlayAgain")}</button><button type="button" class="dt-btn dt-ghost" data-action="close-table">${tx("DICE_TAVERN.Bar.Close")}</button>` : "");
  } else if (!bidding) {
    bar = `<span class="dt-hint">${tx("DICE_TAVERN.Plate.Lobby")}</span>`;
  } else {
    let hint;
    if (cheatMode === "peek") hint = tx("DICE_TAVERN.Bar.HintPeek");
    else if (cheatMode === "swap") hint = tx("DICE_TAVERN.Bar.HintSwap");
    else if (!canAct) hint = view.turn == null ? "" : tx("DICE_TAVERN.Bar.HintTurn", { name: nameOf(view.turn) });
    else if (!ok) hint = tx("DICE_TAVERN.Bar.HintInvalid");
    else hint = gm ? tx("DICE_TAVERN.Bar.HintActAs", { name: nameOf(view.turn) }) : "";
    bar = `<div class="dt-step"><button type="button" data-action="count-dec" aria-label="${tx("DICE_TAVERN.Bar.Less")}"${dis(canAct && count > 1)}>−</button><b>${count}</b><button type="button" data-action="count-inc" aria-label="${tx("DICE_TAVERN.Bar.More")}"${dis(canAct && count < total)}>+</button></div>`
      + `<div class="dt-faces">${FACES.map(f => `<button type="button" class="${f === face ? "dt-on" : ""}" data-action="face" data-face="${f}"${dis(canAct)}>${die(f, 24)}</button>`).join("")}</div>`
      + `<button type="button" class="dt-btn dt-pri" data-action="bid" data-count="${count}" data-face="${face}"${dis(ok)}>${tx("DICE_TAVERN.Bar.Bid")}</button>`
      + `<button type="button" class="dt-btn dt-red" data-action="challenge"${dis(canAct && !!b)}>${tx("DICE_TAVERN.Bar.Challenge")}</button>`
      + `<span class="dt-hint">${hint}</span>`;
    if (cheating) {
      bar += cheatMode
        ? `<button type="button" class="dt-btn dt-ghost" data-action="cheat-cancel">${tx("DICE_TAVERN.Bar.Cancel")}</button>`
        : `<button type="button" class="dt-btn dt-ghost" data-action="cheat-mode" data-mode="peek" title="${tx("DICE_TAVERN.Bar.CheatPeek")}" aria-label="${tx("DICE_TAVERN.Bar.CheatPeek")}"><i class="fa-solid fa-eye" aria-hidden="true"></i></button>`
        + `<button type="button" class="dt-btn dt-ghost" data-action="cheat-mode" data-mode="swap" title="${tx("DICE_TAVERN.Bar.CheatSwap")}" aria-label="${tx("DICE_TAVERN.Bar.CheatSwap")}"><i class="fa-solid fa-hand" aria-hidden="true"></i></button>`;
    }
  }

  // --- log (chronological: the last entry is the newest)
  const logText = e => {
    const key = e.key ?? e.textKey ?? e["text-key"];
    if (!key) return esc(e.text);
    const p = { ...e.params };
    for (const [id, name] of Object.entries(LOG_NAMES)) if (id in p) p[name] = nameOf(p[id]);
    if (PENALTY[p.penalty]) p.penalty = t(PENALTY[p.penalty]);
    if (KIND[p.kind]) p.kind = t(KIND[p.kind]);
    return tx(key, p);
  };
  const log = view.log || [];
  const logLine = log.length ? logText(log[log.length - 1]) : tx("DICE_TAVERN.Log.Empty");
  const logFull = ui.logOpen ? `<div class="dt-logfull">${log.slice().reverse().map(e => `<div>${logText(e)}</div>`).join("")}</div>` : "";

  // --- aside: rules and (GM only) cheat cards
  let aside = "";
  if (ui.asideOpen) {
    const tabs = `<div class="dt-tabs"><button type="button" class="${tab === "rules" ? "dt-on" : ""}" data-action="aside-tab" data-tab="rules">${tx("DICE_TAVERN.Tabs.Rules")}</button>`
      + (gm ? `<button type="button" class="${tab === "cheat" ? "dt-on" : ""}" data-action="aside-tab" data-tab="cheat">${tx("DICE_TAVERN.Tabs.Cheat")}</button>` : "") + `</div>`;
    const pane = tab === "cheat" ? `<div class="dt-pane dt-cards">${renderCards(view, tx, byId, portrait, ui)}</div>` : `<div class="dt-pane dt-rules">${renderRules(view, t)}</div>`;
    aside = `<aside class="dt-aside">${tabs}${pane}</aside>`;
  }

  const rootCls = ["dt-root", ui.asideOpen && "dt-aside-open", ui.reducedMotion && "dt-reduced", gm && "dt-gm"].filter(Boolean).join(" ");
  return `<div class="${rootCls}"><div class="dt-main">`
    // The stage keeps the 600×350 layout; the window scales it as a whole (--dt-s), so the round table and seat ellipse keep their shape.
    + `<div class="dt-table"><div class="dt-stage"><div class="dt-mat"></div><div class="dt-plate"><div class="${live("bidUntil") ? "dt-pop" : ""}">${plate}</div></div><div class="dt-fx">${fx}</div>${seatHtml}</div></div>`
    + `<div class="dt-bar">${bar}</div>`
    + (ui.hideLog ? "" : `${logFull}<div class="dt-logline" data-action="toggle-log" role="button" tabindex="0">${logLine}</div>`)
    + `</div>${aside}</div>`;
}

function renderCards(view, tx, byId, portrait, ui = {}) {
  const cards = view.cards || [];
  if (!cards.length) return `<div class="dt-gmtag dt-empty">${tx("DICE_TAVERN.Card.Empty")}</div>`;
  const nameOf = id => byId(id)?.name ?? "?";
  return cards.map(c => {
    const who = byId(c.seatId);
    const text = c.kind === "swap"
      ? tx("DICE_TAVERN.Card.SwapText", { name: nameOf(c.seatId), index: (c.dieIndex ?? 0) + 1, before: c.before ?? "?", after: c.after ?? "?" })
      : tx("DICE_TAVERN.Card.PeekText", { name: nameOf(c.seatId), target: nameOf(c.targetId) })
        + `<div>${tx("DICE_TAVERN.Card.PeekDie", { index: (c.dieIndex ?? 0) + 1, value: c.value ?? "?" })}</div>`;
    // Showing the value is decided apart from "caught / not caught": either order, once, only in the card's round.
    let show = "";
    if (c.kind === "peek") {
      const current = !c.stale && c.round === view.round;
      show = c.shown === true ? `<div><i>${tx("DICE_TAVERN.Card.Shown")}</i></div>`
        : c.shown === false || !current ? `<div><i>${tx("DICE_TAVERN.Card.NotShown")}</i></div>`
        : `<div class="dt-row"><button type="button" class="dt-btn dt-pri" data-action="reveal-peek" data-card="${esc(c.id)}" data-show="true">${tx("DICE_TAVERN.Card.Show")}</button>`
          + `<button type="button" class="dt-btn" data-action="reveal-peek" data-card="${esc(c.id)}" data-show="false">${tx("DICE_TAVERN.Card.Hide")}</button></div>`;
    }
    const skill = SKILL[c.skill] ? tx(SKILL[c.skill]) : esc(c.skill);
    const passives = Object.entries(c.passives || {}).map(([id, n]) => `${esc(nameOf(id))} ${esc(n)}`).join(", ");
    const stale = c.round != null && c.round !== view.round ? `<span class="dt-tag">${tx("DICE_TAVERN.Card.Stale")}</span>` : "";
    const res = c.resolution;
    const tail = res
      ? `<div><i>${res.caught ? tx("DICE_TAVERN.Card.ResultCaught", { penalty: PENALTY[res.penalty] ? tx(PENALTY[res.penalty]) : res.penalty }) : tx("DICE_TAVERN.Card.ResultMissed")}</i></div>`
      : `<div class="dt-row"><select name="penalty" data-card="${esc(c.id)}">${Object.entries(PENALTY).map(([v, k]) => `<option value="${v}"${ui.penalty?.[c.id] === v ? " selected" : ""}>${tx(k)}</option>`).join("")}</select>`
        + `<button type="button" class="dt-btn dt-red" data-action="resolve" data-card="${esc(c.id)}" data-caught="true">${tx("DICE_TAVERN.Card.Caught")}</button>`
        + `<button type="button" class="dt-btn" data-action="resolve" data-card="${esc(c.id)}" data-caught="false">${tx("DICE_TAVERN.Card.NotCaught")}</button></div>`;
    const done = res && !show.includes("reveal-peek");
    return `<div class="dt-card${done ? " dt-done" : ""}" data-card="${esc(c.id)}"><div class="dt-who">${portrait(who)}<b>${tx(KIND[c.kind] ?? KIND.peek)}</b>${stale}</div>`
      + `<div>${text}</div><div>${md(tx("DICE_TAVERN.Card.Roll", { skill, roll: c.roll ?? "?" }))}</div>`
      + `<div class="dt-gmtag">${tx("DICE_TAVERN.Card.Passives", { list: passives || "—" })}</div>`
      + `<div class="dt-warn">${tx(c.likely ? "DICE_TAVERN.Card.Likely" : "DICE_TAVERN.Card.Unlikely")}</div>${show}${tail}</div>`;
  }).join("");
}

function renderRules(view, t) {
  const r = (key, params) => md(t(key, params));
  const ex = (c, f) => `${c}×${die(f, 16)}`;
  let h = `<h5>${r("DICE_TAVERN.Rules.Goal.H")}</h5><p>${r("DICE_TAVERN.Rules.Goal.P", { count: view.settings?.diceCount ?? 5 })}</p>`
    + `<h5>${r("DICE_TAVERN.Rules.Round.H")}</h5><ol><li>${r("DICE_TAVERN.Rules.Round.L1")}</li><li>${r("DICE_TAVERN.Rules.Round.L2")}</li><li>${r("DICE_TAVERN.Rules.Round.L3")}</li></ol>`
    + `<div class="dt-ex">${r("DICE_TAVERN.Rules.Round.Example", { die: die(3, 20) })}</div>`
    + `<h5>${r("DICE_TAVERN.Rules.Raise.H")}</h5><ul><li>${r("DICE_TAVERN.Rules.Raise.More", { a: ex(3, 5), b: ex(4, 2) })}</li><li>${r("DICE_TAVERN.Rules.Raise.Higher", { a: ex(3, 2), b: ex(3, 4) })}</li></ul>`
    + `<h5>${r("DICE_TAVERN.Rules.Challenge.H")}</h5><p>${r("DICE_TAVERN.Rules.Challenge.P")}</p><ul><li>${r("DICE_TAVERN.Rules.Challenge.Met")}</li><li>${r("DICE_TAVERN.Rules.Challenge.Failed")}</li></ul><p>${r("DICE_TAVERN.Rules.Challenge.Next")}</p>`
    + `<h5>${r("DICE_TAVERN.Rules.Tip.H")}</h5><p>${r("DICE_TAVERN.Rules.Tip.P")}</p>`;
  if (view.settings?.cheating) {
    h += `<h5>${r("DICE_TAVERN.Rules.Cheat.H")}</h5><ul><li>${r("DICE_TAVERN.Rules.Cheat.Peek")}</li><li>${r("DICE_TAVERN.Rules.Cheat.Swap")}</li></ul><p>${r("DICE_TAVERN.Rules.Cheat.P")}</p>`;
  }
  if (view.role === "gm") h += `<div class="dt-gmnote">${r("DICE_TAVERN.Rules.GmNote")}</div>`;
  return h;
}
