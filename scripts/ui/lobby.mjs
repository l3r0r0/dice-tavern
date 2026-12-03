// Pure rendering of the lobby (view.phase === "lobby"). No DOM, no Foundry.
// ui.npcOptions: [{ id, name }] world actors the GM may seat (GM only).
// ui.myCharacters: [{ id, name }] characters this user owns (player only).
// ui.users: [{ id, name }] users the GM may hand a seat to (GM only).
// ui.npcId, ui.characterId, ui.assign[seatId]: choices kept across redraws.
import { esc } from "./render.mjs";

export function renderLobby(view, ui = {}, t = k => k) {
  const tx = (key, params) => t(key, params && Object.fromEntries(Object.entries(params).map(([k, v]) => [k, esc(v)])));
  const seats = view.seats || [];
  const gm = view.role === "gm";
  const last = seats.length - 1;
  const portrait = s => s.img
    ? `<img class="dt-av" src="${esc(s.img)}" alt="">`
    : `<span class="dt-av dt-av-fallback"><i class="fa-solid fa-user" aria-hidden="true"></i></span>`;
  const opt = (value, label, on) => `<option value="${esc(value)}"${on ? " selected" : ""}>${esc(label)}</option>`;
  const assign = s => {
    const cur = ui.assign?.[s.id] !== undefined ? ui.assign[s.id] : s.userId ?? "";
    const users = ui.users || [];
    // A controller missing from the list (e.g. a GM) still shows as selected, never as NPC.
    const list = users.map(u => opt(u.id, u.name, u.id === cur)).join("")
      + (cur !== "" && !users.some(u => u.id === cur) ? opt(cur, cur, true) : "");
    return `<select name="assign" data-seat="${esc(s.id)}" title="${tx("DICE_TAVERN.Lobby.Controller")}" aria-label="${tx("DICE_TAVERN.Lobby.Controller")}">`
      + `<option value=""${cur === "" ? " selected" : ""}>${tx("DICE_TAVERN.Lobby.AssignNpc")}</option>${list}</select>`;
  };
  const btn = (action, id, icon, label, on = true) =>
    `<button type="button" class="dt-btn dt-ghost" data-action="${action}" data-seat="${esc(id)}" title="${tx(label)}" aria-label="${tx(label)}"${on ? "" : " disabled"}><i class="fa-solid ${icon}" aria-hidden="true"></i></button>`;

  const rows = seats.length
    ? seats.map((s, i) => `<li class="dt-lseat${s.id === view.me ? " dt-me" : ""}" data-seat="${esc(s.id)}">${portrait(s)}<span class="dt-name">${esc(s.name)}</span>`
      + (s.userId == null ? `<span class="dt-tag">${tx("DICE_TAVERN.Lobby.Npc")}</span>` : "")
      + (s.offline ? `<span class="dt-tag dt-tag-off">${tx("DICE_TAVERN.Seat.Offline")}</span>` : "")
      + (gm ? `<span class="dt-lctl">${assign(s)}${btn("seat-up", s.id, "fa-arrow-up", "DICE_TAVERN.Lobby.Up", i > 0)}${btn("seat-down", s.id, "fa-arrow-down", "DICE_TAVERN.Lobby.Down", i < last)}${btn("seat-remove", s.id, "fa-xmark", "DICE_TAVERN.Lobby.Remove")}</span>` : "")
      + `</li>`).join("")
    : `<li class="dt-lempty">${tx("DICE_TAVERN.Lobby.Empty")}</li>`;

  let foot;
  if (gm) {
    const npcs = ui.npcOptions || [];
    const enough = seats.length >= 2;
    foot = `<div class="dt-lrow"><select name="npc"${npcs.length ? "" : " disabled"}>${npcs.map(a => opt(a.id, a.name, a.id === ui.npcId)).join("")}</select>`
      + `<button type="button" class="dt-btn" data-action="add-npc"${npcs.length ? "" : " disabled"}>${tx("DICE_TAVERN.Lobby.AddNpc")}</button></div>`
      + `<div class="dt-lrow"><label>${tx("DICE_TAVERN.Lobby.Dice")} <input type="number" name="diceCount" min="1" max="20" value="${esc(view.settings?.diceCount ?? 5)}"></label>`
      + `<label><input type="checkbox" name="cheating"${view.settings?.cheating ? " checked" : ""}> ${tx("DICE_TAVERN.Lobby.Cheating")}</label>`
      + `<label><input type="checkbox" name="allowSpectators"${view.settings?.allowSpectators ? " checked" : ""}> ${tx("DICE_TAVERN.Lobby.Spectators")}</label></div>`
      + `<div class="dt-lhint">${tx("DICE_TAVERN.Lobby.DropHint")}</div>`
      + `<div class="dt-bar"><span class="dt-hint">${enough ? "" : tx("DICE_TAVERN.Lobby.MinSeats")}</span>`
      + `<button type="button" class="dt-btn dt-ghost" data-action="close-table">${tx("DICE_TAVERN.Lobby.Close")}</button>`
      + `<button type="button" class="dt-btn dt-pri" data-action="start"${enough ? "" : " disabled"}>${tx("DICE_TAVERN.Lobby.Start")}</button></div>`;
  } else if (view.me != null) {
    foot = `<div class="dt-bar"><span class="dt-hint">${tx("DICE_TAVERN.Lobby.Seated")}</span></div>`;
  } else {
    const chars = ui.myCharacters || [];
    const pick = chars.length > 1
      ? `<label>${tx("DICE_TAVERN.Lobby.Character")} <select name="character">${chars.map(a => opt(a.id, a.name, a.id === ui.characterId)).join("")}</select></label>`
      : "";
    foot = `<div class="dt-bar"><span class="dt-hint">${chars.length ? tx("DICE_TAVERN.Lobby.Spectator") : tx("DICE_TAVERN.Lobby.NoCharacter")}</span>${pick}`
      + `<button type="button" class="dt-btn dt-pri" data-action="sit"${chars.length === 1 ? ` data-actor="${esc(chars[0].id)}"` : ""}${chars.length ? "" : " disabled"}>${tx("DICE_TAVERN.Lobby.Sit")}</button></div>`;
  }

  return `<div class="dt-root dt-lobby"><div class="dt-main"><h3 class="dt-ltitle">${tx("DICE_TAVERN.Lobby.Title")}</h3><ul class="dt-lseats">${rows}</ul>${foot}</div></div>`;
}
