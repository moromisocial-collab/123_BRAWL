import {
  type ActionChoice,
  type BattleConfig,
  type CellDef,
  type CenterConfig,
  type CenterMapDef,
  type CharacterDef,
  type Choice,
  type Choices,
  createRng,
  type FloorRef,
  type FloorState,
  type GameEvent,
  type LevelConfig,
  noOuter,
  type OuterConfig,
  type OuterState,
  type Place,
  type RewardDef,
  type RoundState,
  type Rules,
  resolveCycle,
  type SkillDef,
  type Vec,
} from "../src/index.ts";

/** 文字の図からマップを作る。数字は高さ、obstacles の # は障害物 */
export function mapFrom(heights: string[], obstacles: string[] = []): CenterMapDef {
  const width = heights[0]?.length ?? 0;
  const cells: CellDef[] = [];
  heights.forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      cells.push({ height: Number(row[x]), obstacle: obstacles[y]?.[x] === "#" });
    }
  });
  return { id: "test", width, depth: heights.length, cells, startSpots: [] };
}

/**
 * 文字の図から外周を作る。1行が1列（先頭が奥）、1文字が1マス。
 * w・m・s = モンスター（弱・中・強）/ b = 箱 / h = 回復 / j = 豪華な箱 /
 * . = 何もない床 / # = お片付け箱 / x = 片付けられた所。大文字（W・B など）と ! は、予告された床（! は何もない床）。
 * # がなければ、お片付け箱は場の左の外にあるものとする（左端の床が、箱までの距離1）
 */
export function outerFrom(rows: string[]): OuterState {
  const kinds: Record<string, Pick<FloorState, "kind" | "tier">> = {
    w: { kind: "mob", tier: "weak" },
    m: { kind: "mob", tier: "mid" },
    s: { kind: "mob", tier: "strong" },
    b: { kind: "box", tier: null },
    h: { kind: "heal", tier: null },
    j: { kind: "jackpot", tier: null },
  };
  const width = rows[0]?.length ?? 0;
  const depth = rows.length;
  const floors: FloorState[] = [];
  const boxCells: Vec[] = [];
  rows.forEach((row, y) => {
    [...row].forEach((letter, x) => {
      if (letter === "#") boxCells.push({ x, y });
      if (letter === "#" || letter === "x") {
        floors.push({ kind: "empty", tier: null, taken: true, tidy: "gone" });
        return;
      }
      const lower = letter.toLowerCase();
      const warned = letter === "!" || (lower !== letter && kinds[lower] !== undefined);
      const def = kinds[lower];
      floors.push(
        def
          ? { ...def, taken: false, tidy: warned ? "warned" : "standing" }
          : { kind: "empty", tier: null, taken: true, tidy: warned ? "warned" : "standing" },
      );
    });
  });
  const xs = boxCells.map((c) => c.x);
  const ys = boxCells.map((c) => c.y);
  const box =
    boxCells.length > 0
      ? {
          x: Math.min(...xs),
          y: Math.min(...ys),
          width: Math.max(...xs) - Math.min(...xs) + 1,
          depth: Math.max(...ys) - Math.min(...ys) + 1,
        }
      : { x: -1, y: 0, width: 1, depth };
  return { width, depth, box, floors, clearedAt: null };
}

export function flat(width: number, depth: number): CenterMapDef {
  return mapFrom(Array.from({ length: depth }, () => "0".repeat(width)));
}

export function skill(over: Partial<SkillDef> = {}): SkillDef {
  return {
    id: "test.skill",
    power: 3,
    minRange: 1,
    maxRange: 1,
    trajectory: "melee",
    heightReach: 1,
    area: "single",
    timing: "attack",
    needsCharge: false,
    cooldown: 0,
    effects: [],
    ...over,
  };
}

/**
 * テスト用のキャラ。構えは防御。
 * 通常攻撃: 隣の1マス（威力3）/ 技1: 山なり2〜4（威力4、待ち2）/ 技2: 突進3マス（威力4、待ち3）
 */
