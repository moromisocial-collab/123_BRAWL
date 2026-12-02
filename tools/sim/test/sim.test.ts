import { characterOrder, content, standardConfig, starterWeapons } from "@brawl/content";
import { replay } from "@brawl/room";
import { describe, expect, test } from "vitest";
import { runBatch, runMatch } from "../src/index.ts";

describe("自動対戦", () => {
  // 大量の自動対戦は、調整の段階（段階6）まで回さない。ここでは道具が壊れていないことだけを確かめる
  test("外周から中央まで、30試合がすべて決着する", () => {
    const stats = runBatch(content, standardConfig, characterOrder, starterWeapons, 30);
    expect(stats.matches).toBe(30);
    expect(stats.endedByLastStanding + stats.endedByTimeLimit).toBe(30);
    expect(stats.characters.map((c) => c.matches)).toEqual([30, 30, 30, 30]);
  });

  test("同じシードなら、状態もイベントも完全に一致する", () => {
    for (const seed of [1, 2, 3, 99]) {
      const a = runMatch(content, standardConfig, characterOrder, starterWeapons, seed);
      const b = runMatch(content, standardConfig, characterOrder, starterWeapons, seed);
      expect(a.state).toEqual(b.state);
      expect(a.events).toEqual(b.events);
    }
  });

  test("シードが違えば展開が変わる", () => {
    const a = runMatch(content, standardConfig, characterOrder, starterWeapons, 1);
    const b = runMatch(content, standardConfig, characterOrder, starterWeapons, 2);
    expect(a.events).not.toEqual(b.events);
  });

  test("対戦の記録から、同じ試合を再現できる", () => {
    for (const seed of [5, 6, 7]) {
      const original = runMatch(content, standardConfig, characterOrder, starterWeapons, seed);
      // 保存して読み直したのと同じ状態にする
      const record = JSON.parse(JSON.stringify(original.record));
      const replayed = replay(record, content);
      expect(replayed.state).toEqual(original.state);
      expect(replayed.events).toEqual(original.events);
    }
  });

  test("体力は0未満にならず、脱落した人は順位に1回だけ現れる", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const { state } = runMatch(content, standardConfig, characterOrder, starterWeapons, seed);
      expect(state.players.every((p) => p.hp >= 0)).toBe(true);
      const ranked = state.result?.ranking.flat() ?? [];
      expect([...ranked].sort()).toEqual(["p1", "p2", "p3", "p4"]);
    }
  });
});
