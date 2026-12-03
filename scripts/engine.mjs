/**
 * Движок правил «Верю — не верю» (Кости лжеца). Чистый ESM: без Foundry, без DOM.
 *
 * API:
 *   createTable({ gmUserId, settings }) -> state           (фаза "lobby")
 *   applyAction(state, action, ctx)     -> { state, events, error? }
 *
 * ctx = { userId, rng, now? }
 *   userId — кто прислал действие (session подставляет отправителя сокета; Мастер = state.gmUserId);
 *   rng    — () => число в [0, 1); вся случайность только через него;
 *   now    — метка времени для журнала (если нет — null).
 *
 * Ошибки: движок НЕ бросает исключений на недопустимые действия. Он возвращает
 * { state: <тот же входной объект>, events: [], error: "<code>" }.
 * При успехе — новый state (входной не мутируется) и список событий, error отсутствует.
 *
 * Действия игрока: sit, bid, challenge, cheat (peek/swap).
 * Действия Мастера: addSeat, removeSeat, moveSeat, assignSeat, setSettings, setOffline, start, nextRound,
 *   resolveCard, revealPeek, playAs(seatId, action).
 * Проверку навыка движок не бросает: roll бросает сам игрок на своём клиенте (штатный диалог системы),
 *   движок проверяет только, что это целое в [ROLL_MIN, ROLL_MAX]. skill и passives
 *   ({ seatId: пассивная Внимательность }) подставляет session на хосте; присланным клиентом не доверять.
 * Подсмотренное значение игрок получает только после revealPeek Мастера (show: true).
 */

export const FACES = 6;
export const DEFAULT_SETTINGS = Object.freeze({ diceCount: 5, cheating: true, allowSpectators: false });
export const PENALTIES = Object.freeze(["loseDie", "rejectBid", "expel", "warn"]);
// Граница броска навыка из клиента: d20 (1..20) + модификатор до +20 + ситуативный бонус до +20;
// снизу — d20 с большим штрафом. ponytail: грубая проверка здравого смысла, не защита от подделки:
// игрок, бросающий у себя, может прислать любое число в границах — решение всё равно за Мастером.
export const ROLL_MIN = -10;
export const ROLL_MAX = 60;

export function createTable({ gmUserId = null, settings = {} } = {}) {
  return {
    phase: "lobby",
    round: 0,
    gmUserId,
    seats: [],
    turn: null,
    bid: null,
    bidHistory: [],
    reveal: null,
    winnerId: null,
    restricted: {},
    cards: [],
    peeks: {}, // { [seatId]: [{ cardId, targetId, round, status: "pending"|"shown"|"hidden", value? }] } — только для мухлёвщика
    log: [],
    seq: 0,
    settings: { ...DEFAULT_SETTINGS, ...settings }
  };
}

export function applyAction(state, action, ctx = {}) {
  const handler = HANDLERS[action?.type];
  if (!handler) return fail(state, "unknown-action");
  const s = structuredClone(state);
  const events = [];
  const error = handler(s, action, ctx, events);
  return error ? fail(state, error) : { state: s, events };
}

/* ---------- помощники ---------- */

const fail = (state, error) => ({ state, events: [], error });
const isGM = (s, ctx) => ctx.userId != null && ctx.userId === s.gmUserId;
export const seatById = (s, id) => s.seats.find(x => x.id === id);
const alive = s => s.seats.filter(x => !x.out);
export const totalDice = s => alive(s).reduce((sum, x) => sum + x.n, 0);
const d6 = rng => 1 + Math.floor(rng() * FACES);
const isInt = (v, min, max) => Number.isInteger(v) && v >= min && v <= max;

/** Следующее по часовой место с костями после fromId (fromId может быть выбывшим). */
export function nextSeat(s, fromId) {
  const len = s.seats.length;
  const i = s.seats.findIndex(x => x.id === fromId);
  for (let k = 1; k <= len; k++) {
    const x = s.seats[(i + k + len) % len];
    if (!x.out) return x.id;
  }
  return null;
}

