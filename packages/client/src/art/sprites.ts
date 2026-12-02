/**
 * 仮のドット絵（コードで描く）。本番の絵に差し替えるまでの間に使う。
 *
 * 絵柄の決まり（docs/02_content.md）:
 * - 輪郭線は使わない。黒い縁取りは禁止。色の面と明暗の差で形を見せる
 * - 動物・武器・雑魚は 32×32（figures.ts）。印とフロアの絵は 16×16
 * - 色は共通の配色から選ぶ
 * - 駒は、動物と武器を重ねた絵を、その形のまま型抜きした板として使う
 */

import { FIGURES, WEAPON_IN_FRONT, WEAPON_OFFSET } from "./figures.ts";
import { fromRows, type SpriteDef, squared, stack, trimSides, withRim } from "./paint.ts";
import { PALETTE } from "./palette.ts";
import {
  type Figure,
  type HeldDef,
  type HoldDef,
  heldFor,
  portrait,
  pose,
  RIGS,
  turn,
} from "./rig.ts";

export { PALETTE };

/** 外周のフロアに出るもの（カード、箱、レアドロップ） */
const floorSprites: Record<string, SpriteDef> = {
  "floor.card": fromRows(
    [
      "................",
      "....bbbbbbb.....",
      "....bBBBBBb.....",
      "....bBBBBBbccc..",
      "....bBByBBbwwc..",
      "....bByyyBbwwc..",
      "....bBByBBbwwc..",
      "....bBBBBBbwwc..",
      "....bBBBBBbwwc..",
      "....bBBBBBbwwc..",
      "....bbbbbbbwwc..",
      "......cwwwwwwc..",
      "......cccccccc..",
      "................",
      "................",
      "................",
    ],
    {
      b: PALETTE.blue,
      B: PALETTE.blueLight,
      y: PALETTE.gold,
      c: PALETTE.sand,
      w: PALETTE.paper,
    },
  ),
  "floor.box": fromRows(
    [
      "................",
      "................",
      "................",
      "...bbbbbbbbbb...",
      "..bBBBBBBBBBBb..",
      "..bBBBBBBBBBBb..",
      "..bbbbbbbbbbbb..",
      "..yyyyyyyyyyyy..",
      "..bbbbbyybbbbb..",
      "..bBBBByyBBBBb..",
      "..bBBBBBBBBBBb..",
      "..bBBBBBBBBBBb..",
      "..bbbbbbbbbbbb..",
      "..dddddddddddd..",
      "................",
      "................",
    ],
    { b: PALETTE.brown, B: PALETTE.tan, y: PALETTE.gold, d: PALETTE.brownDark },
  ),
  /** 開いた箱 */
  "floor.box.open": fromRows(
    [
      "................",
      "...bbbbbbbbbb...",
      "..bBBBBBBBBBBb..",
      "..bbbbbbbbbbbb..",
      "....y..yy..y....",
      "...y..yyyy..y...",
      "..bbbbbbbbbbbb..",
      "..byyyyyyyyyyb..",
      "..bbbbbyybbbbb..",
      "..bBBBByyBBBBb..",
      "..bBBBBBBBBBBb..",
      "..bBBBBBBBBBBb..",
      "..bbbbbbbbbbbb..",
      "..dddddddddddd..",
      "................",
      "................",
    ],
    { b: PALETTE.brown, B: PALETTE.tan, y: PALETTE.gold, d: PALETTE.brownDark },
  ),
  "floor.rare": fromRows(
    [
      "................",
      ".......yy.......",
      ".......yy.......",
      "......yyyy......",
      "......yyyy......",
      ".yyyyyyyyyyyyyy.",
      "..yyyywwyyyyyy..",
      "...yyywyyyyyy...",
      "....yyyyyyyy....",
      "....yyyyyyyy....",
      "...yyyyOOyyyy...",
      "...yyyO..Oyyy...",
      "..yyyO....Oyyy..",
      "..yO........Oy..",
      "................",
      "................",
    ],
    { y: PALETTE.gold, w: PALETTE.cream, O: PALETTE.orange },
  ),
};

const HEART_TOP = ["................", "................", "...hhh....hhh...", "..hhhhh..hhhhh.."];
const HEART_BOTTOM = [
  "....hhhhhhHH....",
  ".....hhhhHH.....",
  "......hhHH......",
  ".......HH.......",
  "................",
  "................",
];
const CHEVRONS = [
  ".......yy.......",
  "......yyyy......",
  ".....yyyyyy.....",
  "....yyy..yyy....",
  "...yyy....yyy...",
];

