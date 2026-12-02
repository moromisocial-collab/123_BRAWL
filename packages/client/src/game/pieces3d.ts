import type { PlayerId } from "@brawl/core";
import {
  type Camera,
  CanvasTexture,
  Color,
  CylinderGeometry,
  GreaterDepth,
  Group,
  LinearFilter,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  RingGeometry,
  SRGBColorSpace,
  type Vector3,
} from "three";
import { drawPiece } from "../art/sprites.ts";
import { blobShadow } from "../art/textures.ts";

/**
 * 立体の盤の上に置く駒（円い台座に、キャラの形の板をさしたもの）。
 * 中央の盤（board.ts）と、外周の場（field3d.ts）で、同じ駒を使う。
 */

export interface Piece {
  id: PlayerId;
  /** キャラと武器（板の絵に使う） */
  characterId: string;
  weaponId: string;
  /** 席の色。台座と板の縁に使う */
  color: string;
  isYou: boolean;
}

/** 駒の寸法（1マスを1とする） */
export const PIECE = {
  /** 板の高さ、台座の半径と厚み */
  size: 1,
  baseRadius: 0.4,
  baseHeight: 0.1,
  /** 溜め状態のときに、台座のまわりに出す輪の色 */
  chargedColor: 0xffc247,
  /** ブロックの裏に隠れたときに見せる点線: 線の太さと、点の長さ（板の高さに対する割合）、席の色に混ぜる白の量 */
  ghostLine: 1 / 26,
  ghostDash: 1 / 13,
  ghostWhite: 0.72,
} as const;

export interface PieceView {
  group: Group;
  ring: Mesh<RingGeometry, MeshBasicMaterial>;
  color: string;
  sprite: Mesh<PlaneGeometry, MeshBasicMaterial>;
  /** ブロックの裏に隠れた部分にだけ見える、点線の輪郭（使わない場では null） */
  ghost: Mesh<PlaneGeometry, MeshBasicMaterial> | null;
  marker: Mesh | null;
  phase: number;
}

/** 見下ろす角度（度）から、立てた板を縦に伸ばす割合を求める（見下ろすと、縦につぶれて見えるぶん） */
export function spriteStretchFor(pitchDeg: number): number {
  return 1 / Math.cos((pitchDeg * Math.PI) / 180);
}

/**
 * キャラの形の輪郭を、点線にした絵を作る（ブロックの裏にいることを示すために使う）。
 * 板の絵の、透明でない所のふちだけを、とびとびに残す
 */
function dottedOutline(plate: HTMLCanvasElement, color: string): CanvasTexture {
  const { width, height } = plate;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const source = plate.getContext("2d")?.getImageData(0, 0, width, height);
  const ctx = canvas.getContext("2d");
  if (source && ctx) {
    const line = Math.max(2, Math.round(height * PIECE.ghostLine));
    const dash = Math.max(4, Math.round(height * PIECE.ghostDash));
    const tint = new Color(color).lerp(new Color("#ffffff"), PIECE.ghostWhite);
    const solid = (x: number, y: number): boolean =>
      x >= 0 &&
      y >= 0 &&
      x < width &&
      y < height &&
      (source.data[(y * width + x) * 4 + 3] ?? 0) > 127;
    const out = ctx.createImageData(width, height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!solid(x, y)) continue;
        const edge =
          !solid(x - line, y) || !solid(x + line, y) || !solid(x, y - line) || !solid(x, y + line);
        if (!edge || (Math.floor(x / dash) + Math.floor(y / dash)) % 2 !== 0) continue;
        const at = (y * width + x) * 4;
        out.data[at] = Math.round(tint.r * 255);
        out.data[at + 1] = Math.round(tint.g * 255);
        out.data[at + 2] = Math.round(tint.b * 255);
        out.data[at + 3] = 255;
      }
    }
    ctx.putImageData(out, 0, 0);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  return texture;
}

/**
 * 駒を1つ作る。index は、待機の動きをずらすための番号。
 * ghost を true にすると、ブロックの裏に隠れた部分を、点線の輪郭で見せる
 */