function addLog(s, ctx, kind, isPublic, params = {}) {
  s.log.push({ id: ++s.seq, t: ctx.now ?? null, kind, public: isPublic, key: `DICE_TAVERN.Log.${kind}`, params });
}

function rollRound(s, ctx, starterId, events) {
  s.round += 1;
  for (const x of s.seats) x.dice = x.out ? [] : Array.from({ length: x.n }, () => d6(ctx.rng));
  s.turn = starterId;
  s.bid = null;
  s.bidHistory = [];
  s.reveal = null;
  s.peeks = {};
  for (const c of s.cards) if (c.round < s.round) c.stale = true;
  s.phase = "bidding";
  events.push({ type: "rolled", round: s.round, turn: s.turn });
  addLog(s, ctx, "round", true, { round: s.round, seatId: s.turn });
}

/** Отнять одну кость у места; true — если место выбыло. */
function loseDie(s, seat, events) {
  if (seat.out || seat.n <= 0) return false;
  seat.n -= 1;
  if (s.phase === "bidding") seat.dice.pop(); // после вскрытия dice остаются показом раунда
  events.push({ type: "lostDie", seatId: seat.id, n: seat.n });
  if (seat.n > 0) return false;
  seat.out = true;
  events.push({ type: "out", seatId: seat.id });
  return true;
}

/**
 * Наказание посреди торгов: ставки выбывшего места снимаются, а ставка, которой больше нет
 * костей на столе, откатывается к предыдущей. Без ставок ход открывает кто угодно (и ограниченный).
 */
function dropBids(s, outSeatId) {
  if (s.phase !== "bidding") return;
  if (outSeatId) s.bidHistory = s.bidHistory.filter(b => b.seatId !== outSeatId);
  const total = totalDice(s);
  while (s.bidHistory.length && s.bidHistory.at(-1).count > total) s.bidHistory.pop();
  s.bid = s.bidHistory.at(-1) ?? null;
}

/** Место выбыло/изгнано посреди раунда: снять его ставки, передать ход и проверить победу. */
function afterRemoval(s, ctx, seat, events) {
  dropBids(s, seat.id);
  if (checkWinner(s, ctx, events)) return;
  if (s.phase === "bidding" && s.turn === seat.id) s.turn = nextSeat(s, seat.id);
}

function checkWinner(s, ctx, events) {
  const left = alive(s);
  if (left.length !== 1) return false;
  s.phase = "over";
  s.winnerId = left[0].id;
  s.turn = null;
  events.push({ type: "over", winnerId: s.winnerId });
  addLog(s, ctx, "winner", true, { seatId: s.winnerId });
  return true;
}

/** Ставка строго выше: больше костей, либо столько же и грань выше. */
export const isHigher = (bid, prev) => !prev || bid.count > prev.count || (bid.count === prev.count && bid.face > prev.face);

/* ---------- лобби ---------- */

function newSeat(s, { actorId, userId = null, name = "", img = null }) {
  return { id: `s${++s.seq}`, actorId, userId, name, img, dice: [], n: 0, out: false, offline: false };
}

function seatCheck(s, a) {
  if (s.phase !== "lobby") return "not-lobby";
  if (!a.actorId) return "no-actor";
  if (s.seats.some(x => x.actorId === a.actorId)) return "duplicate-actor";
}