/** 文字の代わりに使う印（体力、経験値、レベルなど） */
const iconSprites: Record<string, SpriteDef> = {
  "icon.hp": fromRows(
    [
      ...HEART_TOP,
      ".hhwwhhhhhhhhhh.",
      ".hhwhhhhhhhhhhh.",
      ".hhhhhhhhhhhhhh.",
      ".hhhhhhhhhhhhhh.",
      "..hhhhhhhhhhhH..",
      "...hhhhhhhhHH...",
      ...HEART_BOTTOM,
    ],
    { h: PALETTE.pink, H: PALETTE.pinkDark, w: PALETTE.cream },
  ),
  /** 回復: 十字の入ったハート */
  "icon.heal": fromRows(
    [
      ...HEART_TOP,
      ".hhwwhhcchhhhhh.",
      ".hhwhhhcchhhhhh.",
      ".hhhhcccccchhhh.",
      ".hhhhcccccchhhh.",
      "..hhhhhcchhhhH..",
      "...hhhhcchhHH...",
      ...HEART_BOTTOM,
    ],
    { h: PALETTE.pink, H: PALETTE.pinkDark, w: PALETTE.pinkLight, c: PALETTE.cream },
  ),
  /** 最大体力: 上向きの矢印が入った、金のハート */
  "icon.maxHp": fromRows(
    [
      ...HEART_TOP,
      ".hhwwhhcchhhhhh.",
      ".hhwhhcccchhhhh.",
      ".hhhhcccccchhhh.",
      ".hhhhhhcchhhhhh.",
      "..hhhhhcchhhhH..",
      "...hhhhcchhHH...",
      ...HEART_BOTTOM,
    ],
    { h: PALETTE.gold, H: PALETTE.orange, w: PALETTE.cream, c: PALETTE.paper },
  ),
  /** 経験値: 青緑の結晶 */
  "icon.xp": fromRows(
    [
      "................",
      "................",
      ".......gg.......",
      "......gggg......",
      ".....gGGggg.....",
      "....gGGggggg....",
      "...gGgggggggg...",
      "..gggggggggggg..",
      "...dddddddddd...",
      "....dddddddd....",
      ".....dddddd.....",
      "......dddd......",
      ".......dd.......",
      "................",
      "................",
      "................",
    ],
    { g: PALETTE.tealLight, G: PALETTE.cream, d: PALETTE.teal },
  ),
  /** レベルアップ: 上向きの山形 */
  "icon.level": fromRows(
    [
      "................",
      "................",
      ...CHEVRONS,
      "................",
      ...CHEVRONS,
      "................",
      "................",
      "................",
    ],
    { y: PALETTE.gold },
  ),
  /** 崩壊: 割れて落ちていくフロア */
  "icon.crumble": fromRows(
    [
      "................",
      "..vvvvv..vvvvv..",
      "..vvvvv...vvvv..",
      "..vvvv..v.vvvv..",
      "..vvvv.vv..vvv..",
      "..VVV..VV..VVV..",
      "..ppp..pp..ppp..",
      "................",
      "....vvv..vv.....",
      "....VVV..VV.....",
      "....ppp..pp.....",
      "................",
      "...vv......vv...",
      "...pp......pp...",
      "................",
      "................",
    ],
    { v: PALETTE.violet, V: PALETTE.indigo, p: PALETTE.pink },
  ),
};

/** 武器を印として並べるときの絵（余白を切って、真ん中に置き直したもの） */
const weaponIcons = Object.fromEntries(
  Object.entries(FIGURES)
    .filter(([name]) => name.startsWith("weapon."))
    .map(([name, sprite]) => [name, squared(sprite)]),
);

/** 部品から組み立てる動物の、立ち絵（腕を下へたらした姿）。カードなどに並べる */
const rigPortraits = Object.fromEntries(
  Object.entries(RIGS).map(([id, rig]) => [id, squared(portrait(rig))]),
);

export const SPRITES: Readonly<Record<string, SpriteDef>> = {
  ...FIGURES,
  ...rigPortraits,
  ...weaponIcons,
  ...floorSprites,
  ...iconSprites,
  "floor.heal": iconSprites["icon.heal"] as SpriteDef,
};

