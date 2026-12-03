// Dice Tavern: Foundry wiring. The active GM's client hosts the table (session.mjs); everyone else is a thin client.
import { createHost, createClient } from "./session.mjs";
import { createDnd5eAdapter } from "./adapters/dnd5e.mjs";
import { DiceTavernWindow } from "./ui/window.mjs";
import { cheatError } from "./ui/render.mjs";

const MOD = "dice-tavern";
const CHANNEL = `module.${MOD}`;
const PLAY = new Set(["bid", "challenge", "cheat"]);

let host = null;      // only on the active GM's client
let client = null;    // everyone else
let adapter = null;
let win = null;
let hostGm = null;    // user id of the GM whose views we receive
let lastPhase = null; // client: previous phase, to open the window once per invitation
let seatsTaken = false; // client: shut out of a running game (no seat, spectators off)

const L = key => game.i18n.localize(`DICE_TAVERN.${key}`);
const cfg = k => game.settings.get(MOD, k);
const isHostGm = () => game.user.isGM && game.users.activeGM === game.user;
// Another GM already hosts a table we receive views from.
const otherHost = () => !!hostGm && hostGm !== game.user.id && !!game.users.get(hostGm)?.active;

function warnCode(code) {
  const key = `DICE_TAVERN.Error.${code}`;
  ui.notifications.warn(game.i18n.has(key) ? game.i18n.localize(key) : game.i18n.format("DICE_TAVERN.Error.Generic", { code }));
}

/* ---------- adapters over Foundry ---------- */

const socket = {
  emit: (payload, recipients) => game.socket.emit(CHANNEL, payload, { recipients }),
  // The server passes the sender's user id as the second argument; the body is never trusted for it.
  on: handler => game.socket.on(CHANNEL, (data, senderId) => handler(data, senderId))
};

const actors = {
  get(id) {
    const a = game.actors.get(id);
    if (!a) return null;
    return { id: a.id, name: a.name, img: a.img, owners: game.users.filter(u => a.testUserPermission(u, "OWNER")).map(u => u.id) };
  }
};

const users = {
  list: () => game.users.map(u => ({ id: u.id, name: u.name, active: u.active, isGM: u.isGM, characterId: u.character?.id ?? null }))
};

/* ---------- window hooks ---------- */

const currentView = () => (host ? host.viewFor(game.user.id) : client?.view ?? null);

/**
 * Cheat from a player: check it against our own view first, then the player rolls the skill in the
 * system's own dialog (no chat message). Closing the dialog cancels the cheat. The host checks again.
 */
async function withSkillRoll(action) {
  const view = currentView();
  const err = cheatError(view, action);
  if (err) return warnCode(err), null;
  const actorId = view.seats.find(s => s.id === view.me)?.actorId;
  try {
    const roll = await adapter.rollSkill({ actorId, skill: action.kind === "peek" ? "prc" : "slt" });
    return roll == null ? null : { ...action, roll };
  } catch (e) {
    console.warn("dice-tavern | skill roll failed", e);
    return warnCode("roll-failed"), null;
  }
}

async function act(action) {
  if (!host) {
    if (action.type === "cheat" && !(action = await withSkillRoll(action))) return;
    return client?.send(action);
  }
  const view = currentView();
  const r = await host.gmAct(PLAY.has(action.type) ? { type: "playAs", seatId: view?.turn, action } : action);
  if (r?.error) return warnCode(r.error);
  if (action.type === "setSettings") for (const [k, v] of Object.entries(action.settings)) await game.settings.set(MOD, k, v);
}

function extras(view) {
  const seated = new Set((view.seats || []).map(s => s.actorId));
  const byName = (a, b) => a.name.localeCompare(b.name);
  if (game.user.isGM) {
    return {
      npcOptions: game.actors.filter(a => !seated.has(a.id)).map(a => ({ id: a.id, name: a.name })).sort(byName),
      users: game.users.map(u => ({ id: u.id, name: u.name })).sort(byName)
    };
  }
  const owned = game.actors.filter(a => a.isOwner && !seated.has(a.id));
  const pcs = owned.filter(a => a.type === "character");
  const list = (pcs.length ? pcs : owned).map(a => ({ id: a.id, name: a.name })).sort(byName);
  const main = list.findIndex(a => a.id === game.user.character?.id);
  if (main > 0) list.unshift(...list.splice(main, 1));
  return { myCharacters: list, hideLog: !cfg("playersSeeLog") };
}

/** GM: skill tags next to each seat. */
function decorate(view) {
  if (view.role !== "gm" || !adapter) return view;
  return {
    ...view,
    seats: view.seats.map(s => {
      const slt = game.actors.get(s.actorId)?.system?.skills?.slt;
      const passive = adapter.passive({ actorId: s.actorId });
      return { ...s, sleight: slt ? (slt.total ?? slt.mod ?? null) : null, passive: Number.isFinite(passive) ? passive : null };
    })
  };
}

async function closeTable() {
  if (!host) return;
  const view = currentView();
  if (view && view.phase !== "lobby" && view.phase !== "over") {
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: L("Window.CloseTable") }, content: `<p>${L("Window.CloseConfirm")}</p>`
    });
    if (!ok) return;
  }
  await host.close();
  win.close();
}

async function dropActor(uuid) {
  const doc = await fromUuid(uuid);
  if (doc?.documentName !== "Actor" || game.actors.get(doc.id) !== doc) return ui.notifications.warn(L("Notify.NotActor"));
  act({ type: "addSeat", actorId: doc.id });
}

