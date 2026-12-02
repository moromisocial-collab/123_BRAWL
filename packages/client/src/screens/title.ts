import {
  characterOrder,
  charactersJa,
  content,
  stancesJa,
  starterWeapons,
  weaponOrder,
  weaponsJa,
} from "@brawl/content";
import { chip, pieceEl } from "../art/piece.ts";
import { spriteImage, weaponSprite } from "../art/sprites.ts";
import { ja } from "../i18n/ja.ts";
import { button, el } from "./dom.ts";

/** 動物と武器の組み合わせ */
export interface Loadout {
  characterId: string;
  weaponId: string;
}

export interface TitleHandlers {
  onSolo(loadout: Loadout): void;
  onCreateRoom(): void;
  /** 形の合わないコードなら false を返す */
  onJoinRoom(code: string): boolean;
}

/** キャラの紹介カード: 絵、名前、ひとこと、基礎ステータス、パッシブ、技2（ジョブの技）。ロビーでも使う */
export function animalCard(id: string, onClick: () => void): HTMLButtonElement {
  const text = charactersJa[id];
  const def = content.characters[id];
  const card = button("card", "", onClick);
  if (!text || !def) return card;
  const art = el("div", "card-art");
  art.append(spriteImage(id));
  const stats = el("div", "card-stats");
  stats.append(
    chip("icon.hp", String(def.hp)),
    chip(null, `${ja.stat.weight} ${def.weight}`),
    chip(null, `${ja.stat.move} ${def.move}`),
    chip(null, `${ja.stat.climb} ${def.climb}`),
  );
  card.append(art, el("div", "card-name", text.name), el("div", "card-role", text.role), stats);
  if (text.passive) card.append(el("div", "card-passive", `${ja.stat.passive}: ${text.passive}`));
  const list = el("ul", "card-skills");
  list.append(el("li", "", `${ja.keys.skill2}  ${text.skill2.name}: ${text.skill2.summary}`));
  card.append(list);
  return card;
}

/** 武器の紹介カード: 絵、名前、構え、通常攻撃と技1（武器の技）。ロビーでも使う */
export function weaponCard(id: string, onClick: () => void): HTMLButtonElement {
  const text = weaponsJa[id];
  const def = content.weapons[id];
  const card = button("card weapon-card", "", onClick);
  if (!text || !def) return card;
  const art = el("div", "card-art");
  art.append(spriteImage(weaponSprite(id)));
  card.append(art, el("div", "card-name", text.name), el("div", "card-role", text.role));
  const list = el("ul", "card-skills");
  list.append(el("li", "", `${ja.keys.stance}  ${stancesJa[def.stance].name}`));
  for (const slot of ["normal", "skill1"] as const) {
    const skill = text.skills[slot];
    list.append(el("li", "", `${ja.keys[slot]}  ${skill.name}: ${skill.summary}`));
  }
  card.append(list);
  return card;
}

/** 動物を変えたときに持たせる武器 */
export function starterWeaponOf(characterId: string): string {
  return starterWeapons[characterId] ?? weaponOrder[0] ?? "";
}

export function showTitle(root: HTMLElement, handlers: TitleHandlers, notice = ""): void {
  const screen = el("div", "start");
  screen.append(
    el("h1", "", ja.title),
    el("p", "title-sub", ja.subtitle),
    el("p", "subtitle", ja.intro),
  );
  if (notice) screen.append(el("p", "notice", notice));

  // みんなで遊ぶ
  const online = el("section", "panel");
  online.append(el("h2", "", ja.online.title), el("p", "panel-note", ja.online.note));
  const row = el("div", "join-row");
  const code = el("input", "code-input");
  code.type = "text";
  code.maxLength = 8;
  code.placeholder = ja.online.codePlaceholder;
  code.setAttribute("aria-label", ja.online.codePlaceholder);
  const warn = el("span", "join-warn");
  const join = () => {
    warn.textContent = handlers.onJoinRoom(code.value) ? "" : ja.online.badCode;
  };
  code.addEventListener("keydown", (event) => {
    if (event.key === "Enter") join();
  });
  row.append(
    button("primary", ja.online.create, () => handlers.onCreateRoom()),
    el("span", "join-or", ja.online.or),
    code,
    button("secondary", ja.online.join, join),
    warn,
  );
  online.append(row);

  // ひとりで遊ぶ: 動物と武器を選んで始める
  const solo = el("section", "panel");
  const first = characterOrder[0] ?? "";
  const pick: Loadout = { characterId: first, weaponId: starterWeaponOf(first) };
  // 武器を自分で選ぶまでは、動物を変えるたびに、その動物の最初の武器に合わせる
  let weaponChosen = false;
  const animals = el("div", "cards");
  const weapons = el("div", "cards");
  const go = el("div", "solo-go");
  const draw = () => {
    animals.replaceChildren(
      ...characterOrder.map((id) => {
        const card = animalCard(id, () => {
          pick.characterId = id;
          if (!weaponChosen) pick.weaponId = starterWeaponOf(id);
          draw();
        });
        card.classList.toggle("picked", pick.characterId === id);
        return card;
      }),
    );
    weapons.replaceChildren(
      ...weaponOrder.map((id) => {
        const card = weaponCard(id, () => {
          pick.weaponId = id;
          weaponChosen = true;
          draw();
        });
        card.classList.toggle("picked", pick.weaponId === id);
        return card;
      }),
    );
    const preview = el("span", "preview-piece");
    preview.append(pieceEl(pick.characterId, pick.weaponId, ja.previewColor));
    go.replaceChildren(
      preview,
      button("primary big", ja.solo.start, () => handlers.onSolo({ ...pick })),
    );
  };
  draw();
  solo.append(
    el("h2", "", ja.solo.title),
    el("p", "panel-note", ja.solo.note),
    el("h3", "pick-title", ja.pick.animal),
    animals,
    el("h3", "pick-title", ja.pick.weapon),
    weapons,
    go,
  );

  const howTo = el("section", "panel howto");
  howTo.append(el("h2", "", ja.howToTitle));
  const steps = el("ul");
  for (const line of ja.howTo) steps.append(el("li", "", line));
  howTo.append(steps);

  screen.append(online, solo, howTo);
  root.replaceChildren(screen);
}