export function char(id: string, over: Partial<CharacterDef> = {}): CharacterDef {
  return {
    id,
    // テストでは、動物と同じ名前の武器を持たせる
    weaponId: id,
    hp: 20,
    weight: 3,
    move: 3,
    moveShape: "orthogonal",
    climb: 1,
    vision: 1,
    hpPerLevel: 2,
    stance: "guard",
    passive: null,
    skills: {
      normal: skill({ power: 3 }),
      skill1: skill({ power: 4, minRange: 2, maxRange: 4, trajectory: "arc", cooldown: 2 }),
      skill2: skill({
        power: 4,
        maxRange: 3,
        trajectory: "straight",
        timing: "move",
        cooldown: 3,
        effects: [{ kind: "dash" }],
      }),
    },
    ...over,
  };
}

/** 技だけを差し替えたキャラ */
export function withSkills(
  id: string,
  skills: Partial<CharacterDef["skills"]>,
  over: Partial<CharacterDef> = {},
): CharacterDef {
  const base = char(id, over);
  return { ...base, skills: { ...base.skills, ...skills } };
}

/**
 * 外周のテスト用の設定。何も渡さなければ、外周なし・お片付けなし。
 * 雑魚: 弱 = 体力-1・経験値+2 / 中 = -3・+4 / 強 = -5・+7。箱の中での体力は、弱4 / 中8 / 強12。
 * 箱へ入るときに失う体力: 箱までの距離1なら0、そこから2マスごとに1
 */
export const OUTER: OuterConfig = {
  width: 0,
  depth: 0,
  boxWidth: 1,
  boxDepth: 1,
  floorWeights: { mob: 45, box: 40, heal: 15 },
  jackpots: 2,
  mobWeights: {
    near: { weak: 6, mid: 3, strong: 1 },
    far: { weak: 1, mid: 3, strong: 6 },
  },
  clashDamage: 3,
  healAmount: 6,
  offerCount: 3,
  tidy: { first: 0, growth: 0, lastCycle: 0 },
  throwIn: { freeSteps: 1, stepsPerDamage: 2 },
};

/** 箱が埋まらない設定（内側の下限が、どの盤よりも大きい） */
export const NO_FILL = { minWidth: 99, minDepth: 99 };

export const COMMON_REWARDS: RewardDef[] = [
  { kind: "xp", amount: 3 },
  { kind: "heal", amount: 8 },
  { kind: "maxHp", amount: 2 },
];

export interface RuleOverrides {
  outer?: Partial<OuterConfig>;
  center?: Partial<CenterConfig>;
  level?: LevelConfig;
}

/** 設定を作る。何も渡さなければ、外周なし・降ってくるブロックなし・箱も埋まらない（戦闘だけ） */
export function rulesWith(
  characters: CharacterDef[],
  map: CenterMapDef,
  battle: Partial<BattleConfig> = {},
  over: RuleOverrides = {},
): Rules {
  return {
    config: {
      clock: {
        beatMs: 1000,
        thinkBeats: 4,
        countBeats: 3,
        lockBeats: 1,
        actionBeats: 4,
        watchBeats: 4,
        graceMs: 0,
      },
      battle: {
        startLevel: 3,
        skillUnlockLevels: { skill1: 2, skill2: 3 },
        guardDamagePercent: 50,
        highGroundRangeBonus: 1,
        forcedMoveMaxClimb: 1,
        maxCycles: 0,
        ...battle,
      },
      outer: { ...OUTER, ...over.outer },
      // 箱が埋まっていく決まりは、標準では止めておく（内側の下限を、盤より大きくする）
      center: { maxHeight: 3, blockDamage: 2, jackpots: 0, fill: NO_FILL, ...over.center },
      level: over.level ?? { xpToNext: [4, 6, 8] },
      lobby: { maxPlayers: 8, allowDuplicateCharacters: false, botFillTo: 4, nameMaxLength: 12 },
      mapId: map.id,
    },
    content: {
      // テストのキャラは、動物と武器を兼ねる。技2は、キャラ（ジョブ）の技として渡す
      characters: Object.fromEntries(
        characters.map((c) => [c.id, { ...c, skill2: c.skills.skill2 }]),
      ),
      weapons: Object.fromEntries(characters.map((c) => [c.id, c])),
      maps: { [map.id]: map },
      mobs: {
        weak: { damage: 1, xp: 2, hp: 4 },
        mid: { damage: 3, xp: 4, hp: 8 },
        strong: { damage: 5, xp: 7, hp: 12 },
      },
      rewards: { common: COMMON_REWARDS, rare: [{ kind: "maxHp", amount: 6 }] },
    },
  };
}

