/**
 * 生成した部品シートを、部品ごとに切り出して、1マス1色のドット絵に整える。
 *   node pixelate.cjs <入力の画像> <出力の json> [マスの大きさ（横,縦）]
 * 画像は読むだけ。背景（緑か、透明）を抜き、マス目の大きさを推定し、マスごとにいちばん多い色を採り、近い色をまとめる。
 */
const fs = require("node:fs");
const path = require("node:path");
const sharp = require("sharp");

const [input, output, forced] = process.argv.slice(2);

function isBackground(r, g, b) {
  return g > 150 && r < 130 && b < 130 && g - Math.max(r, b) > 60;
}

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

(async () => {
  // 地が透明で出てくる絵もある。透明なところは、緑の地として扱う
  const source = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height } = source.info;
  const data = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) {
    const clear = source.data[i * 4 + 3] < 128;
    data[i * 3] = clear ? 0 : source.data[i * 4];
    data[i * 3 + 1] = clear ? 255 : source.data[i * 4 + 1];
    data[i * 3 + 2] = clear ? 0 : source.data[i * 4 + 2];
  }
  const at = (x, y) => {
    const i = (y * width + x) * 3;
    return [data[i], data[i + 1], data[i + 2]];
  };

  // ── マス目の大きさを推定する: 色の変わり目が、いちばんそろう周期を探す ──
  const edgesX = [];
  const edgesY = [];
  for (let y = 0; y < height; y += 2) {
    for (let x = 1; x < width; x++) {
      if (dist(at(x, y), at(x - 1, y)) > 40) edgesX.push(x);
    }
  }
  for (let x = 0; x < width; x += 2) {
    for (let y = 1; y < height; y++) {
      if (dist(at(x, y), at(x, y - 1)) > 40) edgesY.push(y);
    }
  }
  const score = (edges, period) => {
    let re = 0;
    let im = 0;
    for (const e of edges) {
      const a = (2 * Math.PI * e) / period;
      re += Math.cos(a);
      im += Math.sin(a);
    }
    return { strength: Math.hypot(re, im) / edges.length, phase: Math.atan2(im, re) };
  };
  const pick = (edges) => {
    let best = { period: 0, strength: 0, phase: 0 };
    const all = [];
    for (let period = 5; period <= 30; period += 0.05) {
      const s = score(edges, period);
      all.push({ period, ...s });
      if (s.strength > best.strength) best = { period, ...s };
    }
    // 倍の周期でも同じくらいそろうなら、大きいほうがマスの大きさ
    const strong = all.filter((s) => s.strength >= best.strength * 0.85);
    const top = strong.sort((a, b) => b.period - a.period)[0];
    return top;
  };
  const [fx0, fy0] = forced ? forced.split(",").map(Number) : [];
  const refine = (edges, around) => {
    // 指定の近くで、いちばんそろう周期を探し直す
    let best = { period: around, ...score(edges, around) };
    for (let period = around - 0.4; period <= around + 0.4; period += 0.01) {
      const s2 = score(edges, period);
      if (s2.strength > best.strength) best = { period, ...s2 };
    }
    return best;
  };
  const gx = forced ? refine(edgesX, fx0) : pick(edgesX);
  const gy = forced ? refine(edgesY, fy0 ?? fx0) : pick(edgesY);
  const offset = (g) => {
    const o = (g.phase / (2 * Math.PI)) * g.period;
    return ((o % g.period) + g.period) % g.period;
  };
  const ox = offset(gx);
  const oy = offset(gy);
  console.log("grid", { px: gx.period.toFixed(2), sx: gx.strength.toFixed(3), ox: ox.toFixed(2) });
  console.log("grid", { py: gy.period.toFixed(2), sy: gy.strength.toFixed(3), oy: oy.toFixed(2) });

  // ── マスごとに、いちばん多い色を採る ──
  const cols = Math.ceil((width - ox) / gx.period) + 1;
  const rows = Math.ceil((height - oy) / gy.period) + 1;
  const grid = [];
  for (let cy = 0; cy < rows; cy++) {
    for (let cx = 0; cx < cols; cx++) {
      const x0 = ox + (cx - 1) * gx.period;
      const y0 = oy + (cy - 1) * gy.period;
      const counts = new Map();
      let back = 0;
      let total = 0;
      for (let fy = 0.25; fy < 0.8; fy += 0.125) {
        for (let fx = 0.25; fx < 0.8; fx += 0.125) {
          const x = Math.round(x0 + fx * gx.period);
          const y = Math.round(y0 + fy * gy.period);
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          const [r, g, b] = at(x, y);
          total++;
          if (isBackground(r, g, b)) {
            back++;
            continue;
          }
          const key = `${r >> 3},${g >> 3},${b >> 3}`;
          const entry = counts.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
          entry.n++;
          entry.r += r;
          entry.g += g;
          entry.b += b;
          counts.set(key, entry);
        }
      }
      if (total === 0 || back >= total / 2 || counts.size === 0) {
        grid.push(null);
        continue;
      }
      const top = [...counts.values()].sort((a, b) => b.n - a.n)[0];
      grid.push([Math.round(top.r / top.n), Math.round(top.g / top.n), Math.round(top.b / top.n)]);
    }
  }

  // ── 近い色をまとめる（多い色から順に代表にする） ──
  const tally = new Map();
  for (const c of grid) {
    if (!c) continue;
    const key = c.join(",");
    tally.set(key, (tally.get(key) ?? 0) + 1);
  }
  const ranked = [...tally.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k]) => k.split(",").map(Number));
  const palette = [];
  const LIMIT = 26;
  for (const c of ranked) {
    if (!palette.some((p) => dist(p, c) < LIMIT)) palette.push(c);
  }
  const nearest = (c) => {
    let best = 0;
    for (let i = 1; i < palette.length; i++) {
      if (dist(palette[i], c) < dist(palette[best], c)) best = i;
    }
    return best;
  };
  const indexed = grid.map((c) => (c ? nearest(c) : -1));
  console.log("palette", palette.length);

  // ── つながっているかたまりごとに分ける ──
  const label = new Int32Array(cols * rows).fill(-1);
  const parts = [];
  for (let start = 0; start < indexed.length; start++) {
    if (indexed[start] < 0 || label[start] >= 0) continue;
    const id = parts.length;
    const box = { x0: cols, y0: rows, x1: -1, y1: -1, n: 0 };
    const stack = [start];
    label[start] = id;
    while (stack.length) {
      const i = stack.pop();
      const x = i % cols;
      const y = Math.floor(i / cols);
      box.x0 = Math.min(box.x0, x);
      box.x1 = Math.max(box.x1, x);
      box.y0 = Math.min(box.y0, y);
      box.y1 = Math.max(box.y1, y);
      box.n++;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx;
          const ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= cols || ny >= rows) continue;
          const j = ny * cols + nx;
          if (indexed[j] >= 0 && label[j] < 0) {
            label[j] = id;
            stack.push(j);
          }
        }
      }
    }
    parts.push({ id, ...box });
  }
  const big = parts.filter((p) => p.n >= 12).sort((a, b) => a.x0 - b.x0);
  console.log(
    "parts",
    big.map((p) => `${p.x1 - p.x0 + 1}x${p.y1 - p.y0 + 1} (${p.n})`).join(" | "),
  );

  const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  const hex = (c) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
  const out = {
    palette: Object.fromEntries(palette.map((c, i) => [letters[i], hex(c)])),
    parts: big.map((p) => {
      const lines = [];
      for (let y = p.y0; y <= p.y1; y++) {
        let line = "";
        for (let x = p.x0; x <= p.x1; x++) {
          const i = y * cols + x;
          line += label[i] === p.id ? letters[indexed[i]] : ".";
        }
        lines.push(line);
      }
      // x・y は、シートの中での位置（マス）。部品を見分けるのに使う
      return { x: p.x0, y: p.y0, width: p.x1 - p.x0 + 1, height: p.y1 - p.y0 + 1, rows: lines };
    }),
  };
  fs.mkdirSync(path.dirname(output), { recursive: true });
  fs.writeFileSync(output, JSON.stringify(out, null, 1));

  // ── 確かめ用に、部品を大きく描いた画像を出す ──
  const scale = 8;
  const gap = 4;
  const sheetW = out.parts.reduce((sum, p) => sum + p.width + gap, gap);
  const sheetH = Math.max(...out.parts.map((p) => p.height)) + gap * 2;
  const pixels = Buffer.alloc(sheetW * scale * sheetH * scale * 3, 0);
  // 地は、ゲームの画面に近い紫
  for (let i = 0; i < pixels.length; i += 3) {
    pixels[i] = 0x4a;
    pixels[i + 1] = 0x3f;
    pixels[i + 2] = 0x7c;
  }
  let left = gap;
  for (const part of out.parts) {
    part.rows.forEach((line, y) => {
      [...line].forEach((letter, x) => {
        if (letter === ".") return;
        const c = palette[letters.indexOf(letter)];
        for (let sy = 0; sy < scale; sy++) {
          for (let sx = 0; sx < scale; sx++) {
            const i = (((y + gap) * scale + sy) * sheetW * scale + (left + x) * scale + sx) * 3;
            pixels[i] = c[0];
            pixels[i + 1] = c[1];
            pixels[i + 2] = c[2];
          }
        }
      });
    });
    left += part.width + gap;
  }
  const preview = path.join(path.dirname(output), `${path.basename(output, ".json")}.preview.png`);
  await sharp(pixels, { raw: { width: sheetW * scale, height: sheetH * scale, channels: 3 } })
    .png()
    .toFile(preview);
  console.log("preview", preview);
})();
