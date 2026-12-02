import { describe, expect, test } from "vitest";
import {
  type CenterMapDef,
  createRng,
  createRound,
  type MapObjectDef,
  scatterObjects,
} from "../src/index.ts";
import { char, flat, rulesWith, v } from "./helpers.ts";

const block: MapObjectDef = { id: "block", width: 1, depth: 1, heights: [1], obstacle: false };
const hill: MapObjectDef = {
  id: "hill",
  width: 3,
  depth: 3,
  heights: [1, 1, 1, 1, 2, 1, 1, 1, 1],
  obstacle: false,
};
const pin: MapObjectDef = { id: "pin", width: 1, depth: 1, heights: [1], obstacle: true };
const objects = { block, hill, pin };

function board(over: Partial<CenterMapDef> = {}): CenterMapDef {
  return {
    ...flat(9, 9),
    scatter: { objects: ["block"], count: 6, margin: 1, gap: 1 },
    ...over,
  };
}

function raised(map: CenterMapDef): { x: number; y: number }[] {
  return map.cells.flatMap((cell, index) =>
    cell.height > 0 ? [{ x: index % map.width, y: Math.floor(index / map.width) }] : [],
  );
}

describe("盤の上に、高低差を作るものをランダムに並べる", () => {
  test("同じシードなら同じ並びになる。元のマップは書き換えない", () => {
    const map = board();
    const a = scatterObjects(map, objects, createRng(3));
    const b = scatterObjects(map, objects, createRng(3));
    expect(a).toEqual(b);
    expect(raised(a)).toHaveLength(6);
    expect(raised(map)).toHaveLength(0);
  });

  test("シードが違えば、並びが変わる", () => {
    const seen = new Set(
      [1, 2, 3, 4, 5].map((seed) =>
        JSON.stringify(raised(scatterObjects(board(), objects, createRng(seed)))),
      ),
    );
    expect(seen.size).toBeGreaterThan(1);
  });

  test("縁は空ける。もの同士は、間を空けて置く", () => {
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const cells = raised(scatterObjects(board(), objects, createRng(seed)));
      for (const cell of cells) {
        expect(cell.x).toBeGreaterThanOrEqual(1);
        expect(cell.x).toBeLessThanOrEqual(7);
        expect(cell.y).toBeGreaterThanOrEqual(1);
        expect(cell.y).toBeLessThanOrEqual(7);
        // となり（斜めを含む）に、別のものがない
        const near = cells.filter(
          (other) =>
            other !== cell && Math.abs(other.x - cell.x) <= 1 && Math.abs(other.y - cell.y) <= 1,
        );
        expect(near).toEqual([]);
      }
    }
  });

  test("開始位置と、そのまわり1マスには置かない", () => {
    const first = v(4, 4);
    const spot = v(2, 6);
    const map = board({
      startSpots: [first, spot],
      scatter: { objects: ["block"], count: 40, margin: 0, gap: 0 },
    });
    for (const seed of [1, 2, 3]) {
      const cells = raised(scatterObjects(map, objects, createRng(seed)));
      expect(cells.length).toBeGreaterThan(20);
      for (const keep of [first, spot]) {
        const near = cells.filter(
          (cell) => Math.abs(cell.x - keep.x) <= 1 && Math.abs(cell.y - keep.y) <= 1,
        );
        expect(near).toEqual([]);
      }
    }
  });

  test("形のあるものは、その形のまま高さが上がる。乗れないものは障害物になる", () => {
    const hills = scatterObjects(
      board({ scatter: { objects: ["hill"], count: 1, margin: 1, gap: 1 } }),
      objects,
      createRng(2),
    );
    expect(hills.cells.map((cell) => cell.height).sort()).toEqual([
      ...Array<number>(72).fill(0),
      ...Array<number>(8).fill(1),
      2,
    ]);
    const pins = scatterObjects(
      board({ scatter: { objects: ["pin"], count: 3, margin: 1, gap: 1 } }),
      objects,
      createRng(2),
    );
    expect(pins.cells.filter((cell) => cell.obstacle)).toHaveLength(3);
  });

  test("置ける場所がなくなったら、その分は置かない。scatter がなければ、そのまま", () => {
    const crowded = scatterObjects(
      board({ scatter: { objects: ["hill"], count: 20, margin: 1, gap: 1 } }),
      objects,
      createRng(1),
    );
    // 7×7 の内側に、間を1マス空けて置ける 3×3 は、多くて4つ
    expect(raised(crowded).length).toBeLessThanOrEqual(4 * 9);
    const plain = flat(5, 5);
    expect(scatterObjects(plain, objects, createRng(1))).toBe(plain);
  });

  test("ラウンドを始めると、マップにものが並ぶ。同じシードなら同じ並び", () => {
    const map = { ...board(), startSpots: [v(0, 0), v(8, 8)] };
    const rules = rulesWith([char("a"), char("b")], map);
    rules.content.mapObjects = objects;
    const setup = {
      players: [
        { id: "p1", characterId: "a", weaponId: "a" },
        { id: "p2", characterId: "b", weaponId: "b" },
      ],
    };
    const first = createRound(setup, rules, createRng(9));
    expect(raised(first.map)).toHaveLength(6);
    expect(createRound(setup, rules, createRng(9)).map).toEqual(first.map);
    // 元のデータは平らなまま
    expect(raised(map)).toHaveLength(0);
  });
});