export function createPieceView(
  piece: Piece,
  stretch: number,
  index: number,
  options: { ghost?: boolean } = {},
): PieceView {
  const group = new Group();

  const shadow = new Mesh(
    new PlaneGeometry(0.86, 0.86),
    new MeshBasicMaterial({ map: blobShadow(), transparent: true, depthWrite: false }),
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  shadow.renderOrder = 2;

  // 溜め状態の印（ふだんは見せない。溜めている間だけ、台座のまわりに金の輪を出す）
  const ring = new Mesh(
    new RingGeometry(PIECE.baseRadius + 0.04, PIECE.baseRadius + 0.14, 28),
    new MeshBasicMaterial({
      color: PIECE.chargedColor,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.03;
  ring.renderOrder = 3;
  ring.visible = false;

  // 円い台座。直径の方向に切れ込みがあり、そこに板がささっている
  const seat = new Color(piece.color);
  const base = new Mesh(
    new CylinderGeometry(PIECE.baseRadius, PIECE.baseRadius * 1.06, PIECE.baseHeight, 28),
    [
      new MeshBasicMaterial({ color: seat.clone().multiplyScalar(0.62) }),
      new MeshBasicMaterial({ color: seat }),
      new MeshBasicMaterial({ color: seat.clone().multiplyScalar(0.62) }),
    ],
  );
  base.position.y = PIECE.baseHeight / 2;
  base.renderOrder = 3;
  const slit = new Mesh(
    new PlaneGeometry(PIECE.baseRadius * 1.7, 0.09),
    new MeshBasicMaterial({ color: seat.clone().multiplyScalar(0.36) }),
  );
  slit.rotation.x = -Math.PI / 2;
  slit.position.y = PIECE.baseHeight + 0.004;
  slit.renderOrder = 3;

  // キャラの形に型抜きした板（四角い地は描かない）
  const art = drawPiece(piece.characterId, piece.weaponId, 8);
  const plate = art.canvas;
  const texture = new CanvasTexture(plate);
  texture.colorSpace = SRGBColorSpace;
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = false;
  // 体の高さを1として板を作り、体の真ん中が駒の中心に来るようにずらす（持つものは、はみ出してよい）
  const wide = (plate.width / plate.height) * art.tall;
  const geometry = new PlaneGeometry(wide, art.tall);
  geometry.translate((0.5 - art.bodyCenter) * wide, art.tall / 2, 0);
  const sprite = new Mesh(
    geometry,
    new MeshBasicMaterial({ map: texture, transparent: true, alphaTest: 0.5 }),
  );
  // 位置と大きさは、毎フレーム updatePieceView で決める（遠近による傾きを打ち消すため）
  sprite.matrixAutoUpdate = false;
  sprite.renderOrder = 4;

  // 隠れた部分の点線: 手前に地形がある所にだけ描く（奥行きの判定を逆にする）。
  // 地形の後、駒の前に描くので、ほかの駒の上には出ない
  let ghost: Mesh<PlaneGeometry, MeshBasicMaterial> | null = null;
  if (options.ghost) {
    ghost = new Mesh(
      geometry,
      new MeshBasicMaterial({
        map: dottedOutline(plate, piece.color),
        alphaTest: 0.5,
        depthFunc: GreaterDepth,
        depthWrite: false,
      }),
    );
    ghost.matrixAutoUpdate = false;
    ghost.renderOrder = 1;
    group.add(ghost);
  }

  let marker: Mesh | null = null;
  if (piece.isYou) {
    marker = new Mesh(
      new PlaneGeometry(0.26, 0.26 * stretch),
      new MeshBasicMaterial({ map: youMarker(), transparent: true, alphaTest: 0.5 }),
    );
    marker.renderOrder = 5;
    group.add(marker);
  }

  group.add(shadow, ring, base, slit, sprite);
  return { group, ring, color: piece.color, sprite, ghost, marker, phase: index * 1.7 };
}

/**
 * 駒の板を、毎フレーム整える。ゆっくり呼吸するように伸び縮みさせ、
 * 画面の端で外側へ傾いて見えるぶんを、逆向きに傾けて、まっすぐ立って見せる。
 */
export function updatePieceView(
  piece: PieceView,
  camera: Camera,
  scratch: Vector3,
  seconds: number,
  pitchDeg: number,
  stretch: number,
): void {
  const height = PIECE.size * stretch;
  const sinPitch = Math.sin((pitchDeg * Math.PI) / 180);
  const breath = 1 + Math.sin(seconds * 2.4 + piece.phase) * 0.025;
  const seen = scratch.copy(piece.group.position).applyMatrix4(camera.matrixWorldInverse);
  const lean = seen.z < 0 ? (seen.x * sinPitch) / seen.z : 0;
  const tall = height * breath;
  piece.sprite.matrix.set(
    PIECE.size,
    lean * tall,
    0,
    0,
    0,
    tall,
    0,
    PIECE.baseHeight,
    0,
    0,
    1,
    0,
    0,
    0,
    0,
    1,
  );
  piece.ghost?.matrix.copy(piece.sprite.matrix);
  if (piece.marker) {
    piece.marker.position.y = PIECE.baseHeight + height + 0.28 + Math.sin(seconds * 4) * 0.06;
  }
}

/** 自分のキャラの頭上に出す、下向きの三角 */
function youMarker(): CanvasTexture {
  const size = 7;
  const scale = 8;
  const canvas = document.createElement("canvas");
  canvas.width = size * scale;
  canvas.height = size * scale;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#fff2d6";
    for (let y = 0; y < 4; y++) {
      ctx.fillRect(y * scale, (y + 1) * scale, (size - y * 2) * scale, scale);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