const HANDLERS = {
  sit(s, a, ctx, events) {
    if (ctx.userId == null) return "no-user";
    const err = seatCheck(s, a);
    if (err) return err;
    if (s.seats.some(x => x.userId === ctx.userId)) return "already-seated";
    const seat = newSeat(s, { ...a, userId: ctx.userId });
    s.seats.push(seat);
    events.push({ type: "seated", seatId: seat.id });
  },

  addSeat(s, a, ctx, events) {
    if (!isGM(s, ctx)) return "not-gm";
    const err = seatCheck(s, a);
    if (err) return err;
    const seat = newSeat(s, a);
    s.seats.push(seat);
    events.push({ type: "seated", seatId: seat.id });
  },

  removeSeat(s, a, ctx, events) {
    if (!isGM(s, ctx)) return "not-gm";
    if (s.phase !== "lobby") return "not-lobby";
    const i = s.seats.findIndex(x => x.id === a.seatId);
    if (i < 0) return "no-seat";
    s.seats.splice(i, 1);
    events.push({ type: "unseated", seatId: a.seatId });
  },

  moveSeat(s, a, ctx) {
    if (!isGM(s, ctx)) return "not-gm";
    if (s.phase !== "lobby") return "not-lobby";
    const i = s.seats.findIndex(x => x.id === a.seatId);
    const j = i + Math.sign(a.dir ?? 0);
    if (i < 0) return "no-seat";
    if (j === i || j < 0 || j >= s.seats.length) return "bad-move";
    [s.seats[i], s.seats[j]] = [s.seats[j], s.seats[i]];
  },

  /** Мастер назначает пользователя, управляющего местом; userId null — место ведёт Мастер (NPC). */
  assignSeat(s, a, ctx, events) {
    if (!isGM(s, ctx)) return "not-gm";
    if (s.phase !== "lobby") return "not-lobby";
    const seat = seatById(s, a.seatId);
    if (!seat) return "no-seat";
    const userId = a.userId ?? null;
    if (userId !== null && typeof userId !== "string") return "no-user";
    if (userId !== null && s.seats.some(x => x.id !== seat.id && x.userId === userId)) return "user-seated";
    seat.userId = userId;
    seat.offline = userId !== null && !!a.offline;
    events.push({ type: "assigned", seatId: seat.id, userId });
  },

  setSettings(s, a, ctx) {
    if (!isGM(s, ctx)) return "not-gm";
    const next = { ...s.settings, ...a.settings };
    if (!isInt(next.diceCount, 1, 20)) return "bad-dice-count";
    if (s.phase !== "lobby" && next.diceCount !== s.settings.diceCount) return "not-lobby";
    next.cheating = !!next.cheating;
    next.allowSpectators = !!next.allowSpectators;
    s.settings = next;
  },

  setOffline(s, a, ctx) {
    if (!isGM(s, ctx)) return "not-gm";
    for (const x of s.seats) if (x.userId === a.userId) x.offline = !!a.offline;
  },

  start(s, a, ctx, events) {
    if (!isGM(s, ctx)) return "not-gm";
    if (s.phase !== "lobby" && s.phase !== "over") return "already-started";
    if (s.seats.length < 2) return "min-seats";
    for (const x of s.seats) Object.assign(x, { n: s.settings.diceCount, out: false, expelled: false, dice: [] });
    Object.assign(s, { round: 0, winnerId: null, restricted: {}, cards: [] });
    events.push({ type: "started" });
    rollRound(s, ctx, s.seats[0].id, events);
  },

  nextRound(s, a, ctx, events) {
    if (!isGM(s, ctx)) return "not-gm";
    if (s.phase !== "revealed") return "not-revealed";
    const loser = seatById(s, s.reveal.loserId);
    const starter = loser && !loser.out ? loser.id : nextSeat(s, s.reveal.loserId);
    rollRound(s, ctx, starter, events);
  },

  /* ---------- игра ---------- */

  bid: seatAction((s, seat, a, ctx, events) => {
    if (s.phase !== "bidding") return "not-bidding";
    if (s.turn !== seat.id) return "not-your-turn";
    if (s.restricted[seat.id] && s.bid) return "challenge-only";
    const bid = { seatId: seat.id, count: a.count, face: a.face };
    if (!isInt(bid.count, 1, Infinity) || !isInt(bid.face, 1, FACES)) return "bad-bid";
    if (bid.count > totalDice(s)) return "too-many-dice";
    if (!isHigher(bid, s.bid)) return "bid-not-higher";
    delete s.restricted[seat.id];
    s.bid = bid;
    s.bidHistory.push(bid);
    s.turn = nextSeat(s, seat.id);
    events.push({ type: "bid", ...bid });
    addLog(s, ctx, "bid", true, { seatId: seat.id, count: bid.count, face: bid.face });
  }),

  challenge: seatAction((s, seat, a, ctx, events) => {
    if (s.phase !== "bidding") return "not-bidding";
    if (s.turn !== seat.id) return "not-your-turn";
    if (!s.bid) return "no-bid";
    delete s.restricted[seat.id];
    const { face, count: need, seatId: bidderId } = s.bid;
    const found = alive(s).reduce((sum, x) => sum + x.dice.filter(v => v === face).length, 0);
    const loserId = found >= need ? seat.id : bidderId;
    s.reveal = { face, found, need, challengerId: seat.id, bidderId, loserId };
    s.phase = "revealed";
    s.turn = null;
    events.push({ type: "challenged", seatId: seat.id });
    events.push({ type: "revealed", ...s.reveal });
    addLog(s, ctx, "reveal", true, { ...s.reveal });
    const loser = seatById(s, loserId);
    if (loser) {
      loseDie(s, loser, events);
      if (loser.out) addLog(s, ctx, "out", true, { seatId: loser.id });
    }
    checkWinner(s, ctx, events);
  }),

  cheat: seatAction((s, seat, a, ctx, events) => {
    if (!s.settings.cheating) return "cheating-disabled";
    if (s.phase !== "bidding") return "not-bidding";
    let target = null;
    if (a.kind === "peek") {
      target = seatById(s, a.targetId);
      if (!target || target.out || target.n <= 0 || target.id === seat.id) return "bad-target";
    } else if (a.kind === "swap") {
      if (!isInt(a.dieIndex, 0, seat.dice.length - 1)) return "bad-die";
    } else return "bad-cheat";
    if (a.roll == null) return "no-roll";
    if (!isInt(a.roll, ROLL_MIN, ROLL_MAX)) return "bad-roll";
    const passives = a.passives ?? {};
    const others = alive(s).filter(x => x.id !== seat.id && x.n > 0).map(x => passives[x.id]).filter(Number.isFinite);
    const card = {
      id: `c${++s.seq}`, round: s.round, kind: a.kind, seatId: seat.id,
      skill: a.skill ?? (a.kind === "peek" ? "prc" : "slt"),
      roll: a.roll, passives: { ...passives },
      likely: others.length > 0 && a.roll < Math.max(...others),
      stale: false, resolution: null
    };
    if (target) {
      // Кость выбирается сейчас, но мухлёвщик узнаёт её только по решению Мастера (revealPeek).
      const dieIndex = Math.floor(ctx.rng() * target.dice.length);
      Object.assign(card, { targetId: target.id, dieIndex, value: target.dice[dieIndex], shown: null });
      (s.peeks[seat.id] ??= []).push({ cardId: card.id, targetId: target.id, round: s.round, status: "pending" });
    } else {
      const before = seat.dice[a.dieIndex];
      const after = d6(ctx.rng);
      seat.dice[a.dieIndex] = after;
      Object.assign(card, { dieIndex: a.dieIndex, before, after });
    }
    s.cards.push(card);
    events.push({ type: "cheatLogged", cardId: card.id, seatId: seat.id, kind: card.kind });
    addLog(s, ctx, "cheat", false, { cardId: card.id, seatId: seat.id, kind: card.kind });
  }),

  /** Мастер показывает (show: true) или не показывает мухлёвщику подсмотренное значение. Один раз, только в раунде карточки. */
  revealPeek(s, a, ctx, events) {
    if (!isGM(s, ctx)) return "not-gm";
    const card = s.cards.find(c => c.id === a.cardId);
    if (!card) return "no-card";
    if (card.kind !== "peek") return "not-peek";
    if (card.shown != null) return "already-shown";
    if (card.stale || card.round !== s.round) return "stale-card";
    const show = !!a.show;
    card.shown = show;
    const entry = s.peeks[card.seatId]?.find(p => p.cardId === card.id);
    if (entry) Object.assign(entry, show ? { status: "shown", value: card.value } : { status: "hidden" });
    events.push({ type: "peekShown", cardId: card.id, seatId: card.seatId, shown: show });
  },

  resolveCard(s, a, ctx, events) {
    if (!isGM(s, ctx)) return "not-gm";
    const card = s.cards.find(c => c.id === a.cardId);
    if (!card) return "no-card";
    if (card.resolution) return "already-resolved";
    const caught = !!a.caught;
    if (caught && !PENALTIES.includes(a.penalty)) return "bad-penalty";
    card.stale = card.round < s.round;
    card.resolution = caught ? { caught, penalty: a.penalty } : { caught };
    events.push({ type: "cheatResolved", cardId: card.id, caught, penalty: card.resolution.penalty ?? null });
    if (!caught) return addLog(s, ctx, "cheatUnnoticed", false, { cardId: card.id, seatId: card.seatId });

    addLog(s, ctx, "caught", true, { seatId: card.seatId, kind: card.kind, penalty: a.penalty });
    const seat = seatById(s, card.seatId);
    if (!seat || s.phase === "over" || s.phase === "lobby") return;
    if (a.penalty === "loseDie") {
      if (loseDie(s, seat, events)) {
        addLog(s, ctx, "out", true, { seatId: seat.id });
        afterRemoval(s, ctx, seat, events);
      } else dropBids(s, null);
    } else if (a.penalty === "expel") {
      if (seat.out && seat.expelled) return;
      Object.assign(seat, { out: true, expelled: true, n: 0, dice: [] });
      delete s.restricted[seat.id];
      events.push({ type: "out", seatId: seat.id, expelled: true });
      afterRemoval(s, ctx, seat, events);
    } else if (a.penalty === "rejectBid") {
      if (s.phase === "bidding" && s.bid?.seatId === seat.id && !seat.out) {
        s.bidHistory.pop();
        s.bid = s.bidHistory.at(-1) ?? null;
        s.turn = seat.id;
        events.push({ type: "bidRejected", seatId: seat.id, bid: s.bid });
      } else if (!seat.out && !(s.phase === "bidding" && s.turn === seat.id && !s.bid)) {
        // ponytail: «нечего оспаривать прямо сейчас в его ход» — ограничение бессмысленно, не ставим
        s.restricted[seat.id] = "challenge-only";
      }
    }
  },

  playAs(s, a, ctx, events) {
    if (!isGM(s, ctx)) return "not-gm";
    const seat = seatById(s, a.seatId);
    if (!seat) return "no-seat";
    if (seat.userId != null && seat.userId !== s.gmUserId && !seat.offline) return "not-controllable";
    const inner = a.action;
    if (!["bid", "challenge", "cheat"].includes(inner?.type)) return "unknown-action";
    return HANDLERS[inner.type](s, inner, { ...ctx, [ACT_AS]: seat.id }, events);
  }
};

const ACT_AS = Symbol("actAs"); // приватный ключ: снаружи через ctx его не подставить

/** Действие от имени места: игрок — своё место по userId; Мастер — только через playAs. */
function seatAction(fn) {
  return (s, a, ctx, events) => {
    const seat = ctx[ACT_AS]
      ? seatById(s, ctx[ACT_AS])
      : s.seats.find(x => ctx.userId != null && x.userId === ctx.userId);
    if (!seat) return "not-seated";
    if (seat.out) return "seat-out";
    return fn(s, seat, a, ctx, events);
  };
}
