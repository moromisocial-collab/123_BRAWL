/**
 * 自動対戦をまとめて実行し、集計を表示する。
 *
 *   npm run sim                    1000試合
 *   npm run sim -- --matches 5000  試合数を指定
 *   npm run sim -- --seed 100      最初のシードを指定
 */
import {
  characterOrder,
  charactersJa,
  content,
  standardConfig,
  starterWeapons,
  validateContent,
} from "@brawl/content";
import { runBatch } from "./index.ts";

function option(name: string, fallback: number): number {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? Number(process.argv[index + 1]) : Number.NaN;
  return Number.isFinite(value) ? value : fallback;
}

const problems = validateContent(content, standardConfig);
if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}

const matches = option("matches", 1000);
const seed = option("seed", 1);
const startedAt = performance.now();
const stats = runBatch(content, standardConfig, characterOrder, starterWeapons, matches, seed);
const elapsed = performance.now() - startedAt;

const percent = (n: number, total: number) => `${((n / total) * 100).toFixed(1)}%`;

console.log(`${stats.matches}試合（seed ${seed}〜）  ${elapsed.toFixed(0)}ミリ秒`);
console.log(`平均サイクル数: ${stats.averageCycles.toFixed(1)}`);
console.log(
  `決着: 最後の1人 ${percent(stats.endedByLastStanding, matches)} / 打ち切り ${percent(stats.endedByTimeLimit, matches)} / 1位が複数 ${percent(stats.draws, matches)}`,
);
console.table(
  stats.characters.map((c) => ({
    キャラ: charactersJa[c.characterId]?.name ?? c.characterId,
    単独1位: percent(c.wins, c.matches),
    同率1位: percent(c.sharedWins, c.matches),
    平均順位: c.averageRank.toFixed(2),
  })),
);
