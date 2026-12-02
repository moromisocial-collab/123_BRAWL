import type { WeaponDef } from "@brawl/core";
import { skill } from "./skill.ts";

/**
 * 初期の武器4つ。数値はすべて仮（docs/06_open_questions.md に記録）。
 * 名前や説明の文言は i18n/ja.ts に置き、ここには持たない。
 *
 * 武器は、どのキャラとも組み合わせられる（ロビーで選ぶ）。
 * どの武器も次のものを持つ（docs/01_game_design.md「6. 中央の戦闘ルール」）。
 * - 構え: 防御（guard）か、溜める（charge）
 * - 通常攻撃: 毎サイクル使える。動いた相手にも当たりうるよう、数マスに当たる形
 * - 技1（武器の技）: 「溜めが要る技」（needsCharge）か「すぐ出せる技」（再使用待ちが付く）
 * 技2（ジョブの技）は、キャラ（characters.ts）が持つ。
 */

/** 大盾: 守って、相手を押しのける */
const shield: WeaponDef = {
  id: "shield",
  stance: "guard",
  skills: {
    normal: skill({
      id: "shield.normal",
      power: 3,
      minRange: 1,
      maxRange: 1,
      trajectory: "melee",
      area: "sweep",
    }),
    // 盾突進
    skill1: skill({
      id: "shield.skill1",
      power: 5,
      minRange: 1,
      maxRange: 3,
      trajectory: "straight",
      timing: "move",
      cooldown: 3,
      effects: [{ kind: "dash" }, { kind: "push", distance: 1 }],
    }),
  },
};

/** 大斧: 溜めて、近くに大きな一撃 */
const axe: WeaponDef = {
  id: "axe",
  stance: "charge",
  skills: {
    normal: skill({
      id: "axe.normal",
      power: 5,
      minRange: 1,
      maxRange: 1,
      trajectory: "melee",
      area: "sweep",
    }),
    // 大回転
    skill1: skill({
      id: "axe.skill1",
      power: 9,
      minRange: 1,
      maxRange: 1,
      trajectory: "melee",
      area: "around",
      needsCharge: true,
    }),
  },
};

/** 御札: 山なりの遠距離。溜めて大技 */
const talisman: WeaponDef = {
  id: "talisman",
  stance: "charge",
  skills: {
    normal: skill({
      id: "talisman.normal",
      power: 3,
      minRange: 2,
      maxRange: 4,
      trajectory: "arc",
      area: "blast",
    }),
    // 狐火
    skill1: skill({
      id: "talisman.skill1",
      power: 8,
      minRange: 2,
      maxRange: 6,
      trajectory: "arc",
      area: "square",
      needsCharge: true,
    }),
  },
};

/** 槍: まっすぐ貫く中距離 */
const spear: WeaponDef = {
  id: "spear",
  stance: "guard",
  skills: {
    normal: skill({
      id: "spear.normal",
      power: 4,
      minRange: 1,
      maxRange: 2,
      trajectory: "straight",
      area: "line",
    }),
    // 串刺し
    skill1: skill({
      id: "spear.skill1",
      power: 5,
      minRange: 1,
      maxRange: 4,
      trajectory: "straight",
      area: "line",
      cooldown: 3,
    }),
  },
};

export const weapons: Record<string, WeaponDef> = { shield, axe, talisman, spear };

/** 武器選択などで並べる順 */
export const weaponOrder: readonly string[] = ["shield", "axe", "talisman", "spear"];
