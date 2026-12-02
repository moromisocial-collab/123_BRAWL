import { CanvasTexture, NearestFilter, SRGBColorSpace, type Texture } from "three";

/**
 * 盤の配色と、小さな模様。
 * 世界は「おもちゃ箱」。盤は、はっきりした原色のブロックを積んで作る（色で高さが分かる）。
 */
export const TERRAIN = {
  /** 高さごとのブロックの色。0 = 盤（緑）、1段目 = 黄、2段目 = 赤、3段目 = 青、それより上 = 白 */
  levels: ["#3aa35a", "#ffd23f", "#e8483f", "#2f6fd0", "#fdf6e3"],
  /** 乗れないもの（ピン）と、その帯 */
  obstacle: "#f08a24",
  obstacleBand: "#fdf6e3",
  void: "#241b3a",
} as const;

/** 高さに当たるブロックの色 */
export function levelColor(level: number): string {
  const index = Math.max(0, Math.min(level, TERRAIN.levels.length - 1));
  return TERRAIN.levels[index] ?? TERRAIN.levels[0];
}

/** マスの色分け用: 薄い塗り + はっきりした縁取り。色は材質側で付ける */
export function tileFrame(): Texture {
  const size = 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "rgba(255,255,255,0.42)";
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = "rgba(255,255,255,1)";
    ctx.fillRect(0, 0, size, 3);
    ctx.fillRect(0, size - 3, size, 3);
    ctx.fillRect(0, 0, 3, size);
    ctx.fillRect(size - 3, 0, 3, size);
  }
  const texture = new CanvasTexture(canvas);
  texture.magFilter = NearestFilter;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

/** キャラの足元に落とす丸い影 */
export function blobShadow(): Texture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, "rgba(36,27,58,0.55)");
    gradient.addColorStop(0.7, "rgba(36,27,58,0.35)");
    gradient.addColorStop(1, "rgba(36,27,58,0)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  return new CanvasTexture(canvas);
}

/** 背景: 上は深い藍色、下へ向かって紫がかった桃色の霞 */
export function skyGradient(): Texture {
  const canvas = document.createElement("canvas");
  canvas.width = 4;
  canvas.height = 256;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
    gradient.addColorStop(0, "#1c1633");
    gradient.addColorStop(0.45, "#2a2047");
    gradient.addColorStop(0.8, "#4a2f5e");
    gradient.addColorStop(1, "#7a4470");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}
