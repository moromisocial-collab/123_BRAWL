import type { CellDef, CenterMapDef, MapObjectDef, ScatterDef, Vec } from "@brawl/core";

/**
 * 文字の図からマップを作る。
 * heights は1文字が1マスの高さ（0〜9）。obstacles は # が障害物。
 * 先頭の行が奥、最後の行が手前。
 * startSpots は、外周なしで始めるときの開始位置。
 * scatter を渡すと、試合のたびに、高低差を作るものがランダムに並ぶ。
 */
export function parseMap(
  id: string,
  heights: readonly string[],
  obstacles: readonly string[],
  startSpots: readonly Vec[],
  scatter: ScatterDef | null = null,
): CenterMapDef {
  const width = heights[0]?.length ?? 0;
  const cells: CellDef[] = [];
  heights.forEach((row, y) => {
    for (let x = 0; x < width; x++) {
      cells.push({
        height: Number(row[x]),
        obstacle: obstacles[y]?.[x] === "#",
      });
    }
  });
  return {
    id,
    width,
    depth: heights.length,
    cells,
    startSpots: startSpots.map((p) => ({ ...p })),
    scatter,
  };
}

/**
 * 盤の上に置く、高低差を作るもの（おもちゃのブロック）。数値は仮。
 * heights は行優先で、置いたマスの高さをその分だけ上げる。
 */
export const mapObjects: Record<string, MapObjectDef> = {
  /** 低い台（2×2） */
  step: { id: "step", width: 2, depth: 2, heights: [1, 1, 1, 1], obstacle: false },
  /** 横長・縦長のかべ（3マス） */
  wallWide: { id: "wallWide", width: 3, depth: 1, heights: [1, 1, 1], obstacle: false },
  wallDeep: { id: "wallDeep", width: 1, depth: 3, heights: [1, 1, 1], obstacle: false },
  /** 丘（3×3。真ん中が1段高い） */
  hill: {
    id: "hill",
    width: 3,
    depth: 3,
    heights: [1, 1, 1, 1, 2, 1, 1, 1, 1],
    obstacle: false,
  },
  /** 階段（1段ずつ上がる。右上がりと左上がり） */
  stairsRight: { id: "stairsRight", width: 3, depth: 1, heights: [1, 2, 3], obstacle: false },
  stairsLeft: { id: "stairsLeft", width: 3, depth: 1, heights: [3, 2, 1], obstacle: false },
  /** 塔（1マスで2段。登坂2がないと登れない） */
  tower: { id: "tower", width: 1, depth: 1, heights: [2], obstacle: false },
  /** ピン（乗れない。射線と通り道をふさぐ） */
  pin: { id: "pin", width: 1, depth: 1, heights: [1], obstacle: true },
};

/**
 * お片付け箱の中（仮）。15×15 の平らな盤に、試合のたびにブロックがランダムに並ぶ。
 * 外周から入る人は、ランダムなマスへ落ちてくる。startSpots は、外周なしで始めるときだけ使う。
 */
const toybox = parseMap(
  "toybox",
  Array.from({ length: 15 }, () => "0".repeat(15)),
  [],
  [
    { x: 0, y: 14 },
    { x: 14, y: 14 },
    { x: 0, y: 0 },
    { x: 14, y: 0 },
    { x: 7, y: 14 },
    { x: 7, y: 0 },
    { x: 0, y: 7 },
    { x: 14, y: 7 },
  ],
  {
    objects: [
      "step",
      "step",
      "wallWide",
      "wallDeep",
      "hill",
      "stairsRight",
      "stairsLeft",
      "tower",
      "pin",
      "pin",
    ],
    count: 8,
    margin: 1,
    gap: 1,
  },
);

export const maps: Record<string, CenterMapDef> = { toybox };
