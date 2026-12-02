import { describe, expect, test } from "vitest";
import { characterOf } from "../src/index.ts";
import {
  attack,
  char,
  eventsOf,
  f,
  flat,
  go,
  hpOf,
  move,
  outerFrom,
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

describe("キャラと武器の組み合わせ", () => {
  test("通常攻撃と技1は武器、技2はキャラ（ジョブ）のものになる", () => {
    const a = withSkills("a", {
      normal: skill({ id: "a.normal" }),
      skill1: skill({ id: "a.skill1" }),
      skill2: skill({ id: "a.skill2" }),
    });
    const b = withSkills("b", {
      normal: skill({ id: "b.normal" }),
      skill1: skill({ id: "b.skill1" }),
      skill2: skill({ id: "b.skill2" }),
    });
    const rules = rulesWith([a, b], flat(3, 1));
    const state = stateWith(rules, [{ id: "a" }, { id: "b", pos: v(2, 0) }]);
    // a のキャラに、b の武器を持たせる
    playerOf(state, "a").weaponId = "b";
    const def = characterOf(rules, playerOf(state, "a"));
    expect(def.weaponId).toBe("b");
    expect(def.skills.normal.id).toBe("b.normal");
    expect(def.skills.skill1.id).toBe("b.skill1");
    expect(def.skills.skill2.id).toBe("a.skill2");
  });
});

describe("体力を払う技（捨て身の突進）", () => {
  const reckless = skill({
    power: 7,
    maxRange: 3,
    trajectory: "straight",
    timing: "move",
    cooldown: 3,
    effects: [{ kind: "dash" }, { kind: "selfCost", amount: 2 }],
  });
  const rules = rulesWith([withSkills("a", { skill2: reckless }), char("b")], flat(5, 1));

  test("出すときに体力を払い、ぶつかった相手にダメージを与える", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(2, 0) },
    ]);
    // 選ばなかった人は構え（防御）になるので、b には空振りの攻撃を選ばせる
    const choices = { a: useSkill("skill2", v(2, 0)), b: attack(3, 0) };
    const { state: next, events } = run(state, choices, rules);
    expect(hpOf(next, "a")).toBe(18);
    expect(hpOf(next, "b")).toBe(13);
    expect(eventsOf(events, "damage")).toMatchObject([
      { player: "a", by: "a", amount: 2, hpAfter: 18, stage: 2 },
      { player: "b", by: "a", amount: 7, hpAfter: 13, stage: 2 },
    ]);
  });

  test("払う体力は、1より下には下がらない（払えるぶんだけ払う）", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0), hp: 2 },
      { id: "b", pos: v(2, 0) },
    ]);
    const choices = { a: useSkill("skill2", v(2, 0)), b: attack(3, 0) };
    const { state: next } = run(state, choices, rules);
    expect(hpOf(next, "a")).toBe(1);
    expect(playerOf(next, "a").alive).toBe(true);
    expect(hpOf(next, "b")).toBe(13);
  });
});

describe("自分を回復する技（怪しい薬）", () => {
  const potion = skill({
    power: 0,
    area: "self",
    cooldown: 4,
    effects: [{ kind: "heal", amount: 5 }],
  });
  const rules = rulesWith([withSkills("a", { skill2: potion }), char("b")], flat(5, 1));

  test("狙うマスなしで出せて、体力が回復する。空振りにはならない", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0), hp: 12 },
      { id: "b", pos: v(4, 0) },
    ]);
    const { state: next, events } = run(state, { a: useSkill("skill2") }, rules);
    expect(hpOf(next, "a")).toBe(17);
    expect(eventsOf(events, "action").find((e) => e.player === "a")).toMatchObject({
      action: "skill2",
      target: null,
      cells: [v(0, 0)],
      hit: true,
      stage: 3,
    });
    expect(eventsOf(events, "healed")).toEqual([
      { type: "healed", player: "a", amount: 5, hpAfter: 17, stage: 3 },
    ]);
    expect(playerOf(next, "a").cooldowns.skill2).toBe(4);
  });

  test("最大体力を超えては回復しない", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0), hp: 18 },
      { id: "b", pos: v(4, 0) },
    ]);
    const { state: next, events } = run(state, { a: useSkill("skill2") }, rules);
    expect(hpOf(next, "a")).toBe(20);
    expect(eventsOf(events, "healed")[0]?.amount).toBe(2);
  });

  test("同じ段の攻撃を受けた後に効く。倒れたら効かない", () => {
    const hurt = stateWith(rules, [
      { id: "a", pos: v(0, 0), hp: 10 },
      { id: "b", pos: v(1, 0) },
    ]);
    const survived = run(hurt, { a: useSkill("skill2"), b: attack(0, 0) }, rules);
    expect(hpOf(survived.state, "a")).toBe(12);
    const order = survived.events.filter((e) => e.type === "damage" || e.type === "healed");
    expect(order.map((e) => e.type)).toEqual(["damage", "healed"]);

    const dying = stateWith(rules, [
      { id: "a", pos: v(0, 0), hp: 3 },
      { id: "b", pos: v(1, 0) },
    ]);
    const fallen = run(dying, { a: useSkill("skill2"), b: attack(0, 0) }, rules);
    expect(playerOf(fallen.state, "a").alive).toBe(false);
    expect(eventsOf(fallen.events, "healed")).toEqual([]);
  });
});

