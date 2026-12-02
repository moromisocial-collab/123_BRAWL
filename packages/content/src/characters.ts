import type { AnimalDef } from "@brawl/core";
import { skill } from "./skill.ts";

/**
 * 初期のキャラ4体（動物×ジョブ）。数値はすべて仮（docs/06_open_questions.md に記録）。
 * 名前や説明の文言は i18n/ja.ts に置き、ここには持たない。
 *
 * キャラが持つのは、基礎ステータスと、パッシブと、技2（ジョブの技）。
 * 構え・通常攻撃・技1は武器（weapons.ts）が持ち、ロビーで自由に組み合わせる。
 * ジョブの技は、どの武器を持っても出せるよう、溜めが要らない技にする。
 */

/** カメ×仙人: 体力と重さ。構えると回復する。「喝」で周囲を押しのける */
const turtle: AnimalDef = {
  id: "turtle",
  hp: 26,
  weight: 5,
  move: 2,
  moveShape: "orthogonal",
  climb: 1,
  vision: 1,
  hpPerLevel: 2,
  passive: { kind: "stanceHeal", amount: 1 },
  skill2: skill({
    id: "turtle.skill2",
    power: 2,
    minRange: 1,
    maxRange: 1,
    trajectory: "melee",
    area: "around",
    cooldown: 3,
    effects: [{ kind: "push", distance: 2 }],
  }),
};

/** ミノタウロス×狂戦士: 体力が減ると強くなる。体力を払う「捨て身の突進」 */
const minotaur: AnimalDef = {
  id: "minotaur",
  hp: 22,
  weight: 4,
  move: 3,
  moveShape: "orthogonal",
  climb: 1,
  vision: 1,
  hpPerLevel: 2,
  passive: { kind: "rage", hpPercent: 50, bonus: 2 },
  skill2: skill({
    id: "minotaur.skill2",
    power: 7,
    minRange: 1,
    maxRange: 3,
    trajectory: "straight",
    timing: "move",
    cooldown: 3,
    effects: [{ kind: "dash" }, { kind: "selfCost", amount: 2 }],
  }),
};

/** 妖狐×陰陽師: 軽くて打たれ弱い。カードの選択肢が多い。「金縛り」で足を止める */
const fox: AnimalDef = {
  id: "fox",
  hp: 16,
  weight: 2,
  move: 3,
  moveShape: "orthogonal",
  climb: 1,
  vision: 1,
  hpPerLevel: 1,
  passive: { kind: "extraOffer", extra: 1 },
  skill2: skill({
    id: "fox.skill2",
    power: 1,
    minRange: 2,
    maxRange: 4,
    trajectory: "arc",
    area: "blast",
    timing: "first",
    cooldown: 3,
    effects: [{ kind: "root" }],
  }),
};

/** カラス×ペスト医師: 足が速く、段差に強い。隣の相手の体力を削る。「怪しい薬」で回復する */
const crow: AnimalDef = {
  id: "crow",
  hp: 18,
  weight: 2,
  move: 4,
  moveShape: "orthogonal",
  climb: 2,
  vision: 1,
  hpPerLevel: 1,
  passive: { kind: "aura", range: 1, amount: 1 },
  skill2: skill({
    id: "crow.skill2",
    power: 0,
    minRange: 1,
    maxRange: 1,
    trajectory: "melee",
    area: "self",
    cooldown: 4,
    effects: [{ kind: "heal", amount: 5 }],
  }),
};

export const characters: Record<string, AnimalDef> = { turtle, minotaur, fox, crow };

/** キャラ選択などで並べる順 */
export const characterOrder: readonly string[] = ["turtle", "minotaur", "fox", "crow"];

/** キャラごとの、最初に持たせる武器（参加したときと、ボットに使う。ロビーで変えられる） */
export const starterWeapons: Readonly<Record<string, string>> = {
  turtle: "shield",
  minotaur: "axe",
  fox: "talisman",
  crow: "spear",
};
