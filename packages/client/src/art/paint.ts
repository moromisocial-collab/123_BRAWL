/**
 * コードでドット絵を描く道具。画面（DOM）には触らない。
 * 色は16進の文字列、null は透明。座標は左上が (0,0)、1マスが1単位。
 */

export type Cell = string | null;

/** 1枚のドット絵 */
export interface SpriteDef {
  width: number;
  height: number;
  /** y * width + x の順 */
  cells: readonly Cell[];
}

type Pair = readonly [number, number];

export class Paint {
  readonly width: number;
  readonly height: number;
  readonly cells: Cell[];
  private bounds: { x0: number; y0: number; x1: number; y1: number } | null = null;

  constructor(width: number, height = width) {
    this.width = width;
    this.height = height;
    this.cells = Array<Cell>(width * height).fill(null);
  }

  /** 以後の描画を、この範囲（両端を含む）の中だけにする */
  clip(x0: number, y0: number, x1: number, y1: number): this {
    this.bounds = { x0, y0, x1, y1 };
    return this;
  }

  unclip(): this {
    this.bounds = null;
    return this;
  }

  px(x: number, y: number, color: Cell): this {
    const b = this.bounds;
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) return this;
    if (b && (x < b.x0 || y < b.y0 || x > b.x1 || y > b.y1)) return this;
    this.cells[y * this.width + x] = color;
    return this;
  }

  rect(x: number, y: number, w: number, h: number, color: Cell): this {
    for (let yy = y; yy < y + h; yy++) {
      for (let xx = x; xx < x + w; xx++) this.px(xx, yy, color);
    }
    return this;
  }

  /** 塗りつぶした楕円。中心と半径は小数でもよい */
  ellipse(cx: number, cy: number, rx: number, ry: number, color: Cell): this {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        if (((x - cx) / rx) ** 2 + ((y - cy) / ry) ** 2 <= 1) this.px(x, y, color);
      }
    }
    return this;
  }

  /** 塗りつぶした多角形 */
  poly(points: readonly Pair[], color: Cell): this {
    const ys = points.map((p) => p[1]);
    const xs = points.map((p) => p[0]);
    for (let y = Math.floor(Math.min(...ys)); y <= Math.ceil(Math.max(...ys)); y++) {
      for (let x = Math.floor(Math.min(...xs)); x <= Math.ceil(Math.max(...xs)); x++) {
        if (inside(points, x, y)) this.px(x, y, color);
      }
    }
    return this;
  }

  /** 線。thick は太さ（マス） */
  line(x0: number, y0: number, x1: number, y1: number, color: Cell, thick = 1): this {
    const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0), 1);
    for (let i = 0; i <= steps; i++) {
      const x = Math.round(x0 + ((x1 - x0) * i) / steps);
      const y = Math.round(y0 + ((y1 - y0) * i) / steps);
      this.rect(x, y, thick, thick, color);
    }
    return this;
  }

  /** いくつかのマスを、まとめて同じ色で打つ */
  dots(points: readonly Pair[], color: Cell): this {
    for (const [x, y] of points) this.px(x, y, color);
    return this;
  }

  done(): SpriteDef {
    return { width: this.width, height: this.height, cells: this.cells };
  }
}

/** 点が多角形の中（辺の上を含む）にあるか */
function inside(points: readonly Pair[], x: number, y: number): boolean {
  let hit = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const a = points[i];
    const b = points[j];
    if (!a || !b) continue;
    // 辺の上
    const cross = (b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0]);
    if (
      cross === 0 &&
      x >= Math.min(a[0], b[0]) &&
      x <= Math.max(a[0], b[0]) &&
      y >= Math.min(a[1], b[1]) &&
      y <= Math.max(a[1], b[1])
    ) {
      return true;
    }
    if (a[1] > y !== b[1] > y && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) {
      hit = !hit;
    }
  }
  return hit;
}

/** 文字の図からドット絵を作る。1文字が1マスで、"." は透明 */
export function fromRows(
  rows: readonly string[],
  colors: Readonly<Record<string, string>>,
): SpriteDef {
  const width = rows[0]?.length ?? 0;
  const cells: Cell[] = [];
  rows.forEach((row, y) => {
    if (row.length !== width) throw new Error(`ドット絵の ${y} 行目の長さがそろっていません`);
    for (const letter of row) cells.push(colors[letter] ?? null);
  });
  return { width, height: rows.length, cells };
}

/**
 * 絵のまわりに、1マスの縁を付ける（型抜きした板の縁）。下の辺には付けない（台座にささる側）。
 * 戻り値は、左右と上に1マスずつ広げた絵。
 */
export function withRim(sprite: SpriteDef, rim: string): SpriteDef {
  const width = sprite.width + 2;
  const height = sprite.height + 1;
  const cells = Array<Cell>(width * height).fill(null);
  const at = (x: number, y: number): Cell =>
    x < 0 || y < 0 || x >= sprite.width || y >= sprite.height
      ? null
      : (sprite.cells[y * sprite.width + x] ?? null);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = x - 1;
      const sy = y - 1;
      const own = at(sx, sy);
      if (own) cells[y * width + x] = own;
      else if (at(sx - 1, sy) || at(sx + 1, sy) || at(sx, sy - 1) || at(sx, sy + 1)) {
        cells[y * width + x] = rim;
      }
    }
  }
  return { width, height, cells };
}