/** データがない場合に使う、目印だけの絵 */
const fallback: SpriteDef = fromRows(
  Array.from({ length: 16 }, (_, y) => (y > 3 && y < 14 ? "....xxxxxxxx...." : "................")),
  { x: PALETTE.cream },
);

/** 武器のドット絵の名前 */
export function weaponSprite(weaponId: string): string {
  return `weapon.${weaponId}`;
}

/** ドット絵をキャンバスに描く。1マスを scale ピクセルの四角にする */
function toCanvas(sprite: SpriteDef, scale: number): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = sprite.width * scale;
  canvas.height = sprite.height * scale;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  for (let y = 0; y < sprite.height; y++) {
    for (let x = 0; x < sprite.width; x++) {
      const color = sprite.cells[y * sprite.width + x];
      if (!color) continue;
      ctx.fillStyle = color;
      ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return canvas;
}

function toImage(key: string, make: () => SpriteDef): HTMLImageElement {
  let url = imageCache.get(key);
  if (!url) {
    url = toCanvas(make(), 1).toDataURL();
    imageCache.set(key, url);
  }
  const image = document.createElement("img");
  image.src = url;
  image.alt = "";
  image.className = "pix";
  return image;
}

const imageCache = new Map<string, string>();

/**
 * ドット絵をキャンバスに描く。1マスを scale ピクセルの四角にする。
 * 大きめに描いておくと、画面上で拡大縮小されても角がにじみにくい。
 */
export function drawSprite(spriteId: string, scale: number): HTMLCanvasElement {
  return toCanvas(SPRITES[spriteId] ?? fallback, scale);
}

/** HUD に置くためのドット絵の画像。にじませずに拡大する */
export function spriteImage(spriteId: string): HTMLImageElement {
  return toImage(spriteId, () => SPRITES[spriteId] ?? fallback);
}

/** 駒の板の絵 */
export interface PieceArt {
  canvas: HTMLCanvasElement;
  /** 体の真ん中が、絵の左から何割のところにあるか（0〜1）。持つものが前へはみ出すと、0.5 からずれる */
  bodyCenter: number;
  /** 絵の高さが、体の高さの何倍か（頭より上へはみ出すものがあると、1 より大きい） */
  tall: number;
  /** 部品を回して重ねた絵か */
  turned: boolean;
}

/**
 * コードで描いた動物（部品に分かれていない絵）の駒。動物に武器を重ね、その形のまま型抜きして、薄い縁を付ける。
 */
function flatPiece(characterId: string, weaponName: string): SpriteDef {
  const animal = SPRITES[characterId] ?? fallback;
  // 重ねるときは、持つ位置に合わせて描いた元の絵を使う
  const weapon = FIGURES[weaponName];
  const body = { sprite: animal, dx: 0 };
  let art = animal;
  if (weapon) {
    // 柄の長い武器は動物のうしろ、盾や札は手前に重ねる
    const held = { sprite: weapon, dx: WEAPON_OFFSET };
    art = stack(WEAPON_IN_FRONT[weaponName] ? [body, held] : [held, body]);
  }
  return withRim(trimSides(art), PALETTE.paper);
}

const partCache = new WeakMap<SpriteDef, HTMLCanvasElement>();

function partCanvas(sprite: SpriteDef): HTMLCanvasElement {
  let canvas = partCache.get(sprite);
  if (!canvas) {
    canvas = toCanvas(sprite, 1);
    partCache.set(sprite, canvas);
  }
  return canvas;
}

/** 絵の形に沿って、薄い縁を付ける（型抜きした板の縁）。下は、台座にささる側なので付けない */
function rimmed(source: HTMLCanvasElement, rim: number, color: string): HTMLCanvasElement {
  const shape = document.createElement("canvas");
  shape.width = source.width;
  shape.height = source.height;
  const tint = shape.getContext("2d");
  const out = document.createElement("canvas");
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext("2d");
  if (!tint || !ctx) return source;
  tint.drawImage(source, 0, 0);
  tint.globalCompositeOperation = "source-in";
  tint.fillStyle = color;
  tint.fillRect(0, 0, shape.width, shape.height);
  for (let step = 0; step < 16; step++) {
    const angle = (step / 16) * Math.PI * 2;
    ctx.drawImage(shape, Math.round(Math.cos(angle) * rim), Math.round(Math.sin(angle) * rim));
  }
  ctx.drawImage(source, 0, 0);
  return out;
}

/**
 * 組み立てた姿を描く。部品は、ドット絵のまま、支点のまわりに回して重ねる（ドットは打ち直さない）。
 * 足もとより下は描かない。持つものは、体の幅や高さからはみ出してよい。
 */
function drawFigure(figure: Figure, scale: number): PieceArt {
  let left = -0.5;
  let right = figure.bodyWidth - 0.5;
  let top = -0.5;
  const feet = figure.bodyHeight - 0.5;
  for (const layer of figure.layers) {
    for (const cx of [-0.5, layer.sprite.width - 0.5]) {
      for (const cy of [-0.5, layer.sprite.height - 0.5]) {
        const p = turn({ x: cx - layer.pivot.x, y: cy - layer.pivot.y }, layer.angle);
        left = Math.min(left, layer.at.x + p.x);
        right = Math.max(right, layer.at.x + p.x);
        top = Math.min(top, layer.at.y + p.y);
      }
    }
  }
  const rim = Math.max(1, Math.round(figure.bodyHeight / 40)) * scale;
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil((right - left) * scale) + rim * 2;
  canvas.height = Math.ceil((feet - top) * scale) + rim;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.imageSmoothingEnabled = false;
    for (const layer of figure.layers) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.translate((layer.at.x - left) * scale + rim, (layer.at.y - top) * scale + rim);
      // 画面では、時計回りが正。組み立ての角度（前へ振り上げるのが正）とは逆向き
      ctx.rotate((-layer.angle * Math.PI) / 180);
      ctx.scale(scale, scale);
      ctx.drawImage(partCanvas(layer.sprite), -(layer.pivot.x + 0.5), -(layer.pivot.y + 0.5));
    }
  }
  return {
    canvas: rimmed(canvas, rim, PALETTE.paper),
    bodyCenter: (((figure.bodyWidth - 1) / 2 - left) * scale + rim) / canvas.width,
    tall: canvas.height / (figure.bodyHeight * scale),
    turned: true,
  };
}