describe("周囲を押しのける技（喝）", () => {
  const shout = skill({
    power: 2,
    area: "around",
    cooldown: 3,
    effects: [{ kind: "push", distance: 2 }],
  });
  const rules = rulesWith([withSkills("a", { skill2: shout }), char("b"), char("c")], flat(7, 3));

  test("隣の相手にダメージを与え、自分から遠ざかる向きへ押す。盤の外へは押せない", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(3, 1) },
      { id: "b", pos: v(4, 1) },
      { id: "c", pos: v(3, 0) },
    ]);
    const choices = { a: useSkill("skill2"), b: attack(5, 1), c: attack(2, 0) };
    const { state: next, events } = run(state, choices, rules);
    expect(hpOf(next, "b")).toBe(18);
    expect(hpOf(next, "c")).toBe(18);
    expect(posOf(next, "b")).toEqual(v(6, 1));
    expect(posOf(next, "c")).toEqual(v(3, 0));
    expect(eventsOf(events, "displaced")).toMatchObject([
      { player: "b", from: v(4, 1), to: v(5, 1), cause: "push", by: "a", stage: 3, step: 0 },
      { player: "b", from: v(5, 1), to: v(6, 1), cause: "push", by: "a", stage: 3, step: 1 },
    ]);
  });

  test("押す先に人がいれば、その手前で止まる", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(3, 1) },
      { id: "b", pos: v(4, 1) },
      { id: "c", pos: v(6, 1) },
    ]);
    const { state: next } = run(state, { a: useSkill("skill2") }, rules);
    expect(posOf(next, "b")).toEqual(v(5, 1));
    expect(posOf(next, "c")).toEqual(v(6, 1));
  });

  test("同じ段の攻撃は、押される前の位置に当たる", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(3, 1) },
      { id: "b", pos: v(4, 1) },
      { id: "c", pos: v(4, 0) },
    ]);
    // c は、b が押される前にいたマスを殴る
    const choices = { a: useSkill("skill2"), b: attack(5, 1), c: attack(4, 1) };
    const { state: next } = run(state, choices, rules);
    expect(hpOf(next, "b")).toBe(15);
    expect(posOf(next, "b")).toEqual(v(6, 1));
  });
});

describe("パッシブ: 体力が減ると、与えるダメージが増える", () => {
  const berserk = char("a", { passive: { kind: "rage", hpPercent: 50, bonus: 2 } });
  const rules = rulesWith([berserk, char("b")], flat(5, 1));
  const place = (hp: number) =>
    stateWith(rules, [
      { id: "a", pos: v(0, 0), hp },
      { id: "b", pos: v(1, 0) },
    ]);

  test("体力が半分以下なら上乗せされ、半分より多ければ上乗せされない", () => {
    const choices = { a: attack(1, 0), b: attack(2, 0) };
    expect(hpOf(run(place(10), choices, rules).state, "b")).toBe(15);
    expect(hpOf(run(place(11), choices, rules).state, "b")).toBe(17);
  });

  test("防御には、上乗せした後のダメージが軽くなって入る", () => {
    const { state: next } = run(place(10), { a: attack(1, 0), b: stance }, rules);
    expect(hpOf(next, "b")).toBe(17);
  });

  test("体力を払って半分以下になれば、その技から強くなる", () => {
    const reckless = skill({
      power: 7,
      maxRange: 3,
      trajectory: "straight",
      timing: "move",
      cooldown: 3,
      effects: [{ kind: "dash" }, { kind: "selfCost", amount: 2 }],
    });
    const both = rulesWith(
      [withSkills("a", { skill2: reckless }, { passive: berserk.passive }), char("b")],
      flat(5, 1),
    );
    const state = stateWith(both, [
      { id: "a", pos: v(0, 0), hp: 12 },
      { id: "b", pos: v(2, 0) },
    ]);
    const choices = { a: useSkill("skill2", v(2, 0)), b: attack(3, 0) };
    const { state: next } = run(state, choices, both);
    expect(hpOf(next, "a")).toBe(10);
    expect(hpOf(next, "b")).toBe(11);
  });
});

