/**
 * 横のドラッグで回すもの（キャラの輪、武器のランナー）の、動きの部分。
 * pos は「いま何番目が正面にあるか」を小数つきで持つ（端はなく、どこまでも回る）。
 * 離すと、いちばん近い番号まで滑って止まる。
 */

/** これより動かなければ、ドラッグではなくクリックとみなす（ピクセル） */
const TAP_PX = 6;
/** 止まるまでの時間（ミリ秒） */
const SETTLE_MS = 220;

export interface RollerOptions {
  /** 1つぶん回すのに要る、ドラッグの長さ（ピクセル） */
  pxPerStep(): number;
  /** pos が変わるたびに呼ぶ（並べ直す） */
  onMove(): void;
  /** 止まったときに呼ぶ。pos は整数 */
  onSettle(pos: number): void;
  /** 動かさずに離した（クリック）ときに呼ぶ。target は、押した要素 */
  onTap?(target: Element): void;
}

export function mod(value: number, count: number): number {
  return ((value % count) + count) % count;
}

export class Roller {
  pos = 0;
  dragging = false;
  /** 滑っている先（止まっているときは pos と同じ） */
  private goal = 0;
  private frame = 0;
  private readonly options: RollerOptions;

  constructor(surface: HTMLElement, options: RollerOptions) {
    this.options = options;
    surface.addEventListener("pointerdown", (down) => {
      if (down.button !== 0) return;
      const target = down.target instanceof Element ? down.target : surface;
      // 矢印のボタンや入力欄は、それぞれの動きに任せる
      if (target.closest("button, input")) return;
      const startX = down.clientX;
      const startPos = this.pos;
      let moved = false;
      surface.setPointerCapture(down.pointerId);
      const move = (event: PointerEvent): void => {
        const dx = event.clientX - startX;
        if (!moved && Math.abs(dx) < TAP_PX) return;
        if (!moved) {
          moved = true;
          this.dragging = true;
          this.stop();
          surface.classList.add("dragging");
        }
        this.pos = startPos - dx / Math.max(1, options.pxPerStep());
        options.onMove();
      };
      const end = (): void => {
        surface.removeEventListener("pointermove", move);
        surface.removeEventListener("pointerup", end);
        surface.removeEventListener("pointercancel", end);
        surface.classList.remove("dragging");
        this.dragging = false;
        if (moved) this.glideTo(Math.round(this.pos));
        else options.onTap?.(target);
      };
      surface.addEventListener("pointermove", move);
      surface.addEventListener("pointerup", end);
      surface.addEventListener("pointercancel", end);
    });
  }

  /** いま正面にある（滑っている最中なら、止まる先の）番号。count で割った余り */
  index(count: number): number {
    return mod(Math.round(this.goal), count);
  }

  /** delta 個ぶん回す（キーと、矢印のボタン用） */
  step(delta: number): void {
    this.glideTo(Math.round(this.goal) + delta);
  }

  /** index 番目を、近い回り方で正面へ持ってくる */
  show(index: number, count: number): void {
    const base = Math.round(this.goal);
    let delta = mod(index - base, count);
    if (delta > count / 2) delta -= count;
    if (delta !== 0) this.glideTo(base + delta);
  }

  /** 動かさずに、すぐ index 番目を正面にする（最初の表示用。onSettle は呼ばない） */
  jump(index: number): void {
    this.stop();
    this.pos = index;
    this.goal = index;
    this.options.onMove();
  }

  dispose(): void {
    this.stop();
  }

  private stop(): void {
    if (this.frame) cancelAnimationFrame(this.frame);
    this.frame = 0;
  }

  private glideTo(goal: number): void {
    this.stop();
    this.goal = goal;
    const from = this.pos;
    const start = performance.now();
    const tick = (now: number): void => {
      const t = Math.min(1, (now - start) / SETTLE_MS);
      // だんだん遅くなって止まる
      const eased = 1 - (1 - t) ** 3;
      this.pos = from + (goal - from) * eased;
      this.options.onMove();
      if (t < 1) {
        this.frame = requestAnimationFrame(tick);
        return;
      }
      this.frame = 0;
      this.pos = goal;
      this.options.onSettle(goal);
    };
    this.frame = requestAnimationFrame(tick);
  }
}
