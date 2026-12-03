// The table window. Draws only the view it is given; every click becomes an action handed to main.mjs.
import { renderTable } from "./render.mjs";
import { renderLobby } from "./lobby.mjs";
import { svgDefs } from "./svg.mjs";
import { flick } from "./flick.mjs";

const { ApplicationV2 } = foundry.applications.api;

const MOD = "dice-tavern";

// Animation lengths, ms (as in the prototype).
const ANIM = { rollUntil: 1500, bidUntil: 500, revealUntil: 1000, shoutUntil: 1200, swapUntil: 1100 };

/** Layout of the table stage at scale 1 (the minimum window) and the aside width, px; mirrors dice-tavern.css. */
export const STAGE = { width: 600, height: 350 };
export const ASIDE = 270;

const isSize = s => Number.isFinite(s?.width) && Number.isFinite(s?.height) && s.width > 0 && s.height > 0;

/** Scale of the stage that fits the table area, never below 1. */
export const stageScale = (width, height) => Math.max(1, Math.round(Math.min(width / STAGE.width, height / STAGE.height) * 1000) / 1000);

/** Raise explicit sizes to the content minimum; "auto" stays (Foundry clamps the maximum to the screen). */
export function fitSize(position, min) {
  const out = { ...position };
  for (const k of ["width", "height"]) if (typeof out[k] === "number" && Number.isFinite(min?.[k])) out[k] = Math.max(out[k], min[k]);
  return out;
}

/**
 * Size to apply: the size this user saved for the mode (with or without the aside); after toggling the aside
 * without a saved size, the current size widened or narrowed by the aside; otherwise the natural ("auto") size.
 */
export function nextSize({ saved, aside, current, toggled = false }) {
  const s = saved?.[aside ? "aside" : "main"];
  if (isSize(s)) return { width: s.width, height: s.height };
  if (toggled && isSize(current)) return { width: current.width + (aside ? ASIDE : -ASIDE), height: current.height };
  return { width: "auto", height: "auto" };
}

/** Saved sizes with this mode's entry replaced, or null when nothing changes. */
export function withSize(saved, aside, size) {
  if (!isSize(size)) return null;
  const key = aside ? "aside" : "main";
  const s = { width: Math.round(size.width), height: Math.round(size.height) };
  if (saved?.[key]?.width === s.width && saved?.[key]?.height === s.height) return null;
  return { ...saved, [key]: s };
}

const savedSizes = () => game.settings.get(MOD, "windowSize") ?? {};

const t = (key, params) => (params ? game.i18n.format(key, params) : game.i18n.localize(key));

/**
 * hooks = {
 *   getView(): view | null,
 *   act(action),              // GM: host.gmAct / playAs; player: client.send
 *   extras(view): object,     // npcOptions, myCharacters, hideLog
 *   decorate(view): view,     // GM-only additions (skill tags)
 *   closeTable(),             // GM
 *   dropActor(uuid),          // GM, lobby
 *   title(): string
 * }
 */
