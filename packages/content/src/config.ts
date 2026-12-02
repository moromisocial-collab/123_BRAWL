import type { MatchConfig } from "@brawl/core";

/** 標準の設定。いま使う項目だけを持つ（項目は段階ごとに増やす） */
export const standardConfig: MatchConfig = {
  // 8拍子。選ぶ小節（考える4 + 数える3 + ドン1）と、動く小節（動く4 + 見る4）の2小節で1サイクル。
  // 1拍0.5秒はテンポ120
  clock: {
    beatMs: 500,
    thinkBeats: 4,
    countBeats: 3,
    lockBeats: 1,
    actionBeats: 4,
    watchBeats: 4,
    graceMs: 120,
  },
  battle: {
    // レベル1は通常攻撃と構えだけ。外周の雑魚で経験値を貯めて、技を解放する
    startLevel: 1,
    skillUnlockLevels: { skill1: 2, skill2: 3 },
    guardDamagePercent: 50,
    highGroundRangeBonus: 1,
    forcedMoveMaxClimb: 1,
    // 外周が15サイクルで片付く。そこから18サイクル、箱の中にブロックが降り続けて、打ち切る
    maxCycles: 33,
  },
  // 外周（散らかったおもちゃの場）は横15×縦9。真ん中の3×3がお片付け箱で、床は126枚。
  // 床はランダムに片付けられていき、15サイクル目の終わりには全員が箱の中にいる
  outer: {
    width: 15,
    depth: 9,
    boxWidth: 3,
    boxDepth: 3,
    // 床の種類は4つ: モンスター・箱・回復（この比で割り振る）と、豪華な箱（数で決める）
    floorWeights: { mob: 45, box: 40, heal: 15 },
    jackpots: 4,
    mobWeights: {
      near: { weak: 6, mid: 3, strong: 1 },
      far: { weak: 1, mid: 3, strong: 6 },
    },
    clashDamage: 3,
    healAmount: 6,
    offerCount: 3,
    // 予告は最初2枚で、1サイクルごとに1枚ずつ増える
    tidy: { first: 2, growth: 1, lastCycle: 15 },
    // 箱の隣からは0。そこから2マス遠ざかるごとに1（いちばん遠い所で4）
    throwIn: { freeSteps: 1, stepsPerDamage: 2 },
  },
  // 箱の中。片付けられた床のブロックと中身が降ってきて、高低差になる（3段まで。その上に落ちると、乗れないマス）。
  // ブロックが当たったときに失う体力は、いつも同じ（防御でも減らない）
  center: {
    maxHeight: 3,
    blockDamage: 2,
    jackpots: 0,
    // 全員が箱の中に入った後、左・右・奥の3辺から1段ずつ埋まっていく。内側が 5×5 より小さくなる所までは進まない
    // （15×15 なら、3サイクルごとに横2・奥行き1ずつ減って、15サイクルで 5×10）
    fill: { minWidth: 5, minDepth: 5 },
  },
  // レベル2まで4、そこから2ずつ増える（レベル3までの合計10）。最大レベルは10
  level: {
    xpToNext: [4, 6, 8, 10, 12, 14, 16, 18, 20],
  },
  lobby: {
    maxPlayers: 8,
    allowDuplicateCharacters: false,
    botFillTo: 4,
    nameMaxLength: 12,
  },
  mapId: "toybox",
};