const artCache = new Map<string, PieceArt>();

/**
 * 駒の板の絵。キャラ（動物と武器）の形そのものが板になる（四角い地は描かない）。
 * scale は、1マスを何ピクセルで描くか。
 */
export function drawPiece(characterId: string, weaponId: string | null, scale: number): PieceArt {
  const key = `${characterId}:${weaponId ?? ""}:${scale}`;
  let art = artCache.get(key);
  if (!art) {
    const weaponName = weaponId ? weaponSprite(weaponId) : "";
    const rig = RIGS[characterId];
    art = rig
      ? drawFigure(pose(rig, heldFor(weaponName)), scale)
      : {
          canvas: toCanvas(flatPiece(characterId, weaponName), scale),
          bodyCenter: 0.5,
          tall: 1,
          turned: false,
        };
    artCache.set(key, art);
  }
  return art;
}

/**
 * 持つものを指定して、駒の絵を描く（大きさの見本用）。部品のない動物は null。
 * hold を渡すと、持つものの決まった構えの代わりに、その構えで描く（振った姿など）
 */
export function drawWith(
  characterId: string,
  held: HeldDef | null,
  scale: number,
  hold?: HoldDef,
): PieceArt | null {
  const rig = RIGS[characterId];
  return rig ? drawFigure(pose(rig, held, hold), scale) : null;
}

/** 部品を回して重ねた絵を、画面用に描くときの細かさ（1マスあたりのピクセル数） */
const TURNED_SCALE = 4;

/** 駒の板の絵を、画像として返す。art は、体の位置と大きさ（置くときに使う） */
export function pieceImage(
  characterId: string,
  weaponId: string | null,
): { image: HTMLImageElement; art: PieceArt } {
  const key = `piece:${characterId}:${weaponId ?? ""}`;
  const art = drawPiece(characterId, weaponId, RIGS[characterId] ? TURNED_SCALE : 1);
  let url = imageCache.get(key);
  if (!url) {
    url = art.canvas.toDataURL();
    imageCache.set(key, url);
  }
  const image = document.createElement("img");
  image.src = url;
  image.alt = "";
  // 回して重ねた絵は細かく描いてあるので、にじませずに拡大する指定は付けない
  if (!art.turned) image.className = "pix";
  return { image, art };
}
