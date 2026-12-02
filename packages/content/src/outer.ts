import type { MobDef, MobTier, RewardDef } from "@brawl/core";

/**
 * 外周のデータ。数値はすべて仮（docs/06_open_questions.md に記録）。
 * 名前の文言は i18n/ja.ts に置き、ここには持たない。
 */

/**
 * 雑魚。外周では、戦うと必ず勝つ。強いほど体力を多く失い（damage）、経験値を多く得る。
 * 箱の中に降ってきた雑魚は、体力（hp）を持つ。攻撃して倒すと、同じ量の経験値を得る
 */
export const mobs: Record<MobTier, MobDef> = {
  weak: { damage: 1, xp: 2, hp: 4 },
  mid: { damage: 3, xp: 4, hp: 8 },
  strong: { damage: 5, xp: 7, hp: 12 },
};

/**
 * 仮の報酬。カードの仕組み（段階3b）が入るまでの代わり。
 * common は箱（外周では3つから1つ。箱の中で拾うと、1つがランダム）、rare は豪華な箱。
 */
export const rewards: { common: RewardDef[]; rare: RewardDef[] } = {
  common: [
    { kind: "xp", amount: 3 },
    { kind: "xp", amount: 5 },
    { kind: "heal", amount: 8 },
    { kind: "maxHp", amount: 2 },
    { kind: "maxHp", amount: 4 },
  ],
  rare: [
    { kind: "xp", amount: 8 },
    { kind: "maxHp", amount: 6 },
  ],
};