export interface Placement {
  id: string;
  /** 省略すると id と同じキャラ */
  characterId?: string;
  /** 中央での位置。省略すると (0,0) */
  pos?: Vec;
  /** 外周での位置。渡すと外周にいることになる */
  floor?: FloorRef;
  /** 外周にいて、まだどの床にも入っていない（最初の1手を選ぶ前） */
  waiting?: boolean;
  offer?: RewardDef[];
  hp?: number;
  level?: number;
  xp?: number;
  charged?: boolean;
}

/** 位置を直接指定して状態を作る。外周を使うときは outer を渡す */
export function stateWith(rules: Rules, placements: Placement[], outer?: OuterState): RoundState {
  const map = rules.content.maps[rules.config.mapId];
  if (!map) throw new Error("マップがありません");
  return {
    cycle: 0,
    phase: "choose",
    map: JSON.parse(JSON.stringify(map)) as CenterMapDef,
    items: [],
    mobs: [],
    drops: [],
    outer: outer ?? noOuter(),
    eliminations: [],
    result: null,
    players: placements.map((p, seat) => {
      const def = rules.content.characters[p.characterId ?? p.id];
      if (!def) throw new Error(`キャラがありません: ${p.id}`);
      return {
        id: p.id,
        characterId: def.id,
        weaponId: def.id,
        seat,
        place: (p.floor || p.waiting ? "outer" : "center") as Place,
        pos: p.pos ?? { x: 0, y: 0 },
        floor: p.floor ?? null,
        offer: p.offer ?? null,
        hp: p.hp ?? def.hp,
        maxHp: def.hp,
        level: p.level ?? rules.config.battle.startLevel,
        xp: p.xp ?? 0,
        alive: true,
        charged: p.charged ?? false,
        cooldowns: { skill1: 0, skill2: 0 },
        build: [],
      };
    }),
  };
}

/** 1サイクルぶんを解決する */
export function run(state: RoundState, choices: Choices<Choice>, rules: Rules, seed = 1) {
  return resolveCycle(state, choices, rules, createRng(seed));
}

export const f = (x: number, y: number): FloorRef => ({ x, y });

// 外周の選択を短く書くための道具
export const go = (x: number, y: number): Choice => ({ kind: "go", x, y });
export const stay: Choice = { kind: "stay" };
export const enter: Choice = { kind: "enter" };
export const pick = (index: number): Choice => ({ kind: "pick", index });

export const v = (x: number, y: number): Vec => ({ x, y });

// 行動を短く書くための道具
export const move = (x: number, y: number): ActionChoice => ({ kind: "move", to: v(x, y) });
export const attack = (x: number, y: number): ActionChoice => ({ kind: "attack", target: v(x, y) });
export const stance: ActionChoice = { kind: "stance" };
export const useSkill = (which: "skill1" | "skill2", target: Vec | null = null): ActionChoice => ({
  kind: "skill",
  skill: which,
  target,
});

export function playerOf(state: RoundState, id: string) {
  const player = state.players.find((p) => p.id === id);
  if (!player) throw new Error(`プレイヤーがいません: ${id}`);
  return player;
}

export const posOf = (state: RoundState, id: string): Vec => playerOf(state, id).pos;
export const hpOf = (state: RoundState, id: string): number => playerOf(state, id).hp;

export function eventsOf<T extends GameEvent["type"]>(
  events: GameEvent[],
  type: T,
): Extract<GameEvent, { type: T }>[] {
  return events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
}
