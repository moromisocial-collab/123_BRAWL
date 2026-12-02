import { describe, expect, test } from "vitest";
import {
  type ActionChoice,
  castContext,
  computeCells,
  keyOf,
  type RoundState,
  type Rules,
  type SkillSlot,
  targetsFrom,
} from "../src/index.ts";
import {
  attack,
  char,
  eventsOf,
  flat,
  hpOf,
  mapFrom,
  move,
  playerOf,
  posOf,
  rulesWith,
  run,
  skill,
  stance,
  stateWith,
  useSkill,
  v,
  withSkills,
} from "./helpers.ts";

function skillOf(rules: Rules, id: string, slot: SkillSlot) {
  const weapon = rules.content.weapons[id];
  const animal = rules.content.characters[id];
  if (!weapon || !animal) throw new Error(`キャラか武器がありません: ${id}`);
  return slot === "skill2" ? animal.skill2 : weapon.skills[slot];
}

/** いまの位置から狙えるマス */
function aims(state: RoundState, id: string, slot: SkillSlot, rules: Rules): string[] {
  return targetsFrom(skillOf(rules, id, slot), castContext(state, id, rules, false))
    .map(keyOf)
    .sort();
}

/** いまの位置から target を狙ったときに当たるマス */
function shape(
  state: RoundState,
  id: string,
  slot: SkillSlot,
  target: { x: number; y: number } | null,
  rules: Rules,
): string[] | null {
  const cells = computeCells(
    skillOf(rules, id, slot),
    castContext(state, id, rules, false),
    target,
  );
  return cells ? cells.map(keyOf).sort() : null;
}

const strong = (id: string, power: number) => withSkills(id, { normal: skill({ power }) });

/** 溜め型のキャラ。技2は「溜めが要る、周囲4マスの大技」 */
const mage = (id: string) =>
  withSkills(
    id,
    { skill2: skill({ power: 8, area: "around", needsCharge: true }) },
    { stance: "charge" },
  );

describe("読み合いの核: 移動は攻撃より先", () => {
  const rules = rulesWith([char("a"), char("b")], flat(5, 2));
  const face = () =>
    stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(1, 0) },
    ]);

  test("このサイクルに動いた相手には、元いたマスを狙った攻撃は当たらない", () => {
    const { state, events } = run(face(), { a: attack(1, 0), b: move(3, 0) }, rules);
    expect(hpOf(state, "b")).toBe(20);
    expect(posOf(state, "b")).toEqual(v(3, 0));
    expect(eventsOf(events, "action")).toMatchObject([{ player: "a", stage: 3, hit: false }]);
  });

  test("動かなかった相手には当たる（殴り合いは相打ち）", () => {
    const { state } = run(face(), { a: attack(1, 0), b: attack(0, 0) }, rules);
    expect(hpOf(state, "a")).toBe(17);
    expect(hpOf(state, "b")).toBe(17);
  });

  test("動いてくる先を読んで置いた攻撃は当たる", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(3, 0) },
    ]);
    const { state: next } = run(state, { a: move(2, 0), b: attack(2, 0) }, rules);
    expect(posOf(next, "a")).toEqual(v(2, 0));
    expect(hpOf(next, "a")).toBe(17);
  });
});

describe("構え: 防御", () => {
  const rules = rulesWith([strong("a", 5), char("b")], flat(3, 1));
  const face = () =>
    stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(1, 0) },
    ]);

  test("防御したサイクルに受けるダメージが半分になる（端数は切り上げ）", () => {
    const { state, events } = run(face(), { a: attack(1, 0), b: stance }, rules);
    expect(hpOf(state, "b")).toBe(17);
    expect(eventsOf(events, "damage")).toMatchObject([{ player: "b", amount: 3, guarded: true }]);
    expect(eventsOf(events, "guard")).toMatchObject([{ player: "b", stage: 0 }]);
  });

  test("選択がない人、形のおかしい選択は、構えになる", () => {
    const { events } = run(face(), { a: { kind: "fly" } as unknown as ActionChoice }, rules);
    expect(
      eventsOf(events, "guard")
        .map((e) => e.player)
        .sort(),
    ).toEqual(["a", "b"]);
  });
});

