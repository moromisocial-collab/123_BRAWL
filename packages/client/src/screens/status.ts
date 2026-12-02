import { charactersJa, content, type SkillText, stancesJa, weaponsJa } from "@brawl/content";
import type { MatchConfig, SkillDef } from "@brawl/core";
import { chip } from "../art/piece.ts";
import { type Pattern, patternEl, skillPattern, stancePattern } from "../game/keycards.ts";
import { ja } from "../i18n/ja.ts";
import { el } from "./dom.ts";

/**
 * キャラと武器のステータスの札。ロビーの左右と、図鑑で使う。
 * 中身は、名前・数字の印・技（キーの印、当たる形の図、説明）。
 */

/** 技1行ぶん: キーの印、当たる形の図、名前と印、説明 */
function skillRow(options: {
  key: string;
  text: SkillText;
  pattern: Pattern;
  power: number;
  tags: readonly string[];
}): HTMLElement {
  const row = el("div", "st-skill");
  const body = el("div", "st-skill-body");
  const head = el("div", "st-skill-head");
  head.append(el("span", "st-skill-name", options.text.name));
  if (options.power > 0) head.append(chip("icon.hp", `-${options.power}`));
  for (const tag of options.tags) head.append(el("span", "kc-tag", tag));
  body.append(head, el("div", "st-skill-summary", options.text.summary));
  const grid = patternEl(options.pattern);
  grid.classList.add("st-grid");
  row.append(el("span", "keycap st-key", options.key), grid, body);
  return row;
}

function skillTags(skill: SkillDef, unlockLevel: number): string[] {
  return [
    ...(unlockLevel > 1 ? [ja.status.unlock(unlockLevel)] : []),
    ...(skill.timing === "first" ? [ja.tag.first] : []),
    ...(skill.needsCharge ? [ja.tag.needsCharge] : []),
    ...(skill.cooldown > 0 ? [ja.status.cooldown(skill.cooldown)] : []),
  ];
}

/** 数字1つぶん（体力は印、ほかは短い名前） */
function stat(label: string | null, value: number): HTMLElement {
  const node = el("span", "st-stat");
  if (label) node.append(el("span", "st-stat-label", label));
  else node.append(chip("icon.hp", ""));
  node.append(el("strong", "", String(value)));
  return node;
}

/** キャラのステータス: 名前とジョブ、体力・重さ・足・段差、パッシブ、技2 */
export function characterStatus(characterId: string, config: MatchConfig): HTMLElement {
  const card = el("section", "status st-character");
  const text = charactersJa[characterId];
  const def = content.characters[characterId];
  if (!text || !def) return card;
  const head = el("header", "st-head");
  head.append(
    el("span", "st-kind", ja.pick.animal),
    el("strong", "st-name", text.name),
    el("span", "st-role", text.role),
  );
  const stats = el("div", "st-stats");
  stats.append(
    stat(null, def.hp),
    stat(ja.stat.weight, def.weight),
    stat(ja.stat.move, def.move),
    stat(ja.stat.climb, def.climb),
  );
  card.append(head, stats);
  if (text.passive) {
    const passive = el("div", "st-passive");
    passive.append(el("span", "kc-tag", ja.stat.passive), el("span", "", text.passive));
    card.append(passive);
  }
  card.append(
    skillRow({
      key: ja.keys.skill2,
      text: text.skill2,
      pattern: skillPattern(def.skill2, { config, content }, def.climb),
      power: def.skill2.power,
      tags: skillTags(def.skill2, config.battle.skillUnlockLevels.skill2),
    }),
  );
  return card;
}

/** 武器のステータス: 名前と役割、構え、通常攻撃、技1 */
export function weaponStatus(weaponId: string, config: MatchConfig, climb: number): HTMLElement {
  const card = el("section", "status st-weapon");
  const text = weaponsJa[weaponId];
  const def = content.weapons[weaponId];
  if (!text || !def) return card;
  const head = el("header", "st-head");
  head.append(
    el("span", "st-kind", ja.pick.weapon),
    el("strong", "st-name", text.name),
    el("span", "st-role", text.role),
  );
  const rules = { config, content };
  card.append(
    head,
    skillRow({
      key: ja.keys.normal,
      text: text.skills.normal,
      pattern: skillPattern(def.skills.normal, rules, climb),
      power: def.skills.normal.power,
      tags: skillTags(def.skills.normal, 1),
    }),
    skillRow({
      key: ja.keys.skill1,
      text: text.skills.skill1,
      pattern: skillPattern(def.skills.skill1, rules, climb),
      power: def.skills.skill1.power,
      tags: skillTags(def.skills.skill1, config.battle.skillUnlockLevels.skill1),
    }),
    skillRow({
      key: ja.keys.stance,
      text: stancesJa[def.stance],
      pattern: stancePattern(def.stance),
      power: 0,
      tags: [],
    }),
  );
  return card;
}
