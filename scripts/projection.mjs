/**
 * Проекция состояния стола для конкретного пользователя: единственный путь данных к клиентам.
 * viewFor(state, userId) -> view (см. design.md, «Contract между слоями»).
 *
 * Роли: "gm" (userId === state.gmUserId), "player" (за столом есть место с этим userId), "spectator".
 * Приватность: до вскрытия игрок получает значения только своих костей; карточки мухлёжа и
 * непубличный журнал — только Мастеру; peeked — только самому мухлёвщику (value — после показа Мастером).
 * Поля строятся белым списком: всё, чего здесь нет (cards, bidHistory, peeks, seq), не уходит.
 * id записей журнала у игрока — порядковый номер среди публичных, а не id движка.
 */

export function viewFor(state, userId) {
  const isGm = userId != null && userId === state.gmUserId;
  const mySeat = userId == null ? null : state.seats.find(x => x.userId === userId) ?? null;
  const role = isGm ? "gm" : mySeat ? "player" : "spectator";
  const me = mySeat?.id ?? null;
  const open = isGm || state.phase === "revealed" || state.phase === "over";

  return {
    role,
    me,
    phase: state.phase,
    round: state.round,
    turn: state.turn,
    bid: state.bid && { ...state.bid },
    reveal: state.reveal && { ...state.reveal },
    winnerId: state.winnerId,
    settings: { ...state.settings },
    restricted: { ...state.restricted }, // следствие публичного наказания, не секрет
    seats: state.seats.map(x => ({
      id: x.id,
      actorId: x.actorId,
      userId: x.userId,
      name: x.name,
      img: x.img,
      n: x.n,
      out: x.out,
      expelled: !!x.expelled,
      offline: x.offline,
      dice: open || x.id === me ? [...x.dice] : null
    })),
    // Значение — только после «Показать значение» Мастера; до этого мухлёвщик видит лишь статус.
    peeked: role === "player"
      ? (state.peeks[me] ?? []).map(p => (p.status === "shown" ? { targetId: p.targetId, status: p.status, value: p.value } : { targetId: p.targetId, status: p.status }))
      : [],
    cards: isGm ? structuredClone(state.cards) : [],
    // Игрокам — свой сквозной номер публичных записей: пропуски id выдали бы скрытый мухлёж.
    log: isGm ? structuredClone(state.log) : state.log.filter(e => e.public).map((e, i) => ({ ...structuredClone(e), id: i + 1 }))
  };
}