describe("構え: 溜める", () => {
  const rules = rulesWith([mage("m"), char("b")], flat(5, 1));

  test("溜めると溜め状態になり、全員に見える", () => {
    const state = stateWith(rules, [
      { id: "m", pos: v(0, 0) },
      { id: "b", pos: v(4, 0) },
    ]);
    const { state: next, events } = run(state, { m: stance }, rules);
    expect(playerOf(next, "m").charged).toBe(true);
    expect(eventsOf(events, "charge")).toMatchObject([{ player: "m", stage: 0 }]);
  });

  test("溜めが要る技は、溜まっていなければ使えない（構えになり、溜まる）", () => {
    const state = stateWith(rules, [
      { id: "m", pos: v(1, 0) },
      { id: "b", pos: v(2, 0) },
    ]);
    const { state: next, events } = run(state, { m: useSkill("skill2"), b: attack(3, 0) }, rules);
    expect(hpOf(next, "b")).toBe(20);
    expect(eventsOf(events, "action").map((e) => e.player)).toEqual(["b"]);
    expect(playerOf(next, "m").charged).toBe(true);
  });

  test("溜める → 大技。溜めは使い切る", () => {
    let state = stateWith(rules, [
      { id: "m", pos: v(1, 0) },
      { id: "b", pos: v(3, 0) },
    ]);
    // 1サイクル目: m は溜める。b は隣まで近づく
    state = run(state, { m: stance, b: move(2, 0) }, rules).state;
    expect(playerOf(state, "m").charged).toBe(true);
    // 2小節目: m は大技。b は殴る（動かないので大技が当たる）
    const { state: next, events } = run(state, { m: useSkill("skill2"), b: attack(1, 0) }, rules);
    expect(hpOf(next, "b")).toBe(12);
    expect(playerOf(next, "m").charged).toBe(false);
    expect(eventsOf(events, "action").find((e) => e.player === "m")).toMatchObject({
      action: "skill2",
      stage: 3,
      hit: true,
    });
  });

  test("溜めは持ち歩ける（撃たずに移動しても残る）", () => {
    const state = stateWith(rules, [
      { id: "m", pos: v(0, 0), charged: true },
      { id: "b", pos: v(4, 0) },
    ]);
    const { state: next } = run(state, { m: move(2, 0) }, rules);
    expect(posOf(next, "m")).toEqual(v(2, 0));
    expect(playerOf(next, "m").charged).toBe(true);
  });

  test("攻撃を受けると、溜めは解ける（溜めている最中でも）", () => {
    const state = stateWith(rules, [
      { id: "m", pos: v(1, 0) },
      { id: "b", pos: v(2, 0) },
    ]);
    const { state: next, events } = run(state, { m: stance, b: attack(1, 0) }, rules);
    expect(hpOf(next, "m")).toBe(17);
    expect(playerOf(next, "m").charged).toBe(false);
    expect(eventsOf(events, "chargeLost")).toMatchObject([{ player: "m", stage: 3 }]);
  });

  test("溜めていれば、大技の前に逃げられると当たらない", () => {
    const state = stateWith(rules, [
      { id: "m", pos: v(1, 0), charged: true },
      { id: "b", pos: v(2, 0) },
    ]);
    const { state: next } = run(state, { m: useSkill("skill2"), b: move(4, 0) }, rules);
    expect(hpOf(next, "b")).toBe(20);
    expect(playerOf(next, "m").charged).toBe(false);
  });
});