/** 絵を、書いた順に重ねる（後のものが手前）。dx は右へずらす量。大きさは、すべてが入るように広げる */
export function stack(items: readonly { sprite: SpriteDef; dx: number }[]): SpriteDef {
  const width = Math.max(0, ...items.map((item) => item.sprite.width + item.dx));
  const height = Math.max(0, ...items.map((item) => item.sprite.height));
  const cells = Array<Cell>(width * height).fill(null);
  for (const { sprite, dx } of items) {
    for (let y = 0; y < sprite.height; y++) {
      for (let x = 0; x < sprite.width; x++) {
        const cell = sprite.cells[y * sprite.width + x];
        if (cell) cells[y * width + x + dx] = cell;
      }
    }
  }
  return { width, height, cells };
}

/** 透明な余白を切り落とす（左右だけ。上下はそのまま） */
export function trimSides(sprite: SpriteDef): SpriteDef {
  let left = sprite.width;
  let right = -1;
  for (let y = 0; y < sprite.height; y++) {
    for (let x = 0; x < sprite.width; x++) {
      if (!sprite.cells[y * sprite.width + x]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
    }
  }
  if (right < left) return sprite;
  const width = right - left + 1;
  const cells: Cell[] = [];
  for (let y = 0; y < sprite.height; y++) {
    for (let x = left; x <= right; x++) cells.push(sprite.cells[y * sprite.width + x] ?? null);
  }
  return { width, height: sprite.height, cells };
}

/** 透明な余白を切り落として、正方形の真ん中に置き直す（印として並べるとき用） */
export function squared(sprite: SpriteDef, margin = 1): SpriteDef {
  let left = sprite.width;
  let right = -1;
  let top = sprite.height;
  let bottom = -1;
  for (let y = 0; y < sprite.height; y++) {
    for (let x = 0; x < sprite.width; x++) {
      if (!sprite.cells[y * sprite.width + x]) continue;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }
  if (right < left) return sprite;
  const w = right - left + 1;
  const h = bottom - top + 1;
  const size = Math.max(w, h) + margin * 2;
  const ox = Math.floor((size - w) / 2);
  const oy = Math.floor((size - h) / 2);
  const cells = Array<Cell>(size * size).fill(null);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      cells[(y + oy) * size + x + ox] = sprite.cells[(y + top) * sprite.width + x + left] ?? null;
    }
  }
  return { width: size, height: size, cells };
}

/** 絵の中の点（マスの位置。小数でもよい） */
export interface Point {
  x: number;
  y: number;
}

/**
 * 絵を、書いた順に重ねる（後のものが手前）。x・y は置く位置で、負でもよい。
 * 戻り値の origin は、もとの (0,0) が、できた絵のどこに来たか。
 */
export function place(items: readonly { sprite: SpriteDef; x: number; y: number }[]): {
  sprite: SpriteDef;
  origin: Point;
} {
  const left = Math.min(0, ...items.map((item) => item.x));
  const top = Math.min(0, ...items.map((item) => item.y));
  const width = Math.max(0, ...items.map((item) => item.x + item.sprite.width)) - left;
  const height = Math.max(0, ...items.map((item) => item.y + item.sprite.height)) - top;
  const cells = Array<Cell>(width * height).fill(null);
  for (const { sprite, x, y } of items) {
    for (let sy = 0; sy < sprite.height; sy++) {
      for (let sx = 0; sx < sprite.width; sx++) {
        const cell = sprite.cells[sy * sprite.width + sx];
        if (cell) cells[(sy + y - top) * width + sx + x - left] = cell;
      }
    }
  }
  return { sprite: { width, height, cells }, origin: { x: -left, y: -top } };
}

/** 絵を、整数倍に大きくする */
export function enlarge(sprite: SpriteDef, times: number): SpriteDef {
  const width = sprite.width * times;
  const height = sprite.height * times;
  const cells = Array<Cell>(width * height).fill(null);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      cells[y * width + x] =
        sprite.cells[Math.floor(y / times) * sprite.width + Math.floor(x / times)] ?? null;
    }
  }
  return { width, height, cells };
}

/** 絵の、y0 行目から y1 行目（y1 は含まない）までを切り出す */
export function cropRows(sprite: SpriteDef, y0: number, y1: number): SpriteDef {
  const top = Math.max(0, y0);
  const bottom = Math.min(sprite.height, y1);
  return {
    width: sprite.width,
    height: Math.max(0, bottom - top),
    cells: sprite.cells.slice(top * sprite.width, bottom * sprite.width),
  };
}

/** 絵の色を、全体に暗くする（奥にあるものを見分けるため）。amount は 0〜1 で、大きいほど暗い */
export function darken(sprite: SpriteDef, amount: number): SpriteDef {
  const keep = 1 - amount;
  const cache = new Map<string, string>();
  const shade = (color: string): string => {
    let out = cache.get(color);
    if (!out) {
      const n = Number.parseInt(color.slice(1), 16);
      const channel = (shift: number) =>
        Math.round(((n >> shift) & 0xff) * keep)
          .toString(16)
          .padStart(2, "0");
      out = `#${channel(16)}${channel(8)}${channel(0)}`;
      cache.set(color, out);
    }
    return out;
  };
  return { ...sprite, cells: sprite.cells.map((cell) => (cell ? shade(cell) : null)) };
}
