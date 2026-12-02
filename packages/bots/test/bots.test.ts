import {
  type CharacterDef,
  type Choice,
  createRng,
  createRound,
  nextFloat,
  playerView,
  type Rules,
  resolveCycle,
  type SkillDef,
} from "@brawl/core";
import { describe, expect, test } from "vitest";
import { createSimpleBot } from "../src/index.ts";

function skill(id: string, over: Partial<SkillDef> = {}): SkillDef {
  return {
    id,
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

/** 溜め型のキャラ */
const fighter: CharacterDef = {
  id: "fighter",
  weaponId: "fighter",
  hp: 10,
  weight: 3,
  move: 2,
  moveShape: "orthogonal",
  climb: 1,
  vision: 1,
  hpPerLevel: 2,
  stance: "charge",
  passive: null,
  skills: {
    normal: skill("fighter.normal"),
    skill1: skill("fighter.skill1", { power: 5, cooldown: 2 }),
    skill2: skill("fighter.skill2", { power: 8, area: "around", needsCharge: true }),
  },
};

const rules: Rules = {
  content: {
    characters: { fighter: { ...fighter, skill2: fighter.skills.skill2 } },
    weapons: { fighter },
    maps: {
      line: {
        id: "line",
        width: 8,
        depth: 1,
        cells: Array.from({ length: 8 }, () => ({ height: 0, obstacle: false })),
        startSpots: [
          { x: 0, y: 0 },
          { x: 7, y: 0 },
        ],
      },
    },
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
  },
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
    },
    outer: {
      width: 0,
      depth: 0,
      boxWidth: 1,
      boxDepth: 1,
      floorWeights: { mob: 45, box: 40, heal: 15 },
      jackpots: 0,
      mobWeights: {
        near: { weak: 1, mid: 1, strong: 1 },
        far: { weak: 1, mid: 1, strong: 1 },
      },
      clashDamage: 3,
      healAmount: 6,
      offerCount: 3,
      tidy: { first: 1, growth: 1, lastCycle: 6 },
      throwIn: { freeSteps: 1, stepsPerDamage: 2 },
    },
    center: { maxHeight: 3, blockDamage: 2, jackpots: 0, fill: { minWidth: 99, minDepth: 99 } },
    level: { xpToNext: [4, 6] },
    lobby: { maxPlayers: 8, allowDuplicateCharacters: false, botFillTo: 4, nameMaxLength: 12 },
    mapId: "line",
  },
};

const setup = {
  players: [
    { id: "a", characterId: "fighter", weaponId: "fighter" },
    { id: "b", characterId: "fighter", weaponId: "fighter" },
  ],
};

const attacks = (action: Choice | undefined): boolean =>
  action?.kind === "attack" || action?.kind === "skill";

describe("単純なボット", () => {
  const bot = createSimpleBot(rules);

  function adjacent() {
    const state = createRound(setup, rules, createRng(1));
    const [a, b] = state.players;
    if (!a || !b) throw new Error("プレイヤーがいません");
    a.pos = { x: 3, y: 0 };
    b.pos = { x: 4, y: 0 };
    return state;
  }

  test("敵が遠いときは攻撃しない（近づくか、溜める）", () => {
    const rng = createRng(1);
    const state = createRound(setup, rules, createRng(1));
    const actions = Array.from({ length: 30 }, () =>
      bot.chooseAction(playerView(state, "a", rules), () => nextFloat(rng)),
    );
    expect(actions.some(attacks)).toBe(false);
    expect(actions.some((a) => a?.kind === "move")).toBe(true);
    expect(actions.some((a) => a?.kind === "stance")).toBe(true);
  });

  test("敵が隣にいるときは、手を変えながら攻撃する", () => {
    const state = adjacent();
    const rng = createRng(3);
    const actions = Array.from({ length: 60 }, () =>
      bot.chooseAction(playerView(state, "a", rules), () => nextFloat(rng)),
    );
    expect(actions.filter(attacks).length).toBeGreaterThan(20);
    // いつも同じ手にはならない
    expect(new Set(actions.map((a) => a?.kind)).size).toBeGreaterThan(2);
    // どの行動も、そのまま解決できる
    for (const action of actions) {
      expect(() => resolveCycle(state, { a: action }, rules, createRng(1))).not.toThrow();
    }
  });

  test("溜まっているときは、溜めが要る技も候補に入る", () => {
    const state = adjacent();
    const me = state.players[0];
    if (me) me.charged = true;
    const rng = createRng(5);
    const actions = Array.from({ length: 60 }, () =>
      bot.chooseAction(playerView(state, "a", rules), () => nextFloat(rng)),
    );
    expect(actions.some((a) => a?.kind === "skill" && a.skill === "skill2")).toBe(true);
    // もう溜まっているので、溜め直しはしない
    expect(actions.some((a) => a?.kind === "stance")).toBe(false);
  });

  test("同じ乱数なら同じ行動を選ぶ", () => {
    const state = createRound(setup, rules, createRng(1));
    const view = playerView(state, "a", rules);
    const first = createRng(9);
    const second = createRng(9);
    expect(bot.chooseAction(view, () => nextFloat(first))).toEqual(
      bot.chooseAction(view, () => nextFloat(second)),
    );
  });
});

