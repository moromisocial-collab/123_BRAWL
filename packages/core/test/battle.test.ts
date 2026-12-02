import { describe, expect, test } from "vitest";
import {
  createRng,
  createRound,
  nextFloat,
  nextInt,
  playerView,
  resolveCycle,
  shuffled,
} from "../src/index.ts";
import { char, flat, rulesWith, run, skill, stateWith, v, withSkills } from "./helpers.ts";

describe("乱数器", () => {
  test("同じシードなら同じ列になる", () => {
    const a = createRng(42);
    const b = createRng(42);
    const listA = Array.from({ length: 20 }, () => nextFloat(a));
    const listB = Array.from({ length: 20 }, () => nextFloat(b));
    expect(listA).toEqual(listB);
    expect(new Set(listA).size).toBeGreaterThan(15);
    expect(listA.every((n) => n >= 0 && n < 1)).toBe(true);
  });

  test("シードが違えば違う列になる", () => {
    expect(nextFloat(createRng(1))).not.toBe(nextFloat(createRng(2)));
  });

  test("整数と並べ替え", () => {
    const rng = createRng(7);
    const ints = Array.from({ length: 100 }, () => nextInt(rng, 3));
    expect(ints.every((n) => n === 0 || n === 1 || n === 2)).toBe(true);
    const items = [1, 2, 3, 4, 5];
    expect(shuffled(createRng(7), items).sort()).toEqual(items);
    expect(shuffled(createRng(7), items)).toEqual(shuffled(createRng(7), items));
  });
});

describe("戦闘の開始", () => {
  const map = { ...flat(5, 5), startSpots: [v(0, 0), v(4, 0), v(0, 4), v(4, 4)] };
  const rules = rulesWith([char("a"), char("b")], map);
  const setup = {
    players: [
      { id: "p1", characterId: "a", weaponId: "a" },
      { id: "p2", characterId: "b", weaponId: "b" },
      { id: "p3", characterId: "a", weaponId: "a" },
    ],
  };

  test("同じシードなら同じ配置になる", () => {
    expect(createRound(setup, rules, createRng(5))).toEqual(
      createRound(setup, rules, createRng(5)),
    );
  });

  test("全員が別々の開始位置に立ち、体力は満タン、溜めはない", () => {
    const state = createRound(setup, rules, createRng(5));
    const spots = new Set(state.players.map((p) => `${p.pos.x},${p.pos.y}`));
    expect(spots.size).toBe(3);
    expect(state.players.every((p) => p.hp === 20 && p.alive && !p.charged)).toBe(true);
    expect(state.phase).toBe("choose");
  });
});

describe("動物と武器", () => {
  const map = { ...flat(5, 5), startSpots: [v(0, 0), v(4, 0)] };
  // a: 体力30の動物 + 構えが防御の武器 / b: 体力20の動物 + 構えが溜めるの武器（威力7の通常攻撃）
  const tough = char("a", { hp: 30 });
  const charger = withSkills("b", { normal: skill({ power: 7 }) }, { stance: "charge" });
  const rules = rulesWith([tough, charger], map);

  test("動物と武器は、別々に組み合わせられる。体力は動物、構えと技は武器で決まる", () => {
    const state = createRound(
      {
        players: [
          { id: "p1", characterId: "a", weaponId: "b" },
          { id: "p2", characterId: "b", weaponId: "a" },
        ],
      },
      rules,
      createRng(1),
    );
    expect(state.players.map((p) => [p.characterId, p.weaponId, p.maxHp])).toEqual([
      ["a", "b", 30],
      ["b", "a", 20],
    ]);
    const mine = playerView(state, "p1", rules).me.character;
    expect(mine).toMatchObject({ id: "a", weaponId: "b", hp: 30, stance: "charge" });
    expect(mine.skills.normal.power).toBe(7);
    // 持っている武器は、相手からも見える
    const seen = playerView(state, "p2", rules).players.find((p) => p.id === "p1");
    expect(seen).toMatchObject({ characterId: "a", weaponId: "b" });
  });

  test("ない武器では始められない", () => {
    const setup = {
      players: [
        { id: "p1", characterId: "a", weaponId: "いない" },
        { id: "p2", characterId: "b", weaponId: "b" },
      ],
    };
    expect(() => createRound(setup, rules, createRng(1))).toThrow();
  });
});

describe("決着", () => {
  test("サイクル数の上限に達したら、残り体力が多い順で打ち切る", () => {
    const rules = rulesWith([char("a"), char("b"), char("c")], flat(9, 1), { maxCycles: 1 });
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0), hp: 5 },
      { id: "b", pos: v(4, 0), hp: 9 },
      { id: "c", pos: v(8, 0), hp: 5 },
    ]);
    const { state: next, events } = run(state, {}, rules);
    expect(next.result).toEqual({ reason: "timeLimit", ranking: [["b"], ["a", "c"]] });
    expect(next.phase).toBe("finished");
    expect(events.at(-1)).toMatchObject({ type: "roundEnded" });
    // 決着した後は解決できない
    expect(() => resolveCycle(next, {}, rules, createRng(1))).toThrow();
  });
});

describe("プレイヤーに見せる情報", () => {
  const turtle = char("b", { passive: { kind: "blockZone", range: 1 } });
  const mage = withSkills(
    "a",
    { skill2: skill({ area: "around", needsCharge: true }) },
    { stance: "charge" },
  );
  const rules = rulesWith([mage, turtle], flat(5, 1));
  const place = [
    { id: "a", pos: v(0, 0) },
    { id: "b", pos: v(3, 0), charged: true },
  ];

  test("他人の最大体力・重さ・再使用待ちは含まれない。溜め状態は見える", () => {
    const view = playerView(stateWith(rules, place), "a", rules);
    const other = view.players.find((p) => p.id === "b");
    expect(Object.keys(other ?? {}).sort()).toEqual([
      "alive",
      "characterId",
      "charged",
      "floor",
      "hp",
      "id",
      "place",
      "pos",
      "weaponId",
    ]);
    expect(other?.charged).toBe(true);
  });

  test("自分のキャラの性能、技の状態、足が止まるマスが入る", () => {
    const view = playerView(stateWith(rules, place), "a", rules);
    expect(view.me.character.id).toBe("a");
    expect(view.skills).toEqual([
      { skill: "skill1", availability: "ok", cooldownLeft: 0, unlockLevel: 2 },
      { skill: "skill2", availability: "needsCharge", cooldownLeft: 0, unlockLevel: 3 },
    ]);
    expect(view.zone.map((c) => `${c.x},${c.y}`).sort()).toEqual(["2,0", "3,-1", "3,1", "4,0"]);
  });

  test("脱落した人には選択肢が出ない", () => {
    const state = stateWith(rules, place);
    const dead = state.players[0];
    if (dead) dead.alive = false;
    const view = playerView(state, "a", rules);
    expect(view.skills).toEqual([]);
    expect(view.zone).toEqual([]);
  });
});