describe("優先度: 先制の技は移動より先", () => {
  const pull = skill({
    power: 2,
    minRange: 2,
    maxRange: 3,
    trajectory: "straight",
    timing: "first",
    cooldown: 3,
    effects: [{ kind: "pull" }],
  });
  const root = skill({
    power: 1,
    minRange: 2,
    maxRange: 4,
    trajectory: "arc",
    timing: "first",
    cooldown: 3,
    effects: [{ kind: "root" }],
  });

  test("引き寄せは、逃げようとした相手を動く前に捕まえる", () => {
    const rules = rulesWith([withSkills("a", { skill1: pull }), char("b")], flat(6, 1));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(3, 0) },
    ]);
    const { state: next, events } = run(
      state,
      { a: useSkill("skill1", v(3, 0)), b: move(5, 0) },
      rules,
    );
    expect(posOf(next, "b")).toEqual(v(1, 0));
    expect(hpOf(next, "b")).toBe(18);
    expect(eventsOf(events, "rooted")).toMatchObject([{ player: "b", by: "a", stage: 1 }]);
    expect(eventsOf(events, "displaced")).toHaveLength(2);
    expect(eventsOf(events, "displaced")[0]).toMatchObject({ cause: "pull", stage: 1 });
    expect(eventsOf(events, "moved")).toEqual([]);
  });

  test("足止めされた相手は、そのサイクルは動けない。そこを狙った攻撃が当たる", () => {
    const rules = rulesWith([withSkills("a", { skill1: root }), char("b"), char("c")], flat(6, 2));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(3, 0) },
      { id: "c", pos: v(4, 0) },
    ]);
    const { state: next } = run(
      state,
      { a: useSkill("skill1", v(3, 0)), b: move(3, 1), c: attack(3, 0) },
      rules,
    );
    expect(posOf(next, "b")).toEqual(v(3, 0));
    expect(hpOf(next, "b")).toBe(20 - 1 - 3);
  });

  test("足止めされると、突進も出ない", () => {
    const rules = rulesWith([withSkills("a", { skill1: root }), char("b")], flat(6, 1));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(3, 0) },
    ]);
    const { state: next, events } = run(
      state,
      { a: useSkill("skill1", v(3, 0)), b: useSkill("skill2", v(1, 0)) },
      rules,
    );
    expect(posOf(next, "b")).toEqual(v(3, 0));
    expect(eventsOf(events, "displaced")).toEqual([]);
    expect(hpOf(next, "a")).toBe(20);
  });
});

describe("脱落", () => {
  test("先の段で倒れた人の、後の段の行動は出ない", () => {
    const rules = rulesWith([char("a"), strong("b", 9)], flat(3, 1));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(1, 0), hp: 2 },
    ]);
    // a の突進（移動の段）が b を倒す。b の攻撃（攻撃の段）は出ない
    const { state: next, events } = run(
      state,
      { a: useSkill("skill2", v(1, 0)), b: attack(0, 0) },
      rules,
    );
    expect(eventsOf(events, "eliminated")).toMatchObject([{ player: "b", by: ["a"], stage: 2 }]);
    expect(hpOf(next, "a")).toBe(20);
    expect(eventsOf(events, "action").map((e) => e.player)).toEqual(["a"]);
    expect(next.result).toEqual({ reason: "lastStanding", ranking: [["a"], ["b"]] });
    expect(next.phase).toBe("finished");
  });

  test("同じ段の攻撃は同時に当たる（相打ちは同順位）", () => {
    const rules = rulesWith([strong("a", 9), strong("b", 9)], flat(3, 1));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0), hp: 1 },
      { id: "b", pos: v(1, 0), hp: 1 },
    ]);
    const { state: next } = run(state, { a: attack(1, 0), b: attack(0, 0) }, rules);
    expect(next.result).toEqual({ reason: "lastStanding", ranking: [["a", "b"]] });
  });
});