describe("箱の中の物・雑魚・降ってくるブロックと、ボット", () => {
  const bot = createSimpleBot(rules);
  /** 開始位置は、a が左端 (0,0)、b が右端 (7,0) */
  const start = () => createRound(setup, rules, createRng(1));
  const choose = (state: ReturnType<typeof start>, seed: number, times: number) => {
    const rng = createRng(seed);
    return Array.from({ length: times }, () =>
      bot.chooseAction(playerView(state, "a", rules), () => nextFloat(rng)),
    );
  };

  test("降ってくるブロックの影の上にいるときは、ほとんどの場合、影の外へ動く", () => {
    const state = start();
    const a = state.players[0];
    if (!a) throw new Error("プレイヤーがいません");
    state.drops = [{ pos: { ...a.pos }, from: { x: 0, y: 0 } }];
    const actions = choose(state, 2, 40);
    const fled = actions.filter(
      (action) => action?.kind === "move" && (action.to.x !== a.pos.x || action.to.y !== a.pos.y),
    );
    expect(fled.length).toBeGreaterThan(25);
  });

  test("近くに物があれば、拾いに行く", () => {
    const state = start();
    const a = state.players[0];
    if (!a) throw new Error("プレイヤーがいません");
    const item = { x: a.pos.x === 0 ? 2 : a.pos.x - 2, y: 0 };
    state.items = [{ pos: item, kind: "box" }];
    const actions = choose(state, 3, 40);
    const picked = actions.filter(
      (action) => action?.kind === "move" && action.to.x === item.x && action.to.y === item.y,
    );
    expect(picked.length).toBeGreaterThan(20);
  });

  test("相手が遠くても、届く雑魚は殴る。雑魚のいるマスへは動かない", () => {
    const state = start();
    const a = state.players[0];
    if (!a) throw new Error("プレイヤーがいません");
    const next = { x: a.pos.x === 0 ? 1 : a.pos.x - 1, y: 0 };
    state.mobs = [{ id: "m", pos: next, tier: "weak", hp: 4, maxHp: 4 }];
    const actions = choose(state, 4, 60);
    expect(actions.filter(attacks).length).toBeGreaterThan(5);
    for (const action of actions) {
      if (action?.kind === "move") expect(action.to).not.toEqual(next);
      expect(() => resolveCycle(state, { a: action }, rules, createRng(1))).not.toThrow();
    }
  });
});

describe("外周でのボット", () => {
  const outerRules: Rules = {
    ...rules,
    config: {
      ...rules.config,
      battle: { ...rules.config.battle, startLevel: 1, maxCycles: 40 },
      outer: { ...rules.config.outer, width: 5, depth: 3 },
    },
  };
  const bot = createSimpleBot(outerRules);

  test("最初の1手も、その後も、選べる動きだけを選ぶ", () => {
    let state = createRound(setup, outerRules, createRng(2));
    const rng = createRng(4);
    for (let cycle = 0; cycle < 3; cycle++) {
      const view = playerView(state, "a", outerRules);
      if (view.place !== "outer") break;
      for (let i = 0; i < 20; i++) {
        const choice = bot.chooseAction(view, () => nextFloat(rng));
        // 箱を開けた後は、提示されたものから選ぶ番になる
        if (view.outer.offer) expect(choice?.kind).toBe("pick");
        else expect(view.outer.moves.map((m) => m.choice)).toContainEqual(choice);
      }
      const choice = bot.chooseAction(view, () => nextFloat(rng));
      state = resolveCycle(
        state,
        { a: choice, b: { kind: "stay" } },
        outerRules,
        createRng(1),
      ).state;
    }
  });

  test("予告された床には、ほとんど残らない", () => {
    const state = createRound(setup, outerRules, createRng(2));
    const me = state.players[0];
    if (!me) throw new Error("プレイヤーがいません");
    me.floor = { x: 0, y: 0 };
    const here = state.outer.floors[0];
    if (!here) throw new Error("床がありません");
    here.tidy = "warned";
    here.taken = true;
    const view = playerView(state, "a", outerRules);
    expect(view.outer.moves.find((m) => m.choice.kind === "stay")?.warned).toBe(true);
    const rng = createRng(6);
    const choices = Array.from({ length: 60 }, () => bot.chooseAction(view, () => nextFloat(rng)));
    expect(choices.filter((c) => c?.kind === "stay").length).toBeLessThanOrEqual(3);
  });

  test("提示されたものがあれば、どれかを取る", () => {
    const state = createRound(setup, outerRules, createRng(2));
    const me = state.players[0];
    if (!me) throw new Error("プレイヤーがいません");
    me.floor = { x: 0, y: 0 };
    me.hp = 3;
    me.offer = [
      { kind: "xp", amount: 3 },
      { kind: "heal", amount: 8 },
    ];
    const choice = bot.chooseAction(playerView(state, "a", outerRules), () => 0.5);
    // 体力が減っているので、回復を取る
    expect(choice).toEqual({ kind: "pick", index: 1 });
  });

  test("ボット同士で、外周から箱の中の決着まで進む", () => {
    for (const seed of [1, 2, 3]) {
      let state = createRound(setup, outerRules, createRng(seed));
      const rng = createRng(seed + 100);
      for (let i = 0; i < 60 && state.phase !== "finished"; i++) {
        const choices: Record<string, Choice | undefined> = {};
        for (const player of state.players) {
          choices[player.id] = bot.chooseAction(playerView(state, player.id, outerRules), () =>
            nextFloat(rng),
          );
        }
        state = resolveCycle(state, choices, outerRules, createRng(seed + i)).state;
      }
      expect(state.phase).toBe("finished");
      // 外周の床は、6サイクル目までにすべて片付けられている
      expect(state.outer.clearedAt).not.toBeNull();
    }
  });
});