export class DiceTavernWindow extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "dice-tavern",
    classes: ["dice-tavern"],
    window: { title: "DICE_TAVERN.Title", minimizable: true, resizable: true },
    position: { width: "auto", height: "auto" }
  };

  constructor(hooks, options = {}) {
    super(options);
    this.hooks = hooks;
    this.ui = { reducedMotion: globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false };
  }

  get title() {
    return this.hooks.title?.() || super.title;
  }

  _getFrameButtons() {
    const buttons = [{ icon: "fa-solid fa-book", label: "DICE_TAVERN.Window.Rules", action: "toggleRules" }];
    if (game.user.isGM && this.hooks.getView()?.role === "gm") {
      buttons.push({ icon: "fa-solid fa-door-closed", label: "DICE_TAVERN.Window.CloseTable", action: "close-table" });
    }
    return buttons;
  }

  async _renderHTML() {
    const view = this.hooks.getView();
    if (!view) return "";
    const ui = { ...this.ui, ...this.hooks.extras?.(view) };
    const html = view.phase === "lobby" ? renderLobby(view, ui, t) : renderTable(this.hooks.decorate?.(view) ?? view, ui, t);
    return svgDefs() + html;
  }

  _replaceHTML(html, content) {
    content.innerHTML = html;
  }

  async _onRender() {
    flick(this.element);
    // The table element is new after every redraw; --dt-s lives on the window so the new one starts at the right scale.
    this.#scaleObserver ??= new ResizeObserver(([e]) => this.element?.style.setProperty("--dt-s", stageScale(e.contentRect.width, e.contentRect.height)));
    this.#scaleObserver.disconnect();
    const table = this.element.querySelector(".dt-table");
    if (table) this.#scaleObserver.observe(table);
    // Content may have grown (log, lobby to table): raise the size to the new minimum.
    if (!this.minimized) this.setPosition();
  }

  #scaleObserver;

  /** Restore this user's size for the current mode when the window opens. */
  async _preFirstRender(context, options) {
    await super._preFirstRender(context, options);
    Object.assign(options.position ??= {}, nextSize({ saved: savedSizes(), aside: !!this.ui.asideOpen }));
  }

  _updatePosition(position) {
    const min = this.minimized ? null : this.#minSize();
    return super._updatePosition(min ? fitSize(position, min) : position);
  }

  /** Smallest window that shows the content at scale 1, measured: frame + stage/aside + the non-table rows. */
  #minSize() {
    const el = this.element;
    const root = el?.querySelector(".dt-root");
    const main = root?.querySelector(".dt-main");
    if (!main) return null;
    const table = main.querySelector(".dt-table");
    let height = 0;
    for (const c of main.children) height += c === table ? STAGE.height : c.offsetHeight;
    return {
      width: el.offsetWidth - root.offsetWidth + STAGE.width + (root.querySelector(".dt-aside")?.offsetWidth ?? 0),
      height: el.offsetHeight - main.offsetHeight + height
    };
  }

  /** Remember the size once a resize settles (every setPosition lands here; unchanged sizes are skipped). */
  _onPosition(position) {
    super._onPosition(position);
    // Redraws re-apply options.position when it says "auto"; keep it in step so a restored size survives them.
    Object.assign(this.options.position, { width: position.width, height: position.height });
    if (!this.minimized) this.#saveSize(!!this.ui.asideOpen, { width: position.width, height: position.height });
  }

  #saveSize = foundry.utils.debounce((aside, size) => {
    const next = withSize(savedSizes(), aside, size);
    if (next) game.settings.set(MOD, "windowSize", next);
  }, 400);

  async _onFirstRender() {
    const el = this.element;
    // Selects are redrawn with the whole window, so their choice lives in this.ui.
    el.addEventListener("change", async e => {
      const { name, value, dataset } = e.target ?? {};
      const u = this.ui;
      if (name === "diceCount") this.hooks.act({ type: "setSettings", settings: { diceCount: Number(value) } });
      else if (name === "cheating" || name === "allowSpectators") this.hooks.act({ type: "setSettings", settings: { [name]: e.target.checked } });
      else if (name === "penalty") (u.penalty ??= {})[dataset.card] = value;
      else if (name === "npc") u.npcId = value;
      else if (name === "character") u.characterId = value;
      else if (name === "assign") {
        // Held only while the request is in flight; afterwards the view says who controls the seat.
        (u.assign ??= {})[dataset.seat] = value;
        try {
          await this.hooks.act({ type: "assignSeat", seatId: dataset.seat, userId: value || null });
        } finally {
          delete u.assign[dataset.seat];
          if (this.rendered) this.render();
        }
      }
    });
    el.addEventListener("keydown", e => {
      if ((e.key === "Enter" || e.key === " ") && e.target?.dataset?.action === "toggle-log") {
        e.preventDefault();
        e.target.click();
      }
    });
    // Actor dragged from the Actors sidebar onto the lobby (GM only).
    const canDrop = () => this.hooks.getView()?.role === "gm" && this.hooks.getView()?.phase === "lobby";
    el.addEventListener("dragover", e => {
      if (!canDrop()) return;
      e.preventDefault();
      el.querySelector(".dt-root")?.classList.add("dt-drop-over");
    });
    el.addEventListener("dragleave", () => el.querySelector(".dt-root")?.classList.remove("dt-drop-over"));
    el.addEventListener("drop", e => {
      el.querySelector(".dt-root")?.classList.remove("dt-drop-over");
      if (!canDrop()) return;
      e.preventDefault();
      const data = foundry.applications.ux.TextEditor.implementation.getDragEventData(e);
      if (data?.type === "Actor" && data.uuid) this.hooks.dropActor(data.uuid);
    });
  }

  /** New view from the host/client: set animation marks from engine events and redraw. */
  update(view, events = []) {
    const u = this.ui;
    const now = Date.now();
    let longest = 0;
    const mark = k => { u[k] = now + ANIM[k]; longest = Math.max(longest, ANIM[k]); };
    for (const e of events) {
      if (e.type === "rolled") {
        mark("rollUntil");
        Object.assign(u, { selCount: 1, selFace: 2, cheatMode: null });
      } else if (e.type === "bid") {
        mark("bidUntil");
        Object.assign(u, e.face < 6 ? { selCount: e.count, selFace: e.face + 1 } : { selCount: e.count + 1, selFace: 1 });
      } else if (e.type === "revealed") {
        mark("revealUntil");
        mark("shoutUntil");
        u.cheatMode = null;
      } else if (e.type === "cheatLogged" && e.seatId === view?.me && e.kind === "swap") {
        mark("swapUntil");
      }
    }
    if (view?.phase !== "bidding") u.cheatMode = null;
    if (!this.rendered) return;
    this.render();
    // ponytail: one redraw after the longest animation drops the classes; overlapping events share it
    if (longest && !u.reducedMotion) setTimeout(() => this.rendered && this.render(), longest + 50);
  }

  _onClickAction(event, target) {
    const d = target.dataset;
    const u = this.ui;
    const act = a => this.hooks.act(a);
    const pick = sel => this.element.querySelector(sel)?.value;
    switch (d.action) {
      case "toggleRules":
        u.asideOpen = !u.asideOpen;
        // The lobby has no aside, so its size does not change.
        if (this.hooks.getView()?.phase === "lobby") break;
        return this.render({ position: nextSize({ saved: savedSizes(), aside: u.asideOpen, current: this.position, toggled: true }) });
      case "aside-tab": u.tab = d.tab; break;
      case "toggle-log": u.logOpen = !u.logOpen; break;
      case "count-dec": u.selCount = Math.max(1, (u.selCount ?? 1) - 1); break;
      case "count-inc": u.selCount = Math.max(1, u.selCount ?? 1) + 1; break;
      case "face": u.selFace = Number(d.face); break;
      case "cheat-mode": u.cheatMode = d.mode; break;
      case "cheat-cancel": u.cheatMode = null; break;
      case "bid": return act({ type: "bid", count: Number(d.count), face: Number(d.face) });
      case "challenge": return act({ type: "challenge" });
      case "peek":
        u.cheatMode = null;
        act({ type: "cheat", kind: "peek", targetId: d.target });
        break;
      case "swap":
        u.cheatMode = null;
        u.swapIndex = Number(d.index);
        act({ type: "cheat", kind: "swap", dieIndex: Number(d.index) });
        break;
      case "next-round": return act({ type: "nextRound" });
      case "play-again":
      case "start": return act({ type: "start" });
      case "close-table": return this.hooks.closeTable();
      case "resolve": {
        const caught = d.caught === "true";
        const penalty = pick(`select[name="penalty"][data-card="${CSS.escape(d.card)}"]`);
        return act({ type: "resolveCard", cardId: d.card, caught, ...(caught ? { penalty } : {}) });
      }
      case "reveal-peek": return act({ type: "revealPeek", cardId: d.card, show: d.show === "true" });
      case "seat-up": return act({ type: "moveSeat", seatId: d.seat, dir: -1 });
      case "seat-down": return act({ type: "moveSeat", seatId: d.seat, dir: 1 });
      case "seat-remove": return act({ type: "removeSeat", seatId: d.seat });
      case "add-npc": {
        const actorId = pick(`select[name="npc"]`);
        return actorId && act({ type: "addSeat", actorId });
      }
      case "sit": return act({ type: "sit", actorId: d.actor ?? pick(`select[name="character"]`) });
      default: return;
    }
    this.render();
  }
}
