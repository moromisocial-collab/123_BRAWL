import type {
  ActionChoice,
  BotBrain,
  CharacterDef,
  ContentDb,
  MatchConfig,
  SkillDef,
  Vec,
} from "@brawl/core";

/** テスト用の、単純なキャラ（構えは防御） */
export function fighter(id: string): CharacterDef {
  const skill = (slot: string): SkillDef => ({
    id: `${id}.${slot}`,
    power: 2,
    minRange: 1,
    maxRange: 1,
    trajectory: "melee",
    heightReach: 1,
    area: "single",
    timing: "attack",
    needsCharge: false,
    cooldown: 0,
    effects: [],
  });
  return {
    id,
    weaponId: id,
    hp: 10,
    weight: 3,
    move: 2,
    moveShape: "orthogonal",
    climb: 1,
    vision: 1,
    hpPerLevel: 2,
    stance: "guard",
    passive: null,
    skills: { normal: skill("normal"), skill1: skill("skill1"), skill2: skill("skill2") },
  };
}

export const characterOrder = ["a", "b", "c", "d"];

/** テストでは、動物と同じ名前の武器を持たせる */
export const starterWeapons = Object.fromEntries(characterOrder.map((id) => [id, id]));

/** 9×9 の平地。開始位置は四隅。外周は4区画（0番は崖、ほかは右・手前・左の入口） */
export const content: ContentDb = {
  mobs: {
    weak: { damage: 1, xp: 2, hp: 4 },
    mid: { damage: 3, xp: 4, hp: 8 },
    strong: { damage: 5, xp: 7, hp: 12 },
  },
  rewards: {
    common: [
      { kind: "xp", amount: 3 },
      { kind: "heal", amount: 8 },
      { kind: "maxHp", amount: 2 },
    ],
    rare: [{ kind: "maxHp", amount: 6 }],
  },
  characters: Object.fromEntries(
    characterOrder.map((id) => [id, { ...fighter(id), skill2: fighter(id).skills.skill2 }]),
  ),
  weapons: Object.fromEntries(characterOrder.map((id) => [id, fighter(id)])),
  maps: {
    field: {
      id: "field",
      width: 9,
      depth: 9,
      cells: Array.from({ length: 81 }, () => ({ height: 0, obstacle: false })),
      startSpots: [
        { x: 0, y: 0 },
        { x: 8, y: 0 },
        { x: 0, y: 8 },
        { x: 8, y: 8 },
      ],
    },
  },
};

/**
 * 1拍1000ミリ秒の8拍子（見る4 → 考える4 + 数える3 → ドン1 + 動く4）。
 * 1サイクルは 0〜4000 が「見る」、4000〜11000 が「選ぶ」、11000〜16000 が「ドン + 動く」。
 */
export function config(
  options: { maxCycles?: number; graceMs?: number; outer?: boolean } = {},
): MatchConfig {
  return {
    clock: {
      beatMs: 1000,
      thinkBeats: 4,
      countBeats: 3,
      lockBeats: 1,
      actionBeats: 4,
      watchBeats: 4,
      graceMs: options.graceMs ?? 0,
    },
    battle: {
      startLevel: 3,
      skillUnlockLevels: { skill1: 2, skill2: 3 },
      guardDamagePercent: 50,
      highGroundRangeBonus: 1,
      forcedMoveMaxClimb: 1,
      maxCycles: options.maxCycles ?? 3,
    },
    // 何も渡さなければ外周なし（全員が中央から始まる）。
    // outer を渡すと、横5×縦3の外周（真ん中がお片付け箱）。4サイクル目の終わりに、床がすべて片付く
    outer: {
      width: options.outer ? 5 : 0,
      depth: options.outer ? 3 : 0,
      boxWidth: 1,
      boxDepth: 1,
      floorWeights: { mob: 45, box: 40, heal: 15 },
      jackpots: 0,
      mobWeights: {
        near: { weak: 1, mid: 0, strong: 0 },
        far: { weak: 1, mid: 0, strong: 0 },
      },
      clashDamage: 3,
      healAmount: 6,
      offerCount: 3,
      tidy: { first: 1, growth: 1, lastCycle: 4 },
      throwIn: { freeSteps: 1, stepsPerDamage: 2 },
    },
    center: { maxHeight: 3, blockDamage: 2, jackpots: 0, fill: { minWidth: 99, minDepth: 99 } },
    level: { xpToNext: [4, 6] },
    lobby: { maxPlayers: 8, allowDuplicateCharacters: false, botFillTo: 4, nameMaxLength: 12 },
    mapId: "field",
  };
}

export const walk = (to: Vec): ActionChoice => ({ kind: "move", to });

/** 何もしないボット */
export const idle: BotBrain = { chooseAction: () => undefined };

/** 必ずマップの中央へ向かって歩くボット（代行が働いたことを見分けるため） */
export const walker: BotBrain = { chooseAction: () => walk({ x: 4, y: 4 }) };

/** 手で進められる時計 */
export class FakeClock {
  time = 0;
  private timers: { at: number; callback: () => void }[] = [];

  now(): number {
    return this.time;
  }

  setTimer(delayMs: number, callback: () => void): () => void {
    const timer = { at: this.time + delayMs, callback };
    this.timers.push(timer);
    return () => {
      this.timers = this.timers.filter((t) => t !== timer);
    };
  }

  advance(ms: number): void {
    const target = this.time + ms;
    for (;;) {
      const next = this.timers.filter((t) => t.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.timers = this.timers.filter((t) => t !== next);
      this.time = next.at;
      next.callback();
    }
    this.time = target;
  }
}
