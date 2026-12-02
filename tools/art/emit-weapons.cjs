// 整えた武器のシート（json）から、ゲームに取り込む TypeScript のデータを書き出す。
//   node emit-weapons.cjs <出力の ts> <シートの json>=<並び>:<品目,品目,…> [<シートの json>=… …]
//
// 並び: rows = 上の段から、段の中は左から / cols = 左の列から、列の中は上から
// 品目: 名前:向き:長さ[x幅]
//   向き: h = 横に寝かせて描いてある（先が右）。先が上になるように、左へ90度回す
//         v = 立てて描いてある。そのまま使う
//   長さ・幅: 取り込んだ後の、縦・横のマスの数。幅を書かなければ、幅は変えない
//   長さの前に ~ を付けると、その大きさに描き直す（小さく出したいものが、大きく描かれて出てきたとき）。
//     新しいマスごとに、重なる元のマスの中で、いちばん多い色を採る。細かい模様はつぶれる
//   名前が _ の品目は、取り込まない（描き直した絵が別のシートにあるとき）
//
// 大きさを合わせるのに、絵を縮めない。同じ並びの行（列）が続くところから、1行ずつ抜く（足りなければ、1行ずつ増やす）。
// 柄や平らな面から先に詰まるので、穂先・刃・飾りの形は変わりにくい。
const fs = require("node:fs");
const [output, ...sheets] = process.argv.slice(2);

/** かたまりを、近いもの同士（すき間が GAP マス以下）でまとめて、品目にする */
const GAP = 2;
function itemsOf(parts) {
  const items = parts.map((p) => ({
    x0: p.x,
    y0: p.y,
    x1: p.x + p.width - 1,
    y1: p.y + p.height - 1,
    parts: [p],
  }));
  for (let merged = true; merged; ) {
    merged = false;
    for (let a = 0; a < items.length && !merged; a++) {
      for (let b = a + 1; b < items.length && !merged; b++) {
        const A = items[a];
        const B = items[b];
        const apart =
          A.x1 + GAP < B.x0 || B.x1 + GAP < A.x0 || A.y1 + GAP < B.y0 || B.y1 + GAP < A.y0;
        if (apart) continue;
        A.x0 = Math.min(A.x0, B.x0);
        A.y0 = Math.min(A.y0, B.y0);
        A.x1 = Math.max(A.x1, B.x1);
        A.y1 = Math.max(A.y1, B.y1);
        A.parts.push(...B.parts);
        items.splice(b, 1);
        merged = true;
      }
    }
  }
  return items;
}

/** 読む順に並べる。lo・hi は、段（列）を分ける向きの端。along は、段（列）の中で並べる向き */
function inOrder(items, lo, hi, along) {
  const bands = [];
  for (const item of [...items].sort((a, b) => a[lo] - b[lo])) {
    const band = bands.find((b) => item[lo] <= b.hi && item[hi] >= b.lo);
    if (band) {
      band.items.push(item);
      band.lo = Math.min(band.lo, item[lo]);
      band.hi = Math.max(band.hi, item[hi]);
    } else {
      bands.push({ lo: item[lo], hi: item[hi], items: [item] });
    }
  }
  return bands.flatMap((band) => band.items.sort((a, b) => a[along] - b[along]));
}

/** 品目のマスを、1枚の表にする */
function gridOf(item) {
  const width = item.x1 - item.x0 + 1;
  const height = item.y1 - item.y0 + 1;
  const grid = Array.from({ length: height }, () => Array(width).fill("."));
  for (const part of item.parts) {
    part.rows.forEach((row, y) => {
      [...row].forEach((letter, x) => {
        if (letter !== ".") grid[part.y - item.y0 + y][part.x - item.x0 + x] = letter;
      });
    });
  }
  return grid;
}

/** 左へ90度回す: 右の端が上になり、下を向いていた側が前（右）になる */
function turnLeft(grid) {
  const height = grid.length;
  const width = grid[0].length;
  const out = [];
  for (let y = 0; y < width; y++) {
    const row = [];
    for (let x = 0; x < height; x++) row.push(grid[x][width - 1 - y]);
    out.push(row);
  }
  return out;
}

const transpose = (grid) => grid[0].map((_, x) => grid.map((row) => row[x]));

/**
 * 行の数を target に合わせる。同じ行がいちばん長く続くところの真ん中から、1行ずつ抜く（足りなければ増やす）。
 * 同じ行が続くところがないのに抜いた数（形が変わった数）を lossy に数える
 */
