/**
 * Проверки навыков для мухлёжа (выполняются на клиенте самого игрока) и пассивы (на клиенте Мастера).
 *
 * dnd5e 6.0.6: Actor5e#rollSkill(config, dialog, message) -> Promise<D20Roll[]|null>.
 *   dialog.configure = true — штатное окно «Испытание …» (преимущество/обычный/помеха, ситуативный бонус);
 *   message.create = false  — сообщение в чат не создаётся (D20Roll.buildPost отдаёт только data),
 *     поэтому выбранный в окне режим броска (private/public) ни на что не влияет.
 *   Окно закрыто без броска → RollConfigurationDialog отдаёт [] → rollSkill возвращает null.
 *   Бросок отменён хуком (dnd5e.preRollSkill и т. п.) → тоже null.
 * Модификаторы, владение, преимущество и помеху считает сама система.
 * Штатный вызов — только для актёров character и npc: у прочих типов (vehicle, group…) модель
 * данных может бросать по-своему и создать публичное сообщение.
 * Иначе (другая система, другой тип актёра, нет метода) — тихий бросок 1d20 + модификатор навыка.
 */

const NATIVE_TYPES = new Set(["character", "npc"]);

export function createDnd5eAdapter({ game, Roll = globalThis.Roll }) {
  const supported = game?.system?.id === "dnd5e";
  const actorOf = actorId => game?.actors?.get(actorId) ?? null;
  const modOf = (actor, skill) => {
    const s = actor?.system?.skills?.[skill];
    return Number(s?.total ?? s?.mod ?? 0) || 0;
  };

  async function fallbackRoll(actor, skill) {
    const roll = await new Roll("1d20 + @mod", { mod: modOf(actor, skill) }).evaluate();
    return roll.total;
  }

  return {
    supported,

    /** Итог проверки числом или null, если игрок закрыл окно (мухлёж отменяется). Сбой вызова — исключение. */
    async rollSkill({ actorId, skill }) {
      const actor = actorOf(actorId);
      if (supported && NATIVE_TYPES.has(actor?.type) && typeof actor.rollSkill === "function") {
        const rolls = await actor.rollSkill({ skill }, { configure: true }, { create: false });
        const total = rolls?.[0]?.total;
        return Number.isFinite(total) ? Math.round(total) : null;
      }
      return fallbackRoll(actor, skill);
    },

    passive({ actorId }) {
      const actor = actorOf(actorId);
      const p = actor?.system?.skills?.prc?.passive;
      return Number.isFinite(p) ? p : 10 + modOf(actor, "prc");
    }
  };
}
