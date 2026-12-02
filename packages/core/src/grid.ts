import type { CellDef, CenterMapDef, MoveShape, Vec } from "./types.ts";

export const ORTHOGONAL: readonly Vec[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

const DIAGONAL: readonly Vec[] = [
  { x: 1, y: -1 },
  { x: 1, y: 1 },
  { x: -1, y: 1 },
  { x: -1, y: -1 },
];

const ALL_DIRECTIONS: readonly Vec[] = [...ORTHOGONAL, ...DIAGONAL];

export function directionsFor(shape: MoveShape): readonly Vec[] {
  return shape === "diagonal" ? ALL_DIRECTIONS : ORTHOGONAL;
}

export function add(a: Vec, b: Vec): Vec {
  return { x: a.x + b.x, y: a.y + b.y };
}

export function sameCell(a: Vec, b: Vec): boolean {
  return a.x === b.x && a.y === b.y;
}

export function manhattan(a: Vec, b: Vec): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

export function keyOf(p: Vec): string {
  return `${p.x},${p.y}`;
}

export function inBounds(map: CenterMapDef, p: Vec): boolean {
  return (
    Number.isInteger(p.x) &&
    Number.isInteger(p.y) &&
    p.x >= 0 &&
    p.y >= 0 &&
    p.x < map.width &&
    p.y < map.depth
  );
}

/** 範囲内であることを確かめてから呼ぶ */
export function cellAt(map: CenterMapDef, p: Vec): CellDef {
  const cell = map.cells[p.y * map.width + p.x];
  if (!cell) throw new Error(`マップの外です: ${keyOf(p)}`);
  return cell;
}

export function heightAt(map: CenterMapDef, p: Vec): number {
  return cellAt(map, p).height;
}

/** 縦横にまっすぐ並んでいるときの向き。並んでいなければ null */
export function orthogonalDirection(from: Vec, to: Vec): Vec | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (dx === 0 && dy !== 0) return { x: 0, y: Math.sign(dy) };
  if (dy === 0 && dx !== 0) return { x: Math.sign(dx), y: 0 };
  return null;
}

/** 地形だけを見て、from から隣の to へ入れるか */
export function canEnterTerrain(map: CenterMapDef, from: Vec, to: Vec, climb: number): boolean {
  if (!inBounds(map, to)) return false;
  const cell = cellAt(map, to);
  if (cell.obstacle) return false;
  return cell.height - heightAt(map, from) <= climb;
}