describe("パッシブ: 構えると回復する", () => {
  const sage = char("a", { passive: { kind: "stanceHeal", amount: 1 } });
  const rules = rulesWith([sage, char("b")], flat(5, 1));

  test("構えを選んだサイクルに回復する。攻撃や移動では回復しない", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0), hp: 15 },
      { id: "b", pos: v(4, 0) },
    ]);
    const rested = run(state, { a: stance }, rules);
    expect(hpOf(rested.state, "a")).toBe(16);
    expect(eventsOf(rested.events, "healed")).toEqual([
      { type: "healed", player: "a", amount: 1, hpAfter: 16, stage: 0 },
    ]);
    expect(hpOf(run(state, { a: move(1, 0) }, rules).state, "a")).toBe(15);
    expect(hpOf(run(state, { a: attack(1, 0) }, rules).state, "a")).toBe(15);
  });

  test("体力が最大なら、回復しない", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(4, 0) },
    ]);
    const { state: next, events } = run(state, { a: stance }, rules);
    expect(hpOf(next, "a")).toBe(20);
    expect(eventsOf(events, "healed")).toEqual([]);
  });
});

describe("パッシブ: 近くの相手が、サイクルの終わりに体力を失う", () => {
  const doctor = char("a", { passive: { kind: "aura", range: 1, amount: 1 } });
  const charger = char("b", { stance: "charge" });
  const rules = rulesWith([doctor, charger, char("c")], flat(6, 1));

  test("隣の相手だけが失う。防御では減らず、溜めも解けない", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(1, 0) },
      { id: "b", pos: v(2, 0), charged: true },
      { id: "c", pos: v(4, 0) },
    ]);
    const { state: next, events } = run(state, { c: stance }, rules);
    expect(hpOf(next, "a")).toBe(20);
    expect(hpOf(next, "b")).toBe(19);
    expect(hpOf(next, "c")).toBe(20);
    expect(playerOf(next, "b").charged).toBe(true);
    expect(eventsOf(events, "damage")).toEqual([
      {
        type: "damage",
        player: "b",
        by: "a",
        amount: 1,
        hpAfter: 19,
        guarded: false,
        stage: 3,
      },
    ]);
  });

  test("動いた後の位置で決まる", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(1, 0) },
      { id: "b", pos: v(2, 0) },
      { id: "c", pos: v(5, 0) },
    ]);
    // b は離れ、c は b のいたマスの隣まで来る
    const { state: next } = run(state, { b: move(4, 0), c: move(5, 0) }, rules);
    expect(hpOf(next, "b")).toBe(20);
    const closer = run(state, { b: move(3, 0), a: move(0, 0) }, rules);
    expect(hpOf(closer.state, "b")).toBe(20);
    const chased = run(state, { a: move(1, 0), c: move(3, 0) }, rules);
    expect(hpOf(chased.state, "b")).toBe(19);
    expect(hpOf(chased.state, "c")).toBe(20);
  });

  test("体力が尽きれば脱落する", () => {
    const state = stateWith(rules, [
      { id: "a", pos: v(1, 0) },
      { id: "b", pos: v(2, 0), hp: 1 },
      { id: "c", pos: v(5, 0) },
    ]);
    const { state: next, events } = run(state, {}, rules);
    expect(playerOf(next, "b").alive).toBe(false);
    expect(eventsOf(events, "eliminated")).toMatchObject([{ player: "b", by: ["a"] }]);
  });
});

describe("パッシブ: カードの床で提示されるものが多い", () => {
  const map = flat(5, 5);
  const diviner = char("a", { passive: { kind: "extraOffer", extra: 1 } });
  const rules = rulesWith(
    [diviner, char("b")],
    map,
    { startLevel: 1 },
    { outer: { offerCount: 2 } },
  );

  test("パッシブを持つ人だけ、1つ多く提示される", () => {
    const state = stateWith(
      rules,
      [
        { id: "a", floor: f(0, 0) },
        { id: "b", floor: f(3, 0) },
      ],
      outerFrom([".bb.#"]),
    );
    const { state: next } = run(state, { a: go(1, 0), b: go(2, 0) }, rules);
    expect(playerOf(next, "a").offer).toHaveLength(3);
    expect(playerOf(next, "b").offer).toHaveLength(2);
  });
});
