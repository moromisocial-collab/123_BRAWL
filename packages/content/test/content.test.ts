import { createRng, scatterObjects } from "@brawl/core";
import { describe, expect, test } from "vitest";
import {
  characterOrder,
  charactersJa,
  content,
  parseMap,
  skillJa,
  standardConfig,
  starterWeapons,
  validateContent,
  weaponOrder,
  weaponsJa,
} from "../src/index.ts";

describe("データの検証", () => {
  test("標準のデータと設定に問題がない", () => {
    expect(validateContent(content, standardConfig)).toEqual([]);
  });

  test("すべてのキャラに文言があり、並び順にも入っている", () => {
    expect([...characterOrder].sort()).toEqual(Object.keys(content.characters).sort());
    for (const id of characterOrder) {
      expect(charactersJa[id]?.name).toBeTruthy();
      expect(charactersJa[id]?.skill2.name).toBeTruthy();
    }
  });

  test("すべての武器に文言があり、並び順にも入っている。動物ごとの最初の武器もある", () => {
    expect([...weaponOrder].sort()).toEqual(Object.keys(content.weapons).sort());
    for (const id of weaponOrder) {
      expect(weaponsJa[id]?.skills.skill1.name).toBeTruthy();
    }
    for (const id of characterOrder) {
      expect(content.weapons[starterWeapons[id] ?? ""]).toBeTruthy();
    }
  });

  test("おかしなデータは問題として報告される", () => {
    const broken = JSON.parse(JSON.stringify(content)) as typeof content;
    const turtle = broken.characters.turtle;
    if (!turtle) throw new Error("カメがいません");
    const shield = broken.weapons.shield;
    if (!shield) throw new Error("大盾がありません");
    turtle.hp = 0;
    shield.skills.normal.cooldown = 2;
    shield.skills.skill1.timing = "attack";
    const problems = validateContent(broken, { ...standardConfig, mapId: "nowhere" });
    expect(problems.length).toBeGreaterThanOrEqual(4);
  });

  test("ジョブの技（技2）は、溜めが要る技にできない。武器の技1は、溜める武器なら溜めが要る技にできる", () => {
    const broken = JSON.parse(JSON.stringify(content)) as typeof content;
    const turtle = broken.characters.turtle;
    if (!turtle) throw new Error("カメがいません");
    turtle.skill2.needsCharge = true;
    turtle.skill2.cooldown = 0;
    const problems = validateContent(broken, standardConfig);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toContain("turtle");
    expect(content.weapons.axe?.skills.skill1.needsCharge).toBe(true);
  });

  test("どのキャラも技2を持ち、どの武器を持たせても通常攻撃・技1・技2がそろう", () => {
    for (const characterId of characterOrder) {
      for (const weaponId of weaponOrder) {
        expect(skillJa(characterId, weaponId, "normal")?.name).toBeTruthy();
        expect(skillJa(characterId, weaponId, "skill1")?.name).toBeTruthy();
        expect(skillJa(characterId, weaponId, "skill2")?.name).toBeTruthy();
      }
      expect(content.characters[characterId]?.skill2.id).toBe(`${characterId}.skill2`);
    }
  });

  test("標準の時計は8拍子。選ぶ小節と動く小節が、どちらも8拍", () => {
    const c = standardConfig.clock;
    expect(c.thinkBeats + c.countBeats + c.lockBeats).toBe(8);
    expect(c.actionBeats + c.watchBeats).toBe(8);
  });

  test("選ぶ小節と動く小節の拍数がずれた時計は、問題として報告する", () => {
    const clock = { ...standardConfig.clock, watchBeats: 3 };
    expect(validateContent(content, { ...standardConfig, clock })).toHaveLength(1);
  });

  test("標準の外周は横15×縦9で、真ん中の3×3がお片付け箱（床は126枚）。箱の中は15×15", () => {
    const { outer } = standardConfig;
    expect(outer.width * outer.depth - outer.boxWidth * outer.boxDepth).toBe(126);
    const map = content.maps[standardConfig.mapId];
    expect([map?.width, map?.depth]).toEqual([15, 15]);
  });

  test("標準のマップは平らな盤で、試合のたびにブロックがランダムに並ぶ", () => {
    const map = content.maps[standardConfig.mapId];
    if (!map) throw new Error("マップがありません");
    expect(map.cells.every((cell) => cell.height === 0 && !cell.obstacle)).toBe(true);
    expect(map.scatter?.count).toBeGreaterThan(0);
    const built = [1, 2, 3].map((seed) =>
      scatterObjects(map, content.mapObjects ?? {}, createRng(seed)),
    );
    for (const next of built) {
      expect(next.cells.some((cell) => cell.height > 0)).toBe(true);
    }
    expect(JSON.stringify(built[0])).not.toBe(JSON.stringify(built[1]));
  });

  test("標準では、レベル3までに必要な経験値は合計10。最大レベルは10", () => {
    const table = standardConfig.level.xpToNext;
    expect((table[0] ?? 0) + (table[1] ?? 0)).toBe(10);
    expect(table.length + 1).toBe(10);
    expect(standardConfig.battle.startLevel).toBe(1);
  });

  test("標準では、外周は15サイクルで片付く。打ち切りまで間がある", () => {
    const { outer, battle } = standardConfig;
    expect(outer.tidy.lastCycle).toBe(15);
    expect(outer.tidy.lastCycle).toBeLessThan(battle.maxCycles);
  });

  test("標準では、箱は内側が5×5より小さくならない所まで埋まり、埋まりきっても打ち切りより前", () => {
    const { outer, center, battle } = standardConfig;
    expect(center.fill).toEqual({ minWidth: 5, minDepth: 5 });
    const map = content.maps[standardConfig.mapId];
    if (!map) throw new Error("マップがありません");
    // 横が2ずつ、奥行きが1ずつ減る。1つのコの字に、上限の高さぶんのサイクルがかかる
    const rings = Math.min(
      Math.floor((map.width - center.fill.minWidth) / 2),
      map.depth - center.fill.minDepth,
    );
    expect(rings).toBe(5);
    expect(outer.tidy.lastCycle + rings * center.maxHeight).toBeLessThanOrEqual(battle.maxCycles);
  });

  test("標準では、箱の中の雑魚は、強いほど体力が多い", () => {
    const { weak, mid, strong } = content.mobs;
    expect(weak.hp).toBeLessThan(mid.hp);
    expect(mid.hp).toBeLessThan(strong.hp);
  });

  test("標準では、箱の隣から入れば体力を失わず、いちばん遠い床からは4を失う", () => {
    const { freeSteps, stepsPerDamage } = standardConfig.outer.throwIn;
    const loss = (distance: number) =>
      distance <= freeSteps ? 0 : Math.ceil((distance - freeSteps) / stepsPerDamage);
    expect(loss(1)).toBe(0);
    // 横15×縦9、箱3×3のとき、角から箱までは 6 + 3 = 9マス
    expect(loss(9)).toBe(4);
  });

  test("お片付けが進まない設定や、床のない外周は、問題として報告する", () => {
    const stuck = { ...standardConfig.outer, tidy: { first: 0, growth: 0, lastCycle: 0 } };
    expect(validateContent(content, { ...standardConfig, outer: stuck })).toHaveLength(1);
    const full = { ...standardConfig.outer, boxWidth: 15, boxDepth: 9 };
    expect(validateContent(content, { ...standardConfig, outer: full })).toHaveLength(1);
  });

  test("文字の図からマップを作れる", () => {
    const map = parseMap("m", ["01", "23"], [".#", ".."], [{ x: 0, y: 0 }]);
    expect(map).toMatchObject({ width: 2, depth: 2 });
    expect(map.cells).toEqual([
      { height: 0, obstacle: false },
      { height: 1, obstacle: true },
      { height: 2, obstacle: false },
      { height: 3, obstacle: false },
    ]);
  });
});
