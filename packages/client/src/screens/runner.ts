import { SPRITES, spriteImage, weaponSprite } from "../art/sprites.ts";
import { el } from "./dom.ts";
import { mod, Roller } from "./roller.ts";

/**
 * 武器のランナー。プラモデルの枠（ランナー）に、武器が部品として付いている。
 * 横1列を左右にドラッグすると流れ、真ん中の枠に来た武器が「選んでいる武器」になる。
 * 端はなく、同じ並びがくり返す。
 */

/** 見た目の寸法。ルールの数値ではない */
const LOOK = {
  /** 1つぶんの幅（列の高さを 1 として） */
  cellOfHeight: 1.18,
  /** 画面の外にも、左右に1つずつ余分に並べる */
  spare: 2,
};

interface Gate {
  /** 部品の絵の中での位置（0〜1）。x = 左から、y = 上から */
  x: number;
  y: number;
}

/**
 * 部品と枠をつなぐ細い棒（ゲート）を付ける場所。
 * 絵のいちばん上の点と、いちばん下の点を探す（そこへ、上下の枠から棒を伸ばす）
 */
function gatesOf(spriteId: string): { top: Gate; bottom: Gate } | null {
  const sprite = SPRITES[spriteId];
  if (!sprite) return null;
  const rowCenter = (y: number): number | null => {
    const filled: number[] = [];
    for (let x = 0; x < sprite.width; x++) {
      if (sprite.cells[y * sprite.width + x]) filled.push(x);
    }
    const middle = filled[Math.floor(filled.length / 2)];
    return middle === undefined ? null : (middle + 0.5) / sprite.width;
  };
  let top: Gate | null = null;
  let bottom: Gate | null = null;
  for (let y = 0; y < sprite.height; y++) {
    const x = rowCenter(y);
    if (x === null) continue;
    top ??= { x, y: y / sprite.height };
    bottom = { x, y: (y + 1) / sprite.height };
  }
  return top && bottom ? { top, bottom } : null;
}

export class Runner {
  readonly root = el("div", "runner");
  private readonly ids: readonly string[];
  private readonly track = el("div", "rn-track");
  private readonly cells: { node: HTMLElement; shown: number }[] = [];
  private readonly roller: Roller;
  private readonly observer: ResizeObserver;
  private cellWidth = 1;

  constructor(ids: readonly string[], onCenter: (id: string) => void) {
    this.ids = ids;
    // 真ん中の枠（ここに来た武器を選ぶ）
    this.root.append(this.track, el("span", "rn-pick"));
    this.roller = new Roller(this.root, {
      pxPerStep: () => this.cellWidth,
      onMove: () => this.layout(),
      onSettle: () => onCenter(this.centerId),
      onTap: (target) => {
        const offset = Number(target.closest<HTMLElement>(".rn-cell")?.dataset.offset);
        if (Number.isInteger(offset) && offset !== 0) this.roller.step(offset);
      },
    });
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(this.root);
  }

  /** いま真ん中にある（流れている最中なら、止まる先の）武器 */
  get centerId(): string {
    return this.ids[this.roller.index(this.ids.length)] ?? "";
  }

  get dragging(): boolean {
    return this.roller.dragging;
  }

  show(id: string, instantly = false): void {
    const index = this.ids.indexOf(id);
    if (index < 0) return;
    if (instantly) this.roller.jump(index);
    else this.roller.show(index, this.ids.length);
  }

  step(delta: number): void {
    this.roller.step(delta);
  }

  dispose(): void {
    this.observer.disconnect();
    this.roller.dispose();
  }

  /** 部品1つぶん: 番号の札、枠へつなぐ棒、武器の絵 */
  private part(index: number): HTMLElement {
    const id = this.ids[index] ?? "";
    const sprite = weaponSprite(id);
    const box = el("span", "rn-part");
    const gates = gatesOf(sprite);
    if (gates) {
      const top = el("span", "rn-gate top");
      top.style.left = `${gates.top.x * 100}%`;
      top.style.setProperty("--to", `${gates.top.y * 100}%`);
      const bottom = el("span", "rn-gate bottom");
      bottom.style.left = `${gates.bottom.x * 100}%`;
      bottom.style.setProperty("--to", `${(1 - gates.bottom.y) * 100}%`);
      box.append(top, bottom);
    }
    const image = spriteImage(sprite);
    image.classList.add("rn-img");
    box.append(image);
    const fragment = el("span", "rn-fill");
    fragment.append(el("span", "rn-tab", String(index + 1)), box);
    return fragment;
  }

  private layout(): void {
    const width = this.root.clientWidth;
    const height = this.track.clientHeight;
    if (width === 0 || height === 0) return;
    const cellWidth = Math.round(height * LOOK.cellOfHeight);
    this.cellWidth = cellWidth;
    const half = Math.ceil(width / 2 / cellWidth) + LOOK.spare;
    const need = half * 2 + 1;
    while (this.cells.length < need) {
      const node = el("div", "rn-cell");
      this.cells.push({ node, shown: -1 });
      this.track.append(node);
    }
    const count = this.ids.length;
    const base = Math.round(this.roller.pos);
    const shift = this.roller.pos - base;
    this.cells.forEach((cell, slot) => {
      const offset = slot - half;
      const hidden = slot >= need;
      cell.node.hidden = hidden;
      if (hidden) return;
      const index = mod(base + offset, count);
      if (cell.shown !== index) {
        cell.shown = index;
        cell.node.replaceChildren(this.part(index));
      }
      cell.node.dataset.offset = String(offset);
      cell.node.style.width = `${cellWidth}px`;
      cell.node.style.transform = `translateX(${width / 2 + (offset - shift - 0.5) * cellWidth}px)`;
      // 真ん中の部品だけ、色つきで見せる
      cell.node.classList.toggle("on", offset === 0);
    });
    this.root.style.setProperty("--cell", `${cellWidth}px`);
  }
}
