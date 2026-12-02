import { el } from "./dom.ts";
import { mod, Roller } from "./roller.ts";

/**
 * キャラの駒の輪。回る台の上に、駒が輪に並んでいる。
 * 左右にドラッグすると輪が回り、手前に来た駒が「正面」になる。
 * 立体ではなく、楕円の上の位置を計算して並べるだけ（奥の駒ほど、小さく・上に・後ろに置く）。
 */

/** 見た目の寸法。ルールの数値ではない */
const LOOK = {
  /** 正面の駒の下に空ける高さ（名前の札のぶん。ピクセル） */
  plateRoom: 92,
  /** いちばん奥の駒の上に空ける高さ（名前の旗のぶん） */
  flagRoom: 30,
  /** 正面の駒の幅の上限と、舞台に対する割合 */
  pieceMax: 210,
  pieceOfWidth: 0.25,
  pieceOfHeight: 0.4,
  /** 輪の横の半径（舞台の幅に対する割合）と、縦の半径（横に対する割合 = 見下ろす角度。高さが許すだけ、深く見下ろす） */
  radiusOfWidth: 0.31,
  tiltMin: 0.22,
  tiltMax: 0.5,
  /** 奥の駒の大きさと明るさ（正面を 1 として） */
  backScale: 0.64,
  backLight: 0.78,
  /** 駒の高さ（幅を 1 として。style.css の .piece と合わせる）と、台座の真ん中の高さ */
  pieceTall: 1.12,
  baseAt: 0.17,
  /** 回る台: 駒の輪より、どれだけ外まであるか（駒の幅に対する割合） */
  discSide: 0.6,
  discDepth: 0.34,
  /** 台のふちの印の数（回っていることが分かるように、輪と一緒に回す） */
  dots: 16,
  /** ドラッグの軽さ（1 で、正面の駒が横の端まで動くと1つぶん） */
  dragEase: 0.7,
};

export class Ring {
  readonly root = el("div", "ring");
  /** 正面の駒の下の、名前の札（中身は、使う側が入れる） */
  readonly plate = el("div", "ring-plate");
  private readonly ids: readonly string[];
  private readonly items: HTMLElement[] = [];
  private readonly slots: HTMLElement[] = [];
  private readonly flags: HTMLElement[] = [];
  private readonly dots: HTMLElement[] = [];
  private readonly disc = el("div", "ring-disc");
  private readonly roller: Roller;
  private readonly observer: ResizeObserver;
  private radius = 1;

  constructor(ids: readonly string[], onFront: (id: string) => void) {
    this.ids = ids;
    this.root.append(this.disc);
    for (let i = 0; i < LOOK.dots; i++) {
      const dot = el("span", "ring-dot");
      this.dots.push(dot);
      this.root.append(dot);
    }
    ids.forEach((id, index) => {
      const item = el("div", "ring-item");
      item.dataset.index = String(index);
      item.dataset.id = id;
      const flag = el("span", "ring-flag");
      const slot = el("span", "ring-piece");
      item.append(flag, slot);
      this.items.push(item);
      this.slots.push(slot);
      this.flags.push(flag);
      this.root.append(item);
    });
    this.root.append(this.plate);
    this.roller = new Roller(this.root, {
      pxPerStep: () =>
        this.radius * Math.min(1, (Math.PI * 2) / Math.max(1, ids.length)) * LOOK.dragEase,
      onMove: () => this.layout(),
      onSettle: () => onFront(this.frontId),
      onTap: (target) => {
        const index = Number(target.closest<HTMLElement>(".ring-item")?.dataset.index);
        if (Number.isInteger(index)) this.roller.show(index, ids.length);
      },
    });
    this.observer = new ResizeObserver(() => this.layout());
    this.observer.observe(this.root);
  }

  /** いま正面にある（回っている最中なら、止まる先の）キャラ */
  get frontId(): string {
    return this.ids[this.roller.index(this.ids.length)] ?? "";
  }

  get dragging(): boolean {
    return this.roller.dragging;
  }

  /** そのキャラの駒と、上に出す名前の旗（使っている人がいるとき）を入れ替える */
  setPiece(id: string, piece: HTMLElement, flag: string, mine: boolean): void {
    const index = this.ids.indexOf(id);
    this.slots[index]?.replaceChildren(piece);
    const node = this.flags[index];
    if (node) {
      node.textContent = flag;
      node.classList.toggle("mine", mine);
    }
    this.items[index]?.classList.toggle("taken", flag !== "" && !mine);
  }

  /** そのキャラを正面へ回す */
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

  private layout(): void {
    const width = this.root.clientWidth;
    const height = this.root.clientHeight;
    if (width === 0 || height === 0) return;
    const room = height - LOOK.plateRoom - LOOK.flagRoom;
    const piece = Math.max(
      40,
      Math.min(LOOK.pieceMax, width * LOOK.pieceOfWidth, room * LOOK.pieceOfHeight),
    );
    // 縦に収まるように、輪の奥行きを決める（奥の駒の頭が、舞台の上へ出ないように）
    const backTall = piece * LOOK.pieceTall * LOOK.backScale;
    const radius = Math.max(piece * 0.8, width * LOOK.radiusOfWidth);
    const depth = Math.max(
      radius * LOOK.tiltMin,
      Math.min(radius * LOOK.tiltMax, (room - backTall) / 2),
    );
    this.radius = radius;
    const centerX = width / 2;
    const baseline = height - LOOK.plateRoom;
    const count = this.ids.length;
    const turn = (Math.PI * 2) / count;
    const pos = this.roller.pos;

    this.items.forEach((item, index) => {
      const angle = (index - pos) * turn;
      // near = 1 が正面、-1 がいちばん奥
      const near = Math.cos(angle);
      const share = (near + 1) / 2;
      const scale = LOOK.backScale + (1 - LOOK.backScale) * share;
      const x = centerX + Math.sin(angle) * radius - piece / 2;
      const y = baseline + (near - 1) * depth - piece * LOOK.pieceTall;
      item.style.width = `${piece}px`;
      item.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
      item.style.zIndex = String(100 + Math.round(near * 100));
      item.style.filter = `brightness(${LOOK.backLight + (1 - LOOK.backLight) * share})`;
      item.classList.toggle("front", mod(Math.round(pos), count) === index);
    });

    // 回る台。駒の台座の真ん中を通る楕円より、ひとまわり大きい
    const baseLift = piece * LOOK.pieceTall * LOOK.baseAt * 0.85;
    const discX = radius + piece * LOOK.discSide;
    const discY = depth + piece * LOOK.discDepth;
    const discCenterY = baseline - depth - baseLift;
    this.disc.style.width = `${discX * 2}px`;
    this.disc.style.height = `${discY * 2}px`;
    this.disc.style.transform = `translate(${centerX - discX}px, ${discCenterY - discY}px)`;
    this.dots.forEach((dot, index) => {
      const angle = (index / this.dots.length) * Math.PI * 2 - pos * turn;
      const x = centerX + Math.sin(angle) * discX * 0.93;
      const y = discCenterY + Math.cos(angle) * discY * 0.9;
      dot.style.transform = `translate(${x}px, ${y}px)`;
    });

    this.plate.style.transform = `translate(${centerX}px, ${baseline + 12}px) translateX(-50%)`;
  }
}