describe("攻撃の形", () => {
  const shapes = withSkills("a", {
    normal: skill({ area: "sweep" }),
    skill1: skill({ minRange: 2, maxRange: 4, trajectory: "arc", area: "square" }),
    skill2: skill({ minRange: 2, maxRange: 4, trajectory: "arc", area: "blast" }),
  });
  const rules = rulesWith([shapes, char("b")], flat(5, 5));
  const state = stateWith(rules, [{ id: "a", pos: v(2, 2) }]);

  test("薙ぎ払いは、狙ったマスとその左右に当たる。斜めには振れない", () => {
    expect(shape(state, "a", "normal", v(2, 1), rules)).toEqual(["1,1", "2,1", "3,1"]);
    expect(shape(state, "a", "normal", v(3, 2), rules)).toEqual(["3,1", "3,2", "3,3"]);
    expect(aims(state, "a", "normal", rules)).toEqual(["1,2", "2,1", "2,3", "3,2"]);
  });

  test("広い爆発は3×3、爆発は狙ったマスと上下左右。マップの外は含まない", () => {
    expect(shape(state, "a", "skill1", v(2, 0), rules)).toEqual([
      "1,0",
      "1,1",
      "2,0",
      "2,1",
      "3,0",
      "3,1",
    ]);
    expect(shape(state, "a", "skill2", v(4, 2), rules)).toEqual(["3,2", "4,1", "4,2", "4,3"]);
  });

  test("周囲に当たる技は、狙うマスが要らない", () => {
    const spinner = withSkills("a", { normal: skill({ area: "around" }) });
    const r = rulesWith([spinner], flat(3, 3));
    const s = stateWith(r, [{ id: "a", pos: v(1, 1) }]);
    expect(shape(s, "a", "normal", null, r)).toEqual(["0,1", "1,0", "1,2", "2,1"]);
  });

  test("範囲が一列の技は、列にいる全員に当たる", () => {
    const pierce = skill({ power: 4, maxRange: 3, trajectory: "straight", area: "line" });
    const r = rulesWith([withSkills("a", { normal: pierce }), char("b"), char("c")], flat(5, 1));
    const s = stateWith(r, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(1, 0) },
      { id: "c", pos: v(3, 0) },
    ]);
    const { state: next } = run(s, { a: attack(1, 0), b: attack(2, 0), c: attack(2, 0) }, r);
    expect(hpOf(next, "b")).toBe(16);
    expect(hpOf(next, "c")).toBe(16);
  });
});

describe("弾道と高低差", () => {
  test("近接は2段以上の高低差には届かない。段差補正があれば届く", () => {
    const map = mapFrom(["02"]);
    const short = rulesWith([char("a")], map);
    const long = rulesWith(
      [withSkills("a", { normal: skill({ heightReach: 2, maxRange: 2 }) })],
      map,
    );
    const place = [{ id: "a", pos: v(0, 0) }];
    expect(aims(stateWith(short, place), "a", "normal", short)).toEqual([]);
    expect(aims(stateWith(long, place), "a", "normal", long)).toEqual(["1,0"]);
  });

  test("山なりは障害物を越える。最小射程より近いマスは狙えない", () => {
    const rules = rulesWith([char("a")], mapFrom(["00000"], [".#..."]));
    const state = stateWith(rules, [{ id: "a", pos: v(0, 0) }]);
    expect(aims(state, "a", "skill1", rules)).toEqual(["2,0", "3,0", "4,0"]);
  });

  test("高い側から低い側へは、山なりの射程が1伸びる", () => {
    const rules = rulesWith([char("a")], mapFrom(["100000"]));
    const high = stateWith(rules, [{ id: "a", pos: v(0, 0) }]);
    const low = stateWith(rules, [{ id: "a", pos: v(5, 0) }]);
    expect(aims(high, "a", "skill1", rules)).toContain("5,0");
    expect(aims(low, "a", "skill1", rules)).not.toContain("0,0");
  });

  test("直線は障害物、自分より高い地形、手前のキャラで切れる", () => {
    const shot = skill({ power: 3, maxRange: 4, trajectory: "straight" });
    const shooter = withSkills("a", { normal: shot });
    const rock = rulesWith([shooter], mapFrom(["00000"], ["..#.."]));
    const hill = rulesWith([shooter], mapFrom(["00100"]));
    const place = [{ id: "a", pos: v(0, 0) }];
    expect(aims(stateWith(rock, place), "a", "normal", rock)).toEqual(["1,0"]);
    expect(aims(stateWith(hill, place), "a", "normal", hill)).toEqual(["1,0"]);

    const open = rulesWith([shooter, char("b"), char("c")], flat(5, 1));
    const crowded = stateWith(open, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(2, 0) },
      { id: "c", pos: v(3, 0) },
    ]);
    // 奥の c を狙っても、手前の b に当たる
    const { state: next } = run(
      crowded,
      { a: attack(3, 0), b: attack(1, 0), c: attack(4, 0) },
      open,
    );
    expect(hpOf(next, "b")).toBe(17);
    expect(hpOf(next, "c")).toBe(20);
  });
});

