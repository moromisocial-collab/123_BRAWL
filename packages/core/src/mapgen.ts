import { nextInt, type Rng } from "./rng.ts";
import type { CenterMapDef, MapObjectDef, Vec } from "./types.ts";

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function overlaps(a: Box, b: Box): boolean {
  return a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1;
}

/**
 * 平らな盤に、高低差を作るもの（積み木など）をランダムに並べる。map は書き換えず、新しいマップを返す。
 * - 並べ方は、マップの scatter（置くものの候補、数、縁から空けるマス数、もの同士の間に空けるマス数）で決まる
 * - 入口のマスと開始位置、そのまわり1マスには置かない
 * - 置ける場所がなくなったら、その分は置かない
 * 同じ乱数の状態なら、必ず同じ並びになる。
 */
export function scatterObjects(
  map: CenterMapDef,
  objects: Readonly<Record<string, MapObjectDef>>,
  rng: Rng,
): CenterMapDef {
  const scatter = map.scatter;
  if (!scatter || scatter.count <= 0 || scatter.objects.length === 0) return map;
  const cells = map.cells.map((cell) => ({ ...cell }));

  // 空けておくマス: 開始位置と、そのまわり1マス
  const keep: Box[] = map.startSpots.map((p) => ({
    x0: p.x - 1,
    y0: p.y - 1,
    x1: p.x + 1,
    y1: p.y + 1,
  }));
  const placed: Box[] = [];

  for (let i = 0; i < scatter.count; i++) {
    const def = objects[scatter.objects[nextInt(rng, scatter.objects.length)] ?? ""];
    if (!def) continue;
    const spots: Vec[] = [];
    for (let y = scatter.margin; y + def.depth <= map.depth - scatter.margin; y++) {
      for (let x = scatter.margin; x + def.width <= map.width - scatter.margin; x++) {
        const box = { x0: x, y0: y, x1: x + def.width - 1, y1: y + def.depth - 1 };
        // もの同士は、間を空けて置く（通り道をふさがない）
        const wide = {
          x0: box.x0 - scatter.gap,
          y0: box.y0 - scatter.gap,
          x1: box.x1 + scatter.gap,
          y1: box.y1 + scatter.gap,
        };
        if (keep.some((other) => overlaps(box, other))) continue;
        if (placed.some((other) => overlaps(wide, other))) continue;
        spots.push({ x, y });
      }
    }
    const spot = spots[nextInt(rng, spots.length)];
    if (!spot) continue;
    placed.push({ x0: spot.x, y0: spot.y, x1: spot.x + def.width - 1, y1: spot.y + def.depth - 1 });
    for (let dy = 0; dy < def.depth; dy++) {
      for (let dx = 0; dx < def.width; dx++) {
        const rise = def.heights[dy * def.width + dx] ?? 0;
        const cell = cells[(spot.y + dy) * map.width + spot.x + dx];
        if (!cell || rise <= 0) continue;
        cell.height += rise;
        cell.obstacle = def.obstacle;
      }
    }
  }
  return { ...map, cells };
}
