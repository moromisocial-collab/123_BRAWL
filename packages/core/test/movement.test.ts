import { describe, expect, test } from "vitest";
import { keyOf, legalMoves } from "../src/index.ts";
import {
  char,
  eventsOf,
  flat,
  mapFrom,
  move,
  posOf,
  rulesWith,
  run,
  stateWith,
  v,
} from "./helpers.ts";

function keys(cells: { x: number; y: number }[]): string[] {
  return cells.map(keyOf).sort();
}

describe("行けるマス", () => {
  test("平地では移動力ぶんのひし形になる", () => {
    const rules = rulesWith([char("a", { move: 2 })], flat(5, 5));
    const state = stateWith(rules, [{ id: "a", pos: v(2, 2) }]);
    expect(legalMoves(state, "a", rules)).toHaveLength(13);
  });

  test("登れる段差は登坂まで。降りるのは自由", () => {
    const map = mapFrom(["020"]);
    const low = rulesWith([char("a", { climb: 1 })], map);
    const high = rulesWith([char("a", { climb: 2 })], map);
    const from = (rules: typeof low, x: number) =>
      keys(legalMoves(stateWith(rules, [{ id: "a", pos: v(x, 0) }]), "a", rules));
    expect(from(low, 0)).toEqual(["0,0"]);
    expect(from(high, 0)).toEqual(["0,0", "1,0", "2,0"]);
    // 高い所からは降りられる
    expect(from(low, 1)).toEqual(["0,0", "1,0", "2,0"]);
  });

  test("障害物と、他のキャラがいるマスには入れない", () => {
    const rock = rulesWith([char("a")], mapFrom(["00000"], ["..#.."]));
    expect(keys(legalMoves(stateWith(rock, [{ id: "a", pos: v(0, 0) }]), "a", rock))).toEqual([
      "0,0",
      "1,0",
    ]);
    const rules = rulesWith([char("a"), char("b")], mapFrom(["00000"]));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(2, 0) },
    ]);
    expect(keys(legalMoves(state, "a", rules))).toEqual(["0,0", "1,0"]);
  });

  test("通り抜け不可エリアには入れるが、その先へは進めない", () => {
    const turtle = char("turtle", { passive: { kind: "blockZone", range: 1 } });
    const rules = rulesWith([char("a", { move: 4 }), turtle], flat(5, 2));
    const state = stateWith(rules, [
      { id: "a", pos: v(0, 1) },
      { id: "turtle", pos: v(2, 0) },
    ]);
    const reachable = keys(legalMoves(state, "a", rules));
    expect(reachable).toContain("2,1");
    expect(reachable).toContain("1,0");
    expect(reachable).not.toContain("3,1");
    expect(reachable).not.toContain("4,1");
  });

  test("斜めに動けるキャラは斜めにも進める", () => {
    const rules = rulesWith([char("a", { move: 1, moveShape: "diagonal" })], flat(3, 3));
    const state = stateWith(rules, [{ id: "a", pos: v(1, 1) }]);
    expect(legalMoves(state, "a", rules)).toHaveLength(9);
  });
});

