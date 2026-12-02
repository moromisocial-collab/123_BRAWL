import { characterOrder, starterWeapons } from "@brawl/content";
import { pieceEl } from "../art/piece.ts";
import { SEAT_COLORS } from "../game/game.ts";
import { ja } from "../i18n/ja.ts";
import { button, el } from "./dom.ts";

export interface TitleHandlers {
  onCreateLobby(): void;
  onBook(): void;
}

/** ロゴの積み木の色（1文字ずつ、順に使う） */
const BLOCK_COLORS = ["#e8483f", "#2f6fd0", "#f0a81c", "#3aa35a", "#f08a24", "#e07fb0"];

/** ロゴ: 本題を1文字ずつの積み木で見せる。その下に、副題の札 */
export function logoEl(): HTMLElement {
  const logo = el("div", "logo");
  const blocks = el("h1", "logo-blocks");
  blocks.setAttribute("aria-label", ja.title);
  let index = 0;
  for (const word of ja.title.split(" ")) {
    const group = el("span", "logo-word");
    for (const letter of word) {
      const block = el("span", "logo-block", letter);
      block.style.setProperty("--c", BLOCK_COLORS[index % BLOCK_COLORS.length] ?? "#e8483f");
      block.setAttribute("aria-hidden", "true");
      group.append(block);
      index++;
    }
    blocks.append(group);
  }
  logo.append(blocks, el("p", "logo-sub", ja.subtitle));
  return logo;
}

/** ぽっち付きのブロック（飾り）。studs = ぽっちの数 */
function brick(className: string, color: string, studs: number): HTMLElement {
  const node = el("span", `toy-brick ${className}`);
  node.style.setProperty("--c", color);
  node.style.setProperty("--studs", String(studs));
  return node;
}

/** 床に出ているおもちゃ（飾り）: ブロック、ボール、お片付け箱、駒 */
function toys(): HTMLElement {
  const layer = el("div", "top-toys");
  layer.setAttribute("aria-hidden", "true");
  layer.append(
    brick("t1", "#2f6fd0", 4),
    brick("t2", "#f0a81c", 2),
    brick("t3", "#e8483f", 3),
    brick("t4", "#3aa35a", 2),
    brick("t5", "#e07fb0", 2),
    brick("t6", "#f08a24", 4),
    el("span", "toy-ball b1"),
    el("span", "toy-ball b2"),
  );
  // お片付け箱（ダンボール）。中から、ブロックがのぞいている
  const box = el("span", "toy-box");
  box.append(
    brick("in1", "#e8483f", 2),
    brick("in2", "#2f6fd0", 3),
    el("span", "toy-box-back"),
    el("span", "toy-box-front"),
  );
  layer.append(box);
  characterOrder.forEach((id, index) => {
    const stand = el("span", `top-piece p${index + 1}`);
    stand.append(pieceEl(id, starterWeapons[id] ?? null, SEAT_COLORS[index] ?? ja.previewColor));
    layer.append(stand);
  });
  return layer;
}

/** トップ: 子ども部屋の床に、ロゴと2つのボタンだけ */
export function showTitle(root: HTMLElement, handlers: TitleHandlers, notice = ""): void {
  const screen = el("div", "top playroom");
  const main = el("div", "top-main");
  main.append(logoEl());
  if (notice) main.append(el("p", "notice", notice));
  const buttons = el("div", "top-buttons");
  buttons.append(
    button("brick-button red", ja.top.createLobby, () => handlers.onCreateLobby()),
    button("brick-button blue", ja.top.book, () => handlers.onBook()),
  );
  main.append(buttons);
  screen.append(toys(), main);
  root.replaceChildren(screen);
}

/** 部屋につないでいる間の画面 */
export function showConnecting(root: HTMLElement): void {
  const screen = el("div", "top playroom");
  const main = el("div", "top-main");
  main.append(logoEl(), el("p", "top-wait", ja.connecting));
  screen.append(main);
  root.replaceChildren(screen);
}
