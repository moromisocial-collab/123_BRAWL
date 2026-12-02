import { artEl } from "../art/piece.ts";
import { type HeldDef, type HoldDef, heldFor, RIGS } from "../art/rig.ts";
import { gaugeFor, LOADOUT_SHEET, SIZE_SHEET } from "../art/sizes.ts";
import { drawWith } from "../art/sprites.ts";
import { ja } from "../i18n/ja.ts";
import { el } from "./dom.ts";

/** 見本を描く細かさ（1マスあたりのピクセル数） */
const SCALE = 4;

/**
 * 武器の大きさの見本（開発用。URL に ?sheet=weapons を付けると出る）。
 * 絵を作る前に、長さと持ち方の全体像を見比べる。棒は絵ではなく、長さだけを表す。
 *
 * 上の段: 決まった8つの武器の、持っている姿と振った姿。
 * 下の段: 長さと持ち方を見比べるための候補。
 */
export function showSizeSheet(root: HTMLElement): void {
  const screen = el("div", "start size-sheet");
  screen.append(el("h1", "", ja.sheet.title), el("p", "subtitle", ja.sheet.note));

  const rig = RIGS.fox;
  /** 1体ぶんの見本 */
  const item = (name: string, detail: string, held: HeldDef | null, hold?: HoldDef) => {
    const art = drawWith("fox", held, SCALE, hold);
    if (!art) return null;
    const node = el("div", "size-item");
    const stand = el("div", "size-stand");
    stand.append(artEl(art, ja.previewColor));
    node.append(stand, el("div", "size-name", name), el("div", "size-detail", detail));
    return node;
  };

  // 決まった8つの武器: 左が持っている姿、右が振った姿
  if (rig) {
    screen.append(el("h2", "size-heading", ja.sheet.loadout.title));
    const pairs = el("div", "size-row size-pairs");
    for (const entry of LOADOUT_SHEET) {
      const text = ja.sheet.loadout.weapons[entry.id as keyof typeof ja.sheet.loadout.weapons];
      if (!text) continue;
      for (const side of ["holding", "swung"] as const) {
        const pose = entry[side];
        const node = item(
          `${text.name}（${ja.sheet.loadout.sides[side]}）`,
          `${ja.sheet.length(pose.length)} / ${text[side]}`,
          pose.gauge(rig),
          pose.hold,
        );
        if (node) pairs.append(node);
      }
    }
    screen.append(pairs);
  }

  screen.append(el("h2", "size-heading", ja.sheet.candidates));
  const row = el("div", "size-row");
  const add = (name: string, detail: string, held: HeldDef | null) => {
    const node = item(name, detail, held);
    if (node) row.append(node);
  };
  add(ja.sheet.bare, ja.sheet.body, null);
  if (rig) {
    for (const entry of SIZE_SHEET) {
      const hold = entry.dual ? ja.sheet.holds.dual : ja.sheet.holds[entry.hold];
      add(
        ja.sheet.names[entry.id as keyof typeof ja.sheet.names] ?? entry.id,
        `${ja.sheet.length(entry.length)} / ${hold}`,
        gaugeFor(entry, rig),
      );
    }
  }
  // 御札は、いまある絵をそのまま持たせる
  add(ja.sheet.names.talisman, ja.sheet.holds.farRaise, heldFor("weapon.talisman"));
  screen.append(row);
  root.replaceChildren(screen);
}
