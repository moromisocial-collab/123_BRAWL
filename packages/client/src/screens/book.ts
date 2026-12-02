import { characterOrder, content, standardConfig, weaponOrder } from "@brawl/content";
import { pieceEl } from "../art/piece.ts";
import { spriteImage, weaponSprite } from "../art/sprites.ts";
import { SEAT_COLORS } from "../game/game.ts";
import { ja } from "../i18n/ja.ts";
import { button, el } from "./dom.ts";
import { characterStatus, weaponStatus } from "./status.ts";

/**
 * 図鑑。いまゲームにある物を読む画面（キャラ・武器・遊び方）。
 * ロビーの左右に出すステータスと、同じ札を並べる。
 */

type Tab = keyof typeof ja.book.tabs;
const TABS: readonly Tab[] = ["characters", "weapons", "howTo"];

function characters(): HTMLElement[] {
  return characterOrder.map((id, index) => {
    const entry = el("article", "book-entry");
    const art = el("div", "book-art");
    art.append(pieceEl(id, null, SEAT_COLORS[index % SEAT_COLORS.length] ?? ja.previewColor));
    entry.append(art, characterStatus(id, standardConfig));
    return entry;
  });
}

function weapons(): HTMLElement[] {
  // 図は平らな盤で描くので、段差は図に影響しない。先頭のキャラの値を使う
  const climb = content.characters[characterOrder[0] ?? ""]?.climb ?? 0;
  return weaponOrder.map((id) => {
    const entry = el("article", "book-entry");
    const art = el("div", "book-art weapon");
    art.append(spriteImage(weaponSprite(id)));
    entry.append(art, weaponStatus(id, standardConfig, climb));
    return entry;
  });
}

function howTo(): HTMLElement[] {
  const sheet = el("article", "book-sheet");
  const steps = el("ul");
  for (const line of ja.howTo) steps.append(el("li", "", line));
  sheet.append(steps);
  return [sheet];
}

export function showBook(root: HTMLElement, onBack: () => void): void {
  const screen = el("div", "book playroom");
  const body = el("div", "book-body");
  const tabs = el("nav", "book-tabs");
  const show = (tab: Tab): void => {
    for (const node of tabs.children) node.classList.toggle("on", node.id === `book-${tab}`);
    body.dataset.tab = tab;
    body.replaceChildren(
      ...(tab === "characters" ? characters() : tab === "weapons" ? weapons() : howTo()),
    );
    body.scrollTop = 0;
  };
  for (const tab of TABS) {
    const node = button("book-tab", ja.book.tabs[tab], () => show(tab));
    node.id = `book-${tab}`;
    tabs.append(node);
  }
  const top = el("header", "book-top");
  top.append(
    button("lb-button", ja.book.back, onBack),
    el("h1", "book-title", ja.book.title),
    tabs,
  );
  screen.append(top, body);
  root.replaceChildren(screen);
  show("characters");
}
