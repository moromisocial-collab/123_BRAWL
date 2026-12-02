import type { MobTier } from "@brawl/core";
import {
  BoxGeometry,
  type BufferGeometry,
  ConeGeometry,
  Group,
  type Material,
  Mesh,
  SphereGeometry,
} from "three";

/**
 * ブロックの上に乗っている物（モンスター、箱、回復、豪華な箱）の、立体の見た目。
 * 外周の場（field3d.ts）と、箱の中の盤（board.ts）で、同じ物を使う。
 */

export type ToyKind = "mob" | "box" | "heal" | "jackpot";

/** モンスターの体の大きさ（弱・中・強）。1マスを1とする */
const MOB_SIZE: Readonly<Record<MobTier, number>> = { weak: 0.17, mid: 0.21, strong: 0.25 };

/**
 * 物を1つ作る。戻り値の原点（y = 0）が、物の乗る面。
 * paint は、色から材質を作る（呼び出し側で、色を薄めたり、使い回したりできる）
 */
export function buildToy(
  kind: ToyKind,
  tier: MobTier | null,
  paint: (color: string) => Material,
): Group {
  const group = new Group();
  const add = (geometry: BufferGeometry, color: string, y: number, x = 0, z = 0): void => {
    const mesh = new Mesh(geometry, paint(color));
    mesh.position.set(x, y, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  };

  if (kind === "mob") {
    // モンスター: 角の生えた、丸いおばけ。強いほど大きく、角が多い（弱1・中2・強3）
    const size = MOB_SIZE[tier ?? "weak"];
    const count = tier === "strong" ? 3 : tier === "mid" ? 2 : 1;
    add(new SphereGeometry(size, 16, 12), "#1c2f5c", size * 0.9);
    const horn = new ConeGeometry(size * 0.32, size * 0.9, 8);
    for (let i = 0; i < count; i++) {
      const dx = (i - (count - 1) / 2) * size * 0.75;
      add(horn, "#fdf6e3", size * 1.95 - Math.abs(dx) * 0.5, dx);
    }
    const eye = new SphereGeometry(size * 0.2, 8, 6);
    for (const side of [-1, 1]) add(eye, "#fdf6e3", size * 1.05, side * size * 0.38, size * 0.82);
  } else if (kind === "box") {
    // 箱: 茶色い宝箱に、金の帯
    add(new BoxGeometry(0.5, 0.3, 0.36), "#a4553f", 0.15);
    add(new BoxGeometry(0.52, 0.07, 0.38), "#ffc247", 0.24);
    add(new BoxGeometry(0.1, 0.12, 0.04), "#ffc247", 0.16, 0, 0.19);
  } else if (kind === "heal") {
    // 回復: 白い十字
    add(new BoxGeometry(0.5, 0.12, 0.17), "#fdf6e3", 0.06);
    add(new BoxGeometry(0.17, 0.12, 0.5), "#fdf6e3", 0.06);
  } else {
    // 豪華な箱: 金の大きな箱に、白いリボン
    add(new BoxGeometry(0.56, 0.44, 0.56), "#ffc247", 0.22);
    add(new BoxGeometry(0.58, 0.46, 0.14), "#fdf6e3", 0.22);
    add(new BoxGeometry(0.14, 0.46, 0.58), "#fdf6e3", 0.22);
    add(new SphereGeometry(0.11, 10, 8), "#fdf6e3", 0.5);
  }
  return group;
}

/** 物の高さの目安（頭上に印を出す位置に使う） */
export function toyHeight(kind: ToyKind, tier: MobTier | null): number {
  if (kind === "mob") return MOB_SIZE[tier ?? "weak"] * 2.4;
  return kind === "jackpot" ? 0.62 : kind === "box" ? 0.3 : 0.12;
}
