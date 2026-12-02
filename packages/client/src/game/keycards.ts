import {
  type CastContext,
  type CenterMapDef,
  computeCells,
  type Rules,
  type SkillDef,
  type Stance,
  targetsFrom,
  type Vec,
} from "@brawl/core";
import { chip } from "../art/piece.ts";
import { el } from "../screens/dom.ts";

/**
 * 中央の画面の四隅に置く、行動の札。
 * 画面の位置が、キーボードの並びと同じ（左上 = Q、右上 = E、左下 = Z、右下 = C）。
 * 札には、キー・名前・当たる形の図・威力などの印だけを出す。説明文は、TAB を押している間だけ見せる。
 */

/** 札の置き場所（画面の四隅） */
export type Corner = "tl" | "tr" | "bl" | "br";

/** 札に出す中身 */
export interface KeyCardFace {
  /** キーの印（例: Q） */
  key: string;
  name: string;
  /** TAB を押している間だけ出す説明文 */
  summary: string;
  /** 当たる形の図 */
  pattern: Pattern;
  /** 威力（0 なら出さない） */
  power: number;
  /** 小さな札（先制、溜めが要る、など） */
  tags: readonly string[];
}

/** 札の、いまの状態 */
export interface KeyCardState {
  /** いま選べる時間か */
  active: boolean;
  /** 狙いを付けている最中 */
  armed: boolean;
  /** このサイクルに選んでいる */
  chosen: boolean;
  /** 使えない理由を、短い印で出す（例: Lv 2、2、溜）。使えるなら null */
  blocked: { kind: "locked" | "waiting" | "uncharged"; text: string } | null;
}

/** 当たる形の図。自分を真ん中に置いた、size × size の升目 */
export interface Pattern {
  size: number;
  /** 行優先。me = 自分 / hit = 当たるマスの例 / aim = 狙えるマス / none = 何もない */
  cells: readonly ("me" | "hit" | "aim" | "none")[];
  /** 自分のマスの見せ方（構えの札で、防御か溜めるかを色で見せる） */
  self: Stance | null;
}

/** 図を作るときに使う、平らな盤の半径（自分から、何マス先まで描くか） */
const REACH = 4;

/** 平らな盤（高低差も、乗れないマスもない）。図を作るためだけに使う */
function flatMap(): CenterMapDef {
  const width = REACH * 2 + 1;
  return {
    id: "pattern",
    width,
    depth: width,
    cells: Array.from({ length: width * width }, () => ({ height: 0, obstacle: false })),
    startSpots: [],
  };
}

const keyOf = (cell: Vec): string => `${cell.x},${cell.y}`;

/**
 * 技の当たる形を、平らな盤の上で求める（ルールの計算は core のものを、そのまま使う）。
 * 狙うマスが要る技は、「奥（画面の上）へ向けて出したとき」を例として濃く見せる。
 */
export function skillPattern(skill: SkillDef, rules: Rules, climb: number): Pattern {
  const from = { x: REACH, y: REACH };
  const ctx: CastContext = { map: flatMap(), from, climb, rules };
  const targets = targetsFrom(skill, ctx);
  // 例にする狙い: 真上の列から選ぶ。まっすぐ飛ぶ技は、いちばん遠く（届く長さが分かるように）
  const above = targets.filter((t) => t.x === from.x && t.y < from.y).sort((a, b) => b.y - a.y);
  const sample = skill.trajectory === "straight" ? above[above.length - 1] : above[0];
  const hits = computeCells(skill, ctx, sample ?? null) ?? [];

  const aim = new Set(targets.map(keyOf));
  const hit = new Set(hits.map(keyOf));
  hit.delete(keyOf(from));
  let radius = 1;
  for (const cell of [...targets, ...hits]) {
    radius = Math.max(radius, Math.abs(cell.x - from.x), Math.abs(cell.y - from.y));
  }
  const size = radius * 2 + 1;
  const cells: Pattern["cells"][number][] = [];
  for (let y = from.y - radius; y <= from.y + radius; y++) {
    for (let x = from.x - radius; x <= from.x + radius; x++) {
      const key = `${x},${y}`;
      if (x === from.x && y === from.y) cells.push("me");
      else if (hit.has(key)) cells.push("hit");
      else if (aim.has(key)) cells.push("aim");
      else cells.push("none");
    }
  }
  return { size, cells, self: null };
}

/** 構えの図: 自分のマスだけ。防御か溜めるかは、色で見せる */
export function stancePattern(stance: Stance): Pattern {
  const cells: Pattern["cells"][number][] = Array<"none">(9).fill("none");
  cells[4] = "me";
  return { size: 3, cells, self: stance };
}

/** 当たる形の図を、升目の要素にする（中央の札と、ロビー・図鑑のステータスで使う） */
export function patternEl(pattern: Pattern): HTMLElement {
  const grid = el("span", "kc-grid");
  grid.style.setProperty("--n", String(pattern.size));
  if (pattern.self) grid.dataset.self = pattern.self;
  for (const kind of pattern.cells) grid.append(el("i", kind === "none" ? "" : kind));
  return grid;
}

export interface KeyCard {
  root: HTMLButtonElement;
  update(state: KeyCardState): void;
}

/** 札を1枚作る。中身は変わらないので、最初に1回だけ組む */
export function createKeyCard(corner: Corner, face: KeyCardFace, onPress: () => void): KeyCard {
  const root = el("button", `keycard kc-${corner}`);
  root.type = "button";
  // TAB は全員の詳細に使う。札にフォーカスを移さない（スペースが、札のクリックにならないように）
  root.tabIndex = -1;
  root.addEventListener("mousedown", (event) => event.preventDefault());
  root.addEventListener("click", onPress);

  const head = el("span", "kc-head");
  head.append(el("span", "keycap", face.key), el("span", "kc-name", face.name));

  const grid = patternEl(face.pattern);

  const chips = el("span", "kc-chips");
  if (face.power > 0) chips.append(chip("icon.hp", `-${face.power}`));
  for (const tag of face.tags) chips.append(el("span", "kc-tag", tag));

  const state = el("span", "kc-state");
  root.append(head, grid, chips, el("span", "kc-summary", face.summary), state);

  let shown = "";
  return {
    root,
    update(next: KeyCardState): void {
      const key = JSON.stringify(next);
      if (key === shown) return;
      shown = key;
      const usable = next.blocked === null;
      root.disabled = !next.active || !usable;
      root.classList.toggle("idle", !next.active);
      root.classList.toggle("armed", next.active && next.armed);
      root.classList.toggle("chosen", next.chosen);
      root.classList.toggle("blocked", !usable);
      root.dataset.blocked = next.blocked?.kind ?? "";
      state.textContent = next.blocked?.text ?? "";
    },
  };
}