describe("突進と押し出し", () => {
  const shove = skill({
    power: 4,
    maxRange: 3,
    trajectory: "straight",
    timing: "move",
    cooldown: 3,
    effects: [{ kind: "dash" }, { kind: "push", distance: 1 }],
  });

  test("突進は移動の段に進む。動かない相手にぶつかると、手前で止まってダメージ", () => {
    const rules = rulesWith([char("a"), char("b")], flat(6, 1));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(2, 0) },
    ]);
    const { state: next, events } = run(
      state,
      { a: useSkill("skill2", v(3, 0)), b: attack(3, 0) },
      rules,
    );
    expect(posOf(next, "a")).toEqual(v(1, 0));
    expect(hpOf(next, "b")).toBe(16);
    expect(eventsOf(events, "action")[0]).toMatchObject({ player: "a", stage: 2, hit: true });
    expect(eventsOf(events, "displaced")[0]).toMatchObject({ cause: "dash", stage: 2 });
  });

  test("突進は、同じサイクルに動いた相手にはかわされる", () => {
    const rules = rulesWith([char("a"), char("b")], flat(6, 1));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(2, 0) },
    ]);
    const { state: next } = run(state, { a: useSkill("skill2", v(3, 0)), b: move(4, 0) }, rules);
    expect(posOf(next, "a")).toEqual(v(3, 0));
    expect(posOf(next, "b")).toEqual(v(4, 0));
    expect(hpOf(next, "b")).toBe(20);
  });

  test("押す効果が付いた突進は、ぶつかった相手を1マス押す。障害物があれば押せない", () => {
    const open = rulesWith([withSkills("a", { skill2: shove }), char("b")], flat(5, 1));
    const wall = rulesWith(
      [withSkills("a", { skill2: shove }), char("b")],
      mapFrom(["0000"], ["...#"]),
    );
    const place = [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(2, 0) },
    ];
    const pushed = run(stateWith(open, place), { a: useSkill("skill2", v(3, 0)) }, open);
    expect(posOf(pushed.state, "a")).toEqual(v(1, 0));
    expect(posOf(pushed.state, "b")).toEqual(v(3, 0));
    const stuck = run(stateWith(wall, place), { a: useSkill("skill2", v(2, 0)) }, wall);
    expect(posOf(stuck.state, "b")).toEqual(v(2, 0));
  });
});

describe("再使用待ちと解放", () => {
  test("すぐ出せる技を使うと、待ちのサイクル数だけ使えなくなる", () => {
    const rules = rulesWith([char("a"), char("b")], flat(9, 1));
    let state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(8, 0) },
    ]);
    const waits: number[] = [];
    // 1サイクル目に技1（待ち2）を使い、以降は何もしない
    for (let i = 0; i < 4; i++) {
      state = run(state, i === 0 ? { a: useSkill("skill1", v(3, 0)) } : {}, rules).state;
      waits.push(state.players[0]?.cooldowns.skill1 ?? -1);
    }
    expect(waits).toEqual([2, 1, 0, 0]);
  });

  test("待ち中の技や、解放されていない技を選ぶと、構えになる", () => {
    const rules = rulesWith([char("a"), char("b")], flat(9, 1), { startLevel: 1 });
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(3, 0) },
    ]);
    const { state: next, events } = run(state, { a: useSkill("skill1", v(3, 0)) }, rules);
    expect(hpOf(next, "b")).toBe(20);
    expect(eventsOf(events, "guard").map((e) => e.player)).toContain("a");
  });
});
