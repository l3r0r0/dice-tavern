/**
 * Сессия стола: хост (клиент Мастера, единственный владелец состояния) и тонкий клиент игрока.
 * Чистый ESM: сокет, актёры, пользователи, генератор и пассивы внедряются.
 * Бросок навыка для мухлёжа делает клиент игрока (поле roll в cheat), хост его не бросает.
 *
 * Сообщения:
 *   игрок → Мастер:  { kind: "action", action }                (адресно Мастеру)
 *   игрок → Мастер:  { kind: "hello" }   (после загрузки; в ответ — его view, если стол открыт)
 *   Мастер → каждый: { kind: "view", view, events, gm }       (адресно, у каждого своя проекция)
 *   Мастер → отправитель: { kind: "error", code }
 *   Мастер → все:    { kind: "closed" }
 *   Мастер → несидящему после старта: { kind: "closed", reason: "started" }  (если зрители не разрешены)
 * Состояние живёт только в памяти хоста.
 */

import { createTable, applyAction, seatById } from "./engine.mjs";
import { viewFor } from "./projection.mjs";

const PLAYER_ACTIONS = new Set(["sit", "bid", "challenge", "cheat"]);
const REJECT = Symbol("reject"); // prepare() отклонил действие до движка; из сети не подделать

export function createHost({ userId, socket, actors, users, rng = Math.random, passive, onUpdate = () => {} }) {
  const gm = userId;
  let state = createTable({ gmUserId: gm });
  let queue = Promise.resolve();

  // ponytail: одна цепочка промисов на весь стол — стол у Мастера один
  const enqueue = fn => (queue = queue.then(fn, fn));

  const activeUsers = () => users.list().filter(u => u.active && u.id !== gm).map(u => u.id);
  // Последняя отправленная каждому проекция (JSON): без новостей для получателя повтор не шлём,
  // иначе пустое сообщение выдало бы скрытый мухлёж.
  const lastSent = new Map();

  // До старта стол видят все (приглашение); после — только сидящие, либо все, если Мастер разрешил зрителей.
  const mayView = id => state.phase === "lobby" || state.settings.allowSpectators || state.seats.some(x => x.userId === id);
  const shutOut = id => {
    lastSent.delete(id);
    socket.emit({ kind: "closed", reason: "started" }, [id]);
  };

  // События мухлёжа не раскрываются остальным: их видит Мастер и сам мухлюющий (в том числе показ подсмотренного).
  const PRIVATE = new Set(["cheatLogged", "peekShown"]);
  function visibleEvents(events, me) {
    return events.filter(e => PRIVATE.has(e.type) ? e.seatId === me : e.type !== "cheatResolved");
  }

  function broadcast(events, extra = {}) {
    const ids = new Set(activeUsers());
    if (extra.add) ids.add(extra.add);
    if (extra.drop) ids.delete(extra.drop);
    for (const id of ids) {
      if (!mayView(id)) {
        if (lastSent.has(id)) shutOut(id); // окно у него открыто: закрыть один раз
        continue;
      }
      const view = viewFor(state, id);
      const visible = visibleEvents(events, view.me);
      const json = JSON.stringify(view);
      if (!visible.length && lastSent.get(id) === json) continue;
      lastSent.set(id, json);
      socket.emit({ kind: "view", view, events: visible, gm }, [id]);
    }
    onUpdate(viewFor(state, gm), events);
  }

  function actorCard(actorId) {
    const a = actorId ? actors.get(actorId) : null;
    return a ? { name: a.name, img: a.img ?? null } : null;
  }

  /**
   * Подготовить cheat: roll бросил сам игрок у себя (штатный диалог), его проверяет движок (bad-roll).
   * skill и пассивы остальных мест хост подставляет сам, присланные клиентом отбрасываются.
   */
  function withPassives(action, seat) {
    const { skill: _s, passives: _p, ...rest } = action;
    const passives = {};
    for (const x of state.seats) {
      if (x.id === seat?.id || x.out || x.n <= 0) continue;
      const v = passive({ actorId: x.actorId });
      if (Number.isFinite(v)) passives[x.id] = v;
    }
    return { ...rest, skill: rest.kind === "peek" ? "prc" : "slt", passives };
  }

  /** Обогатить действие данными, которые хост не берёт у клиента. */
  async function prepare(action, actorUserId) {
    if (action.type === "sit") {
      const actorId = action.actorId ?? users.list().find(u => u.id === actorUserId)?.characterId ?? null;
      const card = actorCard(actorId);
      return { type: "sit", actorId, ...(card ?? {}) };
    }
    if (action.type === "addSeat") return { ...action, ...(actorCard(action.actorId) ?? {}) };
    if (action.type === "assignSeat") {
      if (action.userId == null) return { ...action, userId: null };
      const u = users.list().find(x => x.id === action.userId);
      return u ? { ...action, offline: !u.active } : { [REJECT]: "no-user" };
    }
    if (action.type === "cheat") return withPassives(action, state.seats.find(x => x.userId === actorUserId));
    if (action.type === "playAs" && action.action?.type === "cheat") {
      return { ...action, action: withPassives(action.action, seatById(state, action.seatId)) };
    }
    return action;
  }

  async function run(action, actorUserId, extra) {
    if (!state) return { error: "no-table" };
    let prepared;
    try {
      prepared = await prepare(action, actorUserId);
    } catch {
      return { error: "bad-action" };
    }
    if (prepared[REJECT]) return { error: prepared[REJECT] };
    const r = applyAction(state, prepared, { userId: actorUserId, rng, now: Date.now() });
    if (r.error) return { error: r.error };
    state = r.state;
    broadcast(r.events, extra);
    return { events: r.events };
  }

  function playerAction(action, sender) {
    if (!action || typeof action.type !== "string") return { error: "bad-action" };
    if (!PLAYER_ACTIONS.has(action.type)) return { error: "forbidden" };
    if (action.type === "sit") {
      const actorId = action.actorId ?? users.list().find(u => u.id === sender)?.characterId ?? null;
      if (actorId) {
        const a = actors.get(actorId);
        if (!a) return { error: "no-actor" };
        if (!a.owners?.includes(sender)) return { error: "not-owner" };
      }
    }
    return run(action, sender);
  }

  const host = {
    get state() { return state; },
    viewFor: id => (state ? viewFor(state, id) : null),

    gmAct(action) {
      return enqueue(() => {
        if (action?.type === "openLobby") {
          if (!state) state = createTable({ gmUserId: gm });
          broadcast([]);
          return {};
        }
        return run(action, gm);
      });
    },

    handleMessage(payload, senderUserId) {
      if (senderUserId == null || senderUserId === gm) return Promise.resolve();
      // Поздно зашедший/переподключившийся клиент сам просит свою проекцию.
      if (payload?.kind === "hello") {
        return enqueue(() => {
          if (!state) return;
          if (!mayView(senderUserId)) return shutOut(senderUserId);
          const view = viewFor(state, senderUserId);
          lastSent.set(senderUserId, JSON.stringify(view));
          socket.emit({ kind: "view", view, events: [], gm }, [senderUserId]);
        });
      }
      if (payload?.kind !== "action") return Promise.resolve();
      return enqueue(async () => {
        const r = state ? await playerAction(payload.action, senderUserId) : { error: "no-table" };
        if (r.error) socket.emit({ kind: "error", code: r.error }, [senderUserId]);
        return r;
      });
    },

    userChanged(id, active) {
      if (id === gm) return Promise.resolve();
      return enqueue(() => {
        lastSent.delete(id);
        return run({ type: "setOffline", userId: id, offline: !active }, gm, active ? { add: id } : { drop: id });
      });
    },

    close() {
      return enqueue(() => {
        if (!state) return;
        const ids = new Set([...activeUsers(), ...state.seats.map(x => x.userId).filter(id => id && id !== gm)]);
        state = null;
        lastSent.clear();
        for (const id of ids) socket.emit({ kind: "closed" }, [id]);
      });
    }
  };

  broadcast([]);
  return host;
}

export function createClient({ userId, gmUserId = null, socket, onView = () => {}, onClosed = () => {}, onError = () => {} }) {
  let gm = gmUserId;
  const client = {
    userId,
    view: null,
    send(action) {
      if (!gm) return onError("no-gm"), false;
      socket.emit({ kind: "action", action }, [gm]);
      return true;
    },
    handleMessage(payload) {
      if (payload?.kind === "view") {
        if (payload.gm) gm = payload.gm;
        client.view = payload.view;
        onView(payload.view, payload.events ?? []);
      } else if (payload?.kind === "closed") {
        client.view = null;
        onClosed(payload.reason ?? null);
      } else if (payload?.kind === "error") onError(payload.code);
    }
  };
  return client;
}
