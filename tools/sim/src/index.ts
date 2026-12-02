/** ボット同士の自動対戦（画面なし） */
import { createSimpleBot } from "@brawl/bots";
import type { ContentDb, GameEvent, MatchConfig, RoundState } from "@brawl/core";
import { type MatchRecord, runHeadless } from "@brawl/room";

export const PACKAGE_NAME = "@brawl/sim";

export interface MatchOutcome {
  seed: number;
  state: RoundState;
  record: MatchRecord;
  events: GameEvent[];
}

/** 1試合を最後まで進める。席順はシードでずらして、席による偏りを減らす */
export function runMatch(
  content: ContentDb,
  config: MatchConfig,
  characterIds: readonly string[],
  starterWeapons: Readonly<Record<string, string>>,
  seed: number,
): MatchOutcome {
  const brain = createSimpleBot({ config, content });
  const seats = characterIds.map((_, index) => {
    const characterId = characterIds[(index + seed) % characterIds.length] ?? "";
    return { id: `p${index + 1}`, characterId, weaponId: starterWeapons[characterId] ?? "", brain };
  });
  const { state, record, events } = runHeadless({ rules: { config, content }, seats, seed });
  return { seed, state, record, events };
}

export interface CharacterStats {
  characterId: string;
  matches: number;
  /** 単独1位の回数 */
  wins: number;
  /** 1位を分け合った回数 */
  sharedWins: number;
  /** 平均順位（同順位は同じ順位として数える） */
  averageRank: number;
}

export interface BatchStats {
  matches: number;
  averageCycles: number;
  endedByLastStanding: number;
  endedByTimeLimit: number;
  /** 1位が複数人だった試合の数 */
  draws: number;
  characters: CharacterStats[];
}

export function runBatch(
  content: ContentDb,
  config: MatchConfig,
  characterIds: readonly string[],
  starterWeapons: Readonly<Record<string, string>>,
  matches: number,
  firstSeed = 1,
): BatchStats {
  const table = new Map<
    string,
    { matches: number; wins: number; shared: number; rankSum: number }
  >();
  let cycles = 0;
  let lastStanding = 0;
  let timeLimit = 0;
  let draws = 0;

  for (let i = 0; i < matches; i++) {
    const { state } = runMatch(content, config, characterIds, starterWeapons, firstSeed + i);
    const result = state.result;
    if (!result) throw new Error(`結果がありません（seed ${firstSeed + i}）`);
    cycles += state.cycle;
    if (result.reason === "lastStanding") lastStanding += 1;
    else timeLimit += 1;
    if ((result.ranking[0]?.length ?? 0) > 1) draws += 1;

    let rank = 1;
    for (const group of result.ranking) {
      for (const id of group) {
        const characterId = state.players.find((p) => p.id === id)?.characterId ?? "";
        const row = table.get(characterId) ?? { matches: 0, wins: 0, shared: 0, rankSum: 0 };
        row.matches += 1;
        row.rankSum += rank;
        if (rank === 1 && group.length === 1) row.wins += 1;
        if (rank === 1 && group.length > 1) row.shared += 1;
        table.set(characterId, row);
      }
      rank += group.length;
    }
  }

  return {
    matches,
    averageCycles: cycles / matches,
    endedByLastStanding: lastStanding,
    endedByTimeLimit: timeLimit,
    draws,
    characters: [...table.entries()].map(([characterId, row]) => ({
      characterId,
      matches: row.matches,
      wins: row.wins,
      sharedWins: row.shared,
      averageRank: row.rankSum / row.matches,
    })),
  };
}