/* ---------- opening the table ---------- */

async function openTable() {
  // A second GM never hosts a rival table: the button shows the existing one as a client.
  if (game.user.isGM && !host && client?.view && otherHost()) return win.render({ force: true });
  if (game.user.isGM) {
    if (!isHostGm()) return ui.notifications.warn(L("Notify.NotActiveGm"));
    if (!host) {
      host = createHost({
        userId: game.user.id, socket, actors, users,
        rng: () => CONFIG.Dice.randomUniform(),
        passive: adapter.passive,
        onUpdate: (view, events) => win.update(view, events)
      });
    } else if (!host.state) await host.gmAct({ type: "openLobby" });
    // A new table starts from the world settings; an open one is shown as it is.
    if (host.state?.phase === "lobby" && !host.state.seats.length) {
      await host.gmAct({ type: "setSettings", settings: { diceCount: cfg("diceCount"), cheating: cfg("cheating"), allowSpectators: cfg("allowSpectators") } });
    }
    return win.render({ force: true });
  }
  if (!client?.view) return ui.notifications.info(L(seatsTaken ? "Notify.Started" : "Notify.NoTable"));
  return win.render({ force: true });
}

// Game started without us: close the window but keep hostGm, so the next lobby still reaches us.
function shutOut() {
  lastPhase = null;
  seatsTaken = true;
  if (client) client.view = null;
  if (win?.rendered) win.close();
  ui.notifications.info(L("Notify.Started"));
}

function tableClosed(key) {
  lastPhase = null;
  seatsTaken = false;
  hostGm = null;
  if (client) client.view = null;
  if (win?.rendered) win.close();
  ui.notifications.info(L(key));
}

/* ---------- hooks ---------- */

Hooks.once("init", () => {
  const reg = (k, d) => game.settings.register(MOD, k, {
    name: `DICE_TAVERN.Settings.${k}.Name`, hint: `DICE_TAVERN.Settings.${k}.Hint`, scope: "world", config: true, ...d
  });
  reg("tavernName", { type: String, default: "", onChange: () => win?.rendered && win.render({ window: { title: win.title } }) });
  reg("diceCount", { type: Number, default: 5, range: { min: 1, max: 20, step: 1 } });
  reg("cheating", { type: Boolean, default: true });
  reg("allowSpectators", { type: Boolean, default: false, onChange: v => host?.state && host.gmAct({ type: "setSettings", settings: { allowSpectators: v } }) });
  reg("playersSeeLog", { type: Boolean, default: true, onChange: () => win?.rendered && win.render() });
  // Each user's own window size, { main: {width, height}, aside: {width, height} }; written by window.mjs.
  game.settings.register(MOD, "windowSize", { scope: "client", config: false, type: Object, default: {} });

  game.keybindings.register(MOD, "toggle", {
    name: "DICE_TAVERN.Keybinding.Toggle",
    editable: [{ key: "KeyD", modifiers: ["Alt"] }],
    onDown: () => { openTable(); return true; }
  });
});

Hooks.on("getSceneControlButtons", controls => {
  const tools = controls.tokens?.tools;
  if (tools) tools[MOD] = { name: MOD, title: "DICE_TAVERN.Control.Tavern", icon: "fa-solid fa-dice", order: 100, button: true, visible: true, onChange: () => openTable() };
});

Hooks.once("ready", () => {
  adapter = createDnd5eAdapter({ game }); // players roll their own cheat checks; the host reads passives
  win = new DiceTavernWindow({
    getView: currentView, act, extras, decorate, closeTable, dropActor,
    title: () => cfg("tavernName").trim() || game.i18n.localize("DICE_TAVERN.Title")
  });

  client = createClient({
    userId: game.user.id,
    gmUserId: game.users.activeGM?.id ?? null,
    socket,
    onView(view, events) {
      const invite = view.phase === "lobby" && lastPhase !== "lobby";
      const started = view.role === "player" && events.some(e => e.type === "started");
      lastPhase = view.phase;
      seatsTaken = false;
      win.update(view, events);
      if (invite) ui.notifications.info(L("Notify.Invite"));
      if ((invite || started) && !win.rendered) win.render({ force: true });
    },
    onClosed: reason => (reason === "started" ? shutOut() : tableClosed("Notify.Closed")),
    onError: warnCode
  });

  socket.on((payload, senderId) => {
    if (host) return host.handleMessage(payload, senderId);
    if (payload?.kind === "hello" || !game.users.get(senderId)?.isGM) return; // only a GM hosts the table
    if (senderId !== hostGm && otherHost()) return; // one table: ignore a rival GM while ours is active
    hostGm = senderId;
    client.handleMessage(payload);
  });

  // userConnected for ourselves fires before this hook: ask the GM for our view explicitly.
  // Every active GM is asked (the host may no longer be game.users.activeGM); only a host answers.
  const gms = game.users.filter(u => u.isGM && u.active && u.id !== game.user.id).map(u => u.id);
  if (gms.length) socket.emit({ kind: "hello" }, gms);
});

Hooks.on("userConnected", (user, active) => {
  if (host) return host.userChanged(user.id, active);
  // The host lives only in the GM's memory: when that GM leaves, the table is gone.
  if (!active && user.id === hostGm) seatsTaken = false;
  if (!active && user.id === hostGm && client?.view) {
    hostGm = null;
    tableClosed("Notify.GmGone");
  }
});
