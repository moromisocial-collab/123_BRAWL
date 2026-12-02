import { characterOf } from "./movement.ts";
import type { GameEvent, PlayerState, RewardDef, Rules, Stage } from "./types.ts";

/**
 * 成長と報酬。外周（雑魚の床、箱）でも、箱の中（倒した雑魚、拾った箱）でも、同じ決まりを使う。
 */

/** 経験値を足し、足りていればレベルを上げる。レベルが上がると最大体力が伸びる */
export function gainXp(
  player: PlayerState,
  amount: number,
  stage: Stage,
  rules: Rules,
  events: GameEvent[],
): void {
  if (amount <= 0) return;
  const table = rules.config.level.xpToNext;
  const growth = characterOf(rules, player).hpPerLevel;
  const ups: GameEvent[] = [];
  player.xp += amount;
  for (;;) {
    const need = table[player.level - 1];
    if (need === undefined || player.xp < need) break;
    player.xp -= need;
    player.level += 1;
    player.maxHp += growth;
    player.hp += growth;
    ups.push({
      type: "leveledUp",
      player: player.id,
      level: player.level,
      hpAfter: player.hp,
      maxHpAfter: player.maxHp,
      stage,
    });
  }
  events.push({ type: "xpGained", player: player.id, amount, xp: player.xp, stage });
  events.push(...ups);
}

/** 報酬を1つ与える。報酬そのものは stages.reward の段、経験値とレベルは stages.gain の段に見せる */
export function applyReward(
  player: PlayerState,
  reward: RewardDef,
  source: Extract<GameEvent, { type: "rewarded" }>["source"],
  stages: { reward: Stage; gain: Stage },
  rules: Rules,
  events: GameEvent[],
): void {
  if (reward.kind === "heal") player.hp = Math.min(player.maxHp, player.hp + reward.amount);
  if (reward.kind === "maxHp") {
    player.maxHp += reward.amount;
    player.hp += reward.amount;
    // 効果が残り続けるものだけを、ビルドとして覚える（回復と経験値は、その場かぎり）
    player.build.push({ ...reward });
  }
  events.push({
    type: "rewarded",
    player: player.id,
    source,
    reward: { ...reward },
    hpAfter: player.hp,
    maxHpAfter: player.maxHp,
    stage: stages.reward,
  });
  if (reward.kind === "xp") gainXp(player, reward.amount, stages.gain, rules, events);
}
