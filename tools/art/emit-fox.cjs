// 整えた部品（json）から、ゲームに取り込む TypeScript のデータを書き出す
const fs = require("node:fs");
const [input, output] = process.argv.slice(2);
const j = JSON.parse(fs.readFileSync(input, "utf8"));
const [body, arm, talisman] = j.parts;

// 体: 肩の切り口（薄茶）の真ん中を「肩の点」にして、切り口は着物の白で塗りつぶす
const stump = [];
body.rows.forEach((row, y) => {
  if (y < 36 || y > 46) return;
  [...row].forEach((letter, x) => {
    if (letter === "l") stump.push([x, y]);
  });
});
const cx = Math.round(stump.reduce((s, p) => s + p[0], 0) / stump.length);
const cy = Math.round(stump.reduce((s, p) => s + p[1], 0) / stump.length);
body.rows = body.rows.map((row, y) =>
  [...row]
    .map((letter, x) =>
      Math.abs(x - cx) <= 4 && Math.abs(y - cy) <= 5 && "lpdz".includes(letter) ? "a" : letter,
    )
    .join(""),
);
// 腕: 肩は上の端、手は肉球（橙）の真ん中
const paw = [];
arm.rows.forEach((row, y) => {
  if (y < 26) return;
  [...row].forEach((letter, x) => {
    if (letter === "b") paw.push([x, y]);
  });
});
const hx = Math.round(paw.reduce((s, p) => s + p[0], 0) / paw.length);
const hy = Math.round(paw.reduce((s, p) => s + p[1], 0) / paw.length);

// ── 白狐にする: 毛の色だけを変える（服はそのまま）。しっぽの先は赤 ──
// D = 毛の白、E = 毛の薄い影、F = 毛の濃い影
j.palette.D = "#ffffff";
j.palette.E = "#dde2f0";
j.palette.F = "#b4bbd6";
const FUR = { b: "D", h: "D", q: "D", C: "D", x: "D", u: "E", f: "E", n: "F", r: "F", z: "E" };
const PALE = { e: "D", d: "E", p: "E" };
const TIP = { e: "g", d: "i", p: "i", a: "j", c: "i" };
const TAIL_END = 36;
body.rows = body.rows.map((row) =>
  [...row]
    .map((letter, x) => {
      if (FUR[letter]) return FUR[letter];
      // しっぽの先（体より左にある、白っぽいところ）は赤。それ以外の白っぽい毛（口もと、足先）は白
      if (x < TAIL_END && TIP[letter]) return TIP[letter];
      if (PALE[letter]) return PALE[letter];
      return letter;
    })
    .join(""),
);
// 腕: 手（肉球のあるところ）だけを白くする。袖の赤いふちは、そのまま
arm.rows = arm.rows.map((row, y) =>
  [...row]
    .map((letter, x) => {
      if (y < 26 || x < 7) return letter;
      if (FUR[letter]) return FUR[letter];
      return letter === "i" ? "F" : letter;
    })
    .join(""),
);

const used = new Set([...body.rows, ...arm.rows, ...talisman.rows].join("").replaceAll(".", ""));
const palette = Object.fromEntries(Object.entries(j.palette).filter(([k]) => used.has(k)));
const rows = (part) => `[\n${part.rows.map((r) => `    "${r}",`).join("\n")}\n  ]`;
const text = `/**
 * 画像生成で作った、狐の部品（試し）。体（手前の腕なし）・手前の腕・御札。
 * 妖狐なので白狐: 生成した絵は橙の毛だったので、毛の色だけを白に置き換え、しっぽの先を赤にしてある。
 * 生成した絵を、1マス1色に整えたもの。手で書き換えない（作り直すときは、元の絵から変換し直す）。
 */

export const FOX_PALETTE: Readonly<Record<string, string>> = ${JSON.stringify(palette, null, 2)};

export const FOX_PARTS = {
  /** 体。肩の点は、腕を付ける位置 */
  body: ${rows(body)},
  shoulder: [${cx}, ${cy}],
  /** 手前の腕（下へたらした向き）。肩の点と、手の点 */
  arm: ${rows(arm)},
  armShoulder: [7, 3],
  armHand: [${hx}, ${hy}],
  /** 御札。握りの点 */
  talisman: ${rows(talisman)},
  talismanGrip: [5, 26],
} as const;
`;
fs.writeFileSync(output, text);
console.log("shoulder", cx, cy, "hand", hx, hy, "colors", Object.keys(palette).length);
