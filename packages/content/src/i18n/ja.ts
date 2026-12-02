/** キャラ・武器・技の文言（日本語）。データ側は id だけを持ち、文言はここに置く */

export interface SkillText {
  name: string;
  summary: string;
}

export interface CharacterText {
  name: string;
  /** 見た目（衣装）と、伸びるステータス */
  role: string;
  /** パッシブ。なければ空 */
  passive: string;
  /** 技2（ジョブの技） */
  skill2: SkillText;
}

export interface WeaponText {
  name: string;
  role: string;
  /** 通常攻撃と、技1（武器の技） */
  skills: Record<"normal" | "skill1", SkillText>;
}

export const charactersJa: Record<string, CharacterText> = {
  turtle: {
    name: "仙人のカメ",
    role: "重くて硬い。足は遅い",
    passive: "構えたサイクルに、体力が1回復する",
    skill2: { name: "喝", summary: "隣のマスの相手を、外へ2マス押しのける" },
  },
  minotaur: {
    name: "狂戦士のミノタウロス",
    role: "体力と足のつりあいが良い",
    passive: "体力が半分以下のとき、与えるダメージが増える",
    skill2: {
      name: "捨て身の突進",
      summary: "体力を2払って直進し、ぶつかった相手に大きなダメージ",
    },
  },
  fox: {
    name: "陰陽師の妖狐",
    role: "軽くて打たれ弱い",
    passive: "カードを選ぶとき、選べるものが1つ多い",
    skill2: {
      name: "金縛り",
      summary: "相手が動く前に足を止める。当たった相手はそのサイクル、動けない",
    },
  },
  crow: {
    name: "ペスト医師のカラス",
    role: "足が速く、段差に強い",
    passive: "隣のマスにいる相手は、サイクルの終わりに体力を1失う",
    skill2: { name: "怪しい薬", summary: "自分の体力を5回復する" },
  },
};

export const weaponsJa: Record<string, WeaponText> = {
  shield: {
    name: "大盾",
    role: "防御の構え。相手を押しのける",
    skills: {
      normal: { name: "盾で殴る", summary: "隣のマスとその左右を薙ぎ払う" },
      skill1: { name: "盾突進", summary: "直進し、ぶつかった相手を1マス押す" },
    },
  },
  axe: {
    name: "大斧",
    role: "溜める構え。近くに大きな一撃",
    skills: {
      normal: { name: "斧", summary: "隣のマスとその左右を薙ぎ払う" },
      skill1: { name: "大回転", summary: "周囲4マスに特大の一撃" },
    },
  },
  talisman: {
    name: "御札",
    role: "溜める構え。山なりの遠距離。隣のマスは撃てない",
    skills: {
      normal: { name: "御札", summary: "離れたマスとその上下左右を攻撃" },
      skill1: { name: "狐火", summary: "遠くの3×3に大きな一撃" },
    },
  },
  spear: {
    name: "槍",
    role: "防御の構え。まっすぐ貫く中距離",
    skills: {
      normal: { name: "槍", summary: "まっすぐ2マスを貫く" },
      skill1: { name: "串刺し", summary: "まっすぐ4マスを貫く" },
    },
  },
};

/** その人（キャラと武器の組み合わせ）の、技の文言。通常攻撃と技1は武器、技2はキャラのもの */
export function skillJa(
  characterId: string,
  weaponId: string,
  slot: "normal" | "skill1" | "skill2",
): SkillText | undefined {
  return slot === "skill2" ? charactersJa[characterId]?.skill2 : weaponsJa[weaponId]?.skills[slot];
}

/** 構えの呼び名 */
export const stancesJa = {
  guard: { name: "防御", summary: "このサイクルに受けるダメージを半分にする" },
  charge: { name: "溜める", summary: "溜め状態になる。攻撃を受けると解ける" },
};

/** 雑魚の呼び名（仮。祭りの張り子とおばけ） */
export const mobsJa = {
  weak: { name: "だるま", note: "弱い雑魚" },
  mid: { name: "ちょうちんおばけ", note: "ふつうの雑魚" },
  strong: { name: "青鬼", note: "強い雑魚" },
};

/** フロアの種類の呼び名 */
export const floorsJa = {
  start: { name: "何もない", note: "" },
  mob: { name: "雑魚", note: "体力を失い、経験値を得る" },
  card: { name: "カード", note: "3つから1つ選ぶ（次のサイクルは動けない）" },
  box: { name: "箱", note: "何かが1つ出る" },
  heal: { name: "回復の泉", note: "体力を回復する" },
  rare: { name: "レアドロップ", note: "大きな報酬が出る" },
};

/** 仮の報酬の文面（カードが入るまでの代わり） */
export function rewardJa(reward: { kind: "xp" | "heal" | "maxHp"; amount: number }): string {
  switch (reward.kind) {
    case "xp":
      return `経験値 +${reward.amount}`;
    case "heal":
      return `体力を${reward.amount}回復`;
    case "maxHp":
      return `最大体力 +${reward.amount}`;
  }
}

/** 名前を決めていない人とボットの呼び名。サーバーと画面の両方で使う */
export const namesJa = {
  player: (n: number) => `プレイヤー${n}`,
  bot: (n: number) => `ボット${n}`,
};