function fitRows(grid, target, stats) {
  const rows = grid.map((row) => [...row]);
  while (rows.length !== target) {
    let best = { start: 0, length: 0 };
    for (let y = 0; y < rows.length; ) {
      let end = y + 1;
      while (end < rows.length && rows[end].join("") === rows[y].join("")) end++;
      if (end - y > best.length) best = { start: y, length: end - y };
      y = end;
    }
    const at = best.start + Math.floor(best.length / 2);
    if (rows.length > target) {
      if (best.length < 2) stats.lossy++;
      rows.splice(at, 1);
    } else {
      rows.splice(at, 0, [...rows[at]]);
    }
  }
  return rows;
}

/** 決めた大きさに描き直す。新しいマスごとに、重なる元のマスの中で、いちばん多い色を採る（半分以上が空なら、空） */
function resample(grid, wide, long) {
  const srcH = grid.length;
  const srcW = grid[0].length;
  const out = [];
  for (let ty = 0; ty < long; ty++) {
    const row = [];
    const y0 = (ty * srcH) / long;
    const y1 = ((ty + 1) * srcH) / long;
    for (let tx = 0; tx < wide; tx++) {
      const x0 = (tx * srcW) / wide;
      const x1 = ((tx + 1) * srcW) / wide;
      const weight = new Map();
      for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
        for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
          const area =
            (Math.min(y1, y + 1) - Math.max(y0, y)) * (Math.min(x1, x + 1) - Math.max(x0, x));
          weight.set(grid[y][x], (weight.get(grid[y][x]) ?? 0) + area);
        }
      }
      const total = [...weight.values()].reduce((a, b) => a + b, 0);
      const empty = weight.get(".") ?? 0;
      weight.delete(".");
      const top = [...weight.entries()].sort((a, b) => b[1] - a[1])[0];
      row.push(!top || empty > total / 2 ? "." : top[0]);
    }
    out.push(row);
  }
  return out;
}

const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
const art = [];
for (const sheet of sheets) {
  const [file, spec] = sheet.split("=");
  const [order, list] = spec.split(":", 1).concat(spec.slice(spec.indexOf(":") + 1));
  const j = JSON.parse(fs.readFileSync(file, "utf8"));
  const found = itemsOf(j.parts);
  const sorted =
    order === "cols" ? inOrder(found, "x0", "x1", "y0") : inOrder(found, "y0", "y1", "x0");
  const wanted = list.split(",");
  if (sorted.length !== wanted.length) {
    throw new Error(
      `${file}: 品目の数（${sorted.length}）が、指定（${wanted.length}）と合いません`,
    );
  }
  sorted.forEach((item, index) => {
    const [name, turn, size] = wanted[index].split(":");
    if (name === "_") return;
    const redraw = size.startsWith("~");
    const [long, wide] = size.replace("~", "").split("x").map(Number);
    const raw = turn === "h" ? turnLeft(gridOf(item)) : gridOf(item);
    const stats = { lossy: 0 };
    let grid;
    if (redraw) {
      grid = resample(raw, wide ?? Math.round((raw[0].length * long) / raw.length), long);
    } else {
      grid = fitRows(raw, long, stats);
      if (wide) grid = transpose(fitRows(transpose(grid), wide, stats));
    }
    const rows = grid.map((row) => row.join(""));
    // 色の文字はシートごとに決まっているので、品目ごとに、使っている色だけを持たせる
    const used = [...new Set(rows.join("").replaceAll(".", ""))].sort(
      (a, b) => letters.indexOf(a) - letters.indexOf(b),
    );
    const palette = Object.fromEntries(used.map((letter) => [letter, j.palette[letter]]));
    art.push({ name, rows, palette });
    console.log(
      name,
      `${raw[0].length}x${raw.length} → ${rows[0].length}x${rows.length}`,
      stats.lossy ? `（形が変わった行・列: ${stats.lossy}）` : "",
    );
  });
}

const entry = (a) => `  /** ${a.rows[0].length}×${a.rows.length} */
  ${a.name}: {
    palette: ${JSON.stringify(a.palette)},
    rows: [
${a.rows.map((r) => `      "${r}",`).join("\n")}
    ],
  },`;
const text = `/**
 * 画像生成で作った、武器の絵。長いものは、先を上にして立てた向き。刃や房のあるものは、それが前（右）。
 * 生成した絵を、1マス1色に整えたもの。手で書き換えない（作り直すときは、元の絵から変換し直す）。
 */

export interface WeaponArt {
  readonly palette: Readonly<Record<string, string>>;
  readonly rows: readonly string[];
}

export const WEAPON_ART = {
${art.map(entry).join("\n")}
} as const satisfies Record<string, WeaponArt>;
`;
fs.writeFileSync(output, text);