describe("同時移動", () => {
  const heavy = char("heavy", { weight: 5 });
  const light = char("light", { weight: 2 });
  const light2 = char("light2", { weight: 2 });

  test("同じマスの取り合いは重いほうが入り、軽いほうは手前で止まる", () => {
    const rules = rulesWith([heavy, light], flat(5, 1));
    const state = stateWith(rules, [
      { id: "heavy", pos: v(0, 0) },
      { id: "light", pos: v(4, 0) },
    ]);
    const { state: next, events } = run(state, { heavy: move(2, 0), light: move(2, 0) }, rules);
    expect(posOf(next, "heavy")).toEqual(v(2, 0));
    expect(posOf(next, "light")).toEqual(v(3, 0));
    expect(eventsOf(events, "blocked")).toMatchObject([{ player: "light", by: null, stage: 2 }]);
  });

  test("同じ重さなら両方とも手前で止まる", () => {
    const rules = rulesWith([light, light2], flat(5, 1));
    const state = stateWith(rules, [
      { id: "light", pos: v(0, 0) },
      { id: "light2", pos: v(4, 0) },
    ]);
    const { state: next } = run(state, { light: move(2, 0), light2: move(2, 0) }, rules);
    expect(posOf(next, "light")).toEqual(v(1, 0));
    expect(posOf(next, "light2")).toEqual(v(3, 0));
  });

  test("すれ違い（入れ替わり）はできず、重さに関係なく両方止まる", () => {
    const rules = rulesWith([heavy, light], flat(4, 1));
    const state = stateWith(rules, [
      { id: "heavy", pos: v(0, 0) },
      { id: "light", pos: v(3, 0) },
    ]);
    // 1歩目で隣り合い、2歩目で互いのマスへ入ろうとする
    const { state: next } = run(state, { heavy: move(2, 0), light: move(1, 0) }, rules);
    expect(posOf(next, "heavy")).toEqual(v(1, 0));
    expect(posOf(next, "light")).toEqual(v(2, 0));
  });

  test("先に止まった人のマスへ入ろうとした人も止まる", () => {
    // light は (2,0) で止まる。heavy は (3,0) を目指して (2,0) を通ろうとし、手前で止まる
    const rules = rulesWith([heavy, light], flat(5, 2));
    const state = stateWith(rules, [
      { id: "heavy", pos: v(0, 0) },
      { id: "light", pos: v(2, 1) },
    ]);
    const { state: next, events } = run(state, { heavy: move(3, 0), light: move(2, 0) }, rules);
    expect(posOf(next, "light")).toEqual(v(2, 0));
    expect(posOf(next, "heavy")).toEqual(v(1, 0));
    expect(eventsOf(events, "blocked")).toMatchObject([{ player: "heavy", by: "light" }]);
  });

  test("通り抜け不可エリアに入ると、その場で止まったことが分かる", () => {
    const turtle = char("turtle", { passive: { kind: "blockZone", range: 1 } });
    const rules = rulesWith([light, turtle], flat(5, 2));
    const state = stateWith(rules, [
      { id: "light", pos: v(0, 1) },
      { id: "turtle", pos: v(2, 0) },
    ]);
    const { state: next, events } = run(state, { light: move(2, 1) }, rules);
    expect(posOf(next, "light")).toEqual(v(2, 1));
    expect(eventsOf(events, "zoneStopped")).toHaveLength(1);
  });

  test("他のキャラがいるマスへは入れない", () => {
    const rules = rulesWith([heavy, light], flat(3, 1));
    const state = stateWith(rules, [
      { id: "heavy", pos: v(0, 0) },
      { id: "light", pos: v(1, 0) },
    ]);
    const { state: next, events } = run(state, { heavy: move(1, 0) }, rules);
    expect(posOf(next, "heavy")).toEqual(v(0, 0));
    expect(eventsOf(events, "moved")).toEqual([]);
  });

  test("届かない行き先を選ぶと、行けるところまで近づく", () => {
    const rules = rulesWith([heavy, light], flat(9, 1));
    const state = stateWith(rules, [
      { id: "heavy", pos: v(0, 0) },
      { id: "light", pos: v(8, 0) },
    ]);
    const { state: next } = run(state, { heavy: move(7, 0) }, rules);
    expect(posOf(next, "heavy")).toEqual(v(3, 0));
  });

  test("元の状態は書き換えない", () => {
    const rules = rulesWith([heavy, light], flat(5, 1));
    const state = stateWith(rules, [
      { id: "heavy", pos: v(0, 0) },
      { id: "light", pos: v(4, 0) },
    ]);
    const before = JSON.stringify(state);
    run(state, { heavy: move(2, 0) }, rules);
    expect(JSON.stringify(state)).toBe(before);
  });
});
