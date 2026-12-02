import type { RewardDef } from "@brawl/core";
import { el } from "../screens/dom.ts";
import { type PieceArt, pieceImage, spriteImage } from "./sprites.ts";

/**
 * 台座つきの駒。円い台座の切れ込みに、キャラ（動物と武器）の形に型抜きした板がささっている。
 * 四角い板に絵を描くのではなく、キャラのドット絵そのものが板になる。
 * 大きさは、置く側が幅で決める（縦は幅に合わせて決まる）。台座の色は席の色。
 * 大きさと位置は、体を基準に決める。持つもの（槍など）は、台座からはみ出してよい。
 */
export function pieceEl(characterId: string, weaponId: string | null, color: string): HTMLElement {
  const { image, art } = pieceImage(characterId, weaponId);
  return mount(image, art, color);
}

/** 描いた絵から、駒を作る（大きさの見本用） */
export function artEl(art: PieceArt, color: string): HTMLElement {
  const image = document.createElement("img");
  image.src = art.canvas.toDataURL();
  image.alt = "";
  return mount(image, art, color);
}

function mount(image: HTMLImageElement, art: PieceArt, color: string): HTMLElement {
  const piece = el("span", "piece");
  piece.style.setProperty("--seat", color);
  const plate = el("span", "piece-plate");
  // 体を基準に、大きさと横の位置を決める（持つものは、はみ出してよい）
  image.style.height = `${art.tall * 100}%`;
  image.style.transform = `translateX(${-art.bodyCenter * 100}%)`;
  plate.append(image);
  piece.append(el("span", "piece-base"), plate);
  return piece;
}

/** 報酬を表す印（文字の代わりに使う） */
export function rewardSprite(reward: RewardDef): string {
  switch (reward.kind) {
    case "xp":
      return "icon.xp";
    case "heal":
      return "icon.heal";
    case "maxHp":
      return "icon.maxHp";
  }
}

/** 印と短い数字を並べた札（例: ハート -3）。sprite が null なら数字だけ */
export function chip(sprite: string | null, text: string, className = ""): HTMLElement {
  const node = el("span", `chip ${className}`.trim());
  if (sprite) node.append(spriteImage(sprite));
  if (text) node.append(el("span", "chip-text", text));
  return node;
}
