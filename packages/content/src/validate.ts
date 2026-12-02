import type { ContentDb, MatchConfig, SkillDef, Stance } from "@brawl/core";

function hasEffect(skill: SkillDef, kind: string): boolean {
  return skill.effects.some((e) => e.kind === kind);
}

function positiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/**
 * 技を1つ検証する。at は場所の呼び名、owner は持ち主の id、slot は枠。
 * stance は、持ち主が武器のときの構え。キャラの技（ジョブの技）は null を渡す
 */
function checkSkill(
  report: (where: string, message: string) => void,
  at: string,
  owner: string,
  slot: string,
  skill: SkillDef,
  stance: Stance | null,
): void {
  if (skill.id !== `${owner}.${slot}`) report(at, "id は「持ち主.枠」の形にしてください");
  if (!Number.isInteger(skill.power) || skill.power < 0) report(at, "power は0以上の整数です");
  if (!positiveInteger(skill.minRange)) report(at, "minRange は1以上の整数です");
  if (skill.maxRange < skill.minRange) report(at, "maxRange が minRange より小さいです");
  if (!Number.isInteger(skill.cooldown) || skill.cooldown < 0) {
    report(at, "cooldown は0以上の整数です");
  }
  if (slot === "normal" && (skill.cooldown !== 0 || skill.needsCharge)) {
    report(at, "通常攻撃は、再使用待ちも溜めも要りません");
  }
  if (skill.needsCharge && stance === null) {
    report(at, "ジョブの技は、溜めが要らない技にしてください（防御の武器でも出せるように）");
  }
  if (skill.needsCharge && stance === "guard") {
    report(at, "溜めが要る技は、構えが charge（溜める）の武器だけが持てます");
  }
  if (skill.needsCharge && skill.cooldown !== 0) {
    report(at, "溜めが要る技の cooldown は0です（溜めるサイクルが代償）");
  }

  const dash = hasEffect(skill, "dash");
  const pull = hasEffect(skill, "pull");
  const root = hasEffect(skill, "root");
  if (dash && (pull || root)) report(at, "dash は pull・root と同時に持てません");
  if (dash !== (skill.timing === "move")) {
    report(at, "dash を持つ技の timing は move です（move は dash 専用）");
  }
  if ((pull || root) && skill.timing !== "first") {
    report(at, "pull と root は、timing が first（先制）の技にだけ付けられます");
  }
  if ((dash || pull) && (skill.trajectory !== "straight" || skill.area !== "single")) {
    report(at, "dash と pull は、弾道が straight・範囲が single の技にだけ付けられます");
  }
  const pushAround = skill.area === "around" && skill.timing === "attack" && skill.maxRange === 1;
  if (hasEffect(skill, "push") && !dash && !pushAround) {
    report(
      at,
      "push は、dash か、隣のマスだけに当たる around（timing は attack）と組み合わせてください",
    );
  }
  if (skill.area === "line" && skill.trajectory !== "straight") {
    report(at, "範囲 line は弾道 straight でだけ使えます");
  }
  if ((skill.area === "blast" || skill.area === "square") && skill.trajectory === "straight") {
    report(at, "範囲 blast・square は弾道 straight では使えません");
  }
  if (skill.area === "sweep" && skill.trajectory !== "melee") {
    report(at, "範囲 sweep は弾道 melee でだけ使えます");
  }
  if (skill.area === "self" && (skill.power !== 0 || dash || pull || root)) {
    report(at, "範囲 self の技は、power が0で、dash・pull・root を持てません");
  }
  for (const effect of skill.effects) {
    if (
      (effect.kind === "push" && !positiveInteger(effect.distance)) ||
      ((effect.kind === "selfCost" || effect.kind === "heal") && !positiveInteger(effect.amount))
    ) {
      report(at, `効果 ${effect.kind} の量は1以上の整数です`);
    }
  }
}

/** データと設定を検証する。問題がなければ空の配列を返す */
export function validateContent(content: ContentDb, config: MatchConfig): string[] {
  const problems: string[] = [];
  const report = (where: string, message: string) => problems.push(`${where}: ${message}`);

  for (const [key, def] of Object.entries(content.characters)) {
    const where = `キャラ ${key}`;
    if (def.id !== key) report(where, "id がキーと一致しません");
    for (const field of ["hp", "weight", "move"] as const) {
      if (!positiveInteger(def[field])) report(where, `${field} は1以上の整数にしてください`);
    }
    if (!Number.isInteger(def.climb) || def.climb < 0) report(where, "climb は0以上の整数です");
    if (!Number.isInteger(def.hpPerLevel) || def.hpPerLevel < 0) {
      report(where, "hpPerLevel は0以上の整数です");
    }
    if (!Number.isInteger(def.vision) || def.vision < 0) report(where, "vision は0以上の整数です");
    const passive = def.passive;
    if (passive) {
      const amounts: number[] =
        passive.kind === "blockZone"
          ? [passive.range]
          : passive.kind === "rage"
            ? [passive.hpPercent, passive.bonus]
            : passive.kind === "stanceHeal"
              ? [passive.amount]
              : passive.kind === "aura"
                ? [passive.range, passive.amount]
                : [passive.extra];
      if (!amounts.every(positiveInteger)) {
        report(where, "パッシブの数値は1以上の整数です");
      }
      if (passive.kind === "rage" && passive.hpPercent > 100) {
        report(where, "パッシブ rage の hpPercent は100以下です");
      }
    }
    checkSkill(report, `${where} の skill2`, key, "skill2", def.skill2, null);
  }

  for (const [key, def] of Object.entries(content.weapons)) {
    const where = `武器 ${key}`;
    if (def.id !== key) report(where, "id がキーと一致しません");
    if (def.stance !== "guard" && def.stance !== "charge") {
      report(where, "stance は guard（防御）か charge（溜める）です");
    }
    for (const [slot, skill] of Object.entries(def.skills)) {
      checkSkill(report, `${where} の ${slot}`, key, slot, skill, def.stance);
    }
  }

  for (const [key, map] of Object.entries(content.maps)) {
    const where = `マップ ${key}`;
    if (map.id !== key) report(where, "id がキーと一致しません");
    if (map.cells.length !== map.width * map.depth) report(where, "マスの数が広さと合いません");
    if (map.cells.some((c) => !Number.isInteger(c.height) || c.height < 0)) {
      report(where, "高さは0以上の整数です");
    }
    const seen = new Set<string>();
    for (const spot of map.startSpots) {
      const cell = map.cells[spot.y * map.width + spot.x];
      const inside = spot.x >= 0 && spot.y >= 0 && spot.x < map.width && spot.y < map.depth;
      if (!inside || !cell) report(where, `開始位置 (${spot.x},${spot.y}) がマップの外です`);
      else if (cell.obstacle) report(where, `開始位置 (${spot.x},${spot.y}) が障害物の上です`);
      const k = `${spot.x},${spot.y}`;
      if (seen.has(k)) report(where, `開始位置 (${spot.x},${spot.y}) が重複しています`);
      seen.add(k);
    }
  }

  const mapObjects = content.mapObjects ?? {};
  for (const [key, def] of Object.entries(mapObjects)) {
    const where = `置くもの ${key}`;
    if (def.id !== key) report(where, "id がキーと一致しません");
    if (!positiveInteger(def.width) || !positiveInteger(def.depth)) {
      report(where, "width と depth は1以上の整数です");
    }
    if (def.heights.length !== def.width * def.depth)
      report(where, "heights の数が広さと合いません");
    if (def.heights.some((h) => !Number.isInteger(h) || h < 0)) {
      report(where, "heights は0以上の整数です");
    }
    if (def.heights.every((h) => h === 0)) report(where, "高さのあるマスが1つもありません");
  }
  for (const [key, map] of Object.entries(content.maps)) {
    const scatter = map.scatter;
    if (!scatter) continue;
    const where = `マップ ${key} の scatter`;
    for (const id of scatter.objects) {
      if (!mapObjects[id]) report(where, `置くもの「${id}」がありません`);
    }
    for (const field of ["count", "margin", "gap"] as const) {
      if (!Number.isInteger(scatter[field]) || scatter[field] < 0) {
        report(where, `${field} は0以上の整数です`);
      }
    }
  }

  for (const [tier, mob] of Object.entries(content.mobs)) {
    for (const field of ["damage", "xp"] as const) {
      if (!Number.isInteger(mob[field]) || mob[field] < 0) {
        report(`雑魚 ${tier}`, `${field} は0以上の整数です`);
      }
    }
    if (!positiveInteger(mob.hp)) report(`雑魚 ${tier}`, "hp は1以上の整数です");
  }
  for (const [name, list] of Object.entries(content.rewards)) {
    if (list.length === 0) report(`報酬 ${name}`, "1つ以上必要です");
    if (list.some((reward) => !positiveInteger(reward.amount))) {
      report(`報酬 ${name}`, "amount は1以上の整数です");
    }
  }

  const { clock, battle, lobby, outer, center, level } = config;
  if (!(clock.beatMs > 0)) report("設定 clock", "beatMs は0より大きくしてください");
  for (const field of ["thinkBeats", "countBeats", "actionBeats"] as const) {
    if (!positiveInteger(clock[field])) report("設定 clock", `${field} は1以上の整数です`);
  }
  for (const field of ["lockBeats", "watchBeats"] as const) {
    if (!Number.isInteger(clock[field]) || clock[field] < 0) {
      report("設定 clock", `${field} は0以上の整数です`);
    }
  }
  // 選ぶ小節と動く小節の長さがずれると、曲と進行が合わなくなる
  if (
    clock.thinkBeats + clock.countBeats + clock.lockBeats !==
    clock.actionBeats + clock.watchBeats
  ) {
    report(
      "設定 clock",
      "選ぶ小節（考える + 数える + ドン）と、動く小節（動く + 見る）の拍数をそろえてください",
    );
  }
  if (!(clock.graceMs >= 0)) report("設定 clock", "graceMs は0以上にしてください");
  if (!positiveInteger(lobby.maxPlayers) || lobby.maxPlayers < 2) {
    report("設定 lobby", "maxPlayers は2以上の整数です");
  }
  if (!positiveInteger(lobby.botFillTo)) report("設定 lobby", "botFillTo は1以上の整数です");
  if (!positiveInteger(lobby.nameMaxLength)) {
    report("設定 lobby", "nameMaxLength は1以上の整数です");
  }
  if (battle.guardDamagePercent < 0 || battle.guardDamagePercent > 100) {
    report("設定 battle", "guardDamagePercent は0〜100です");
  }
  if (!Number.isInteger(battle.maxCycles) || battle.maxCycles < 0) {
    report("設定 battle", "maxCycles は0以上の整数です");
  }
  const map = content.maps[config.mapId];
  if (!map) report("設定", `mapId「${config.mapId}」のマップがありません`);

  const wholeNumber = (value: number) => Number.isInteger(value) && value >= 0;
  if (!positiveInteger(battle.startLevel) || battle.startLevel > level.xpToNext.length + 1) {
    report("設定 battle", "startLevel は1以上、最大レベル以下の整数です");
  }
  for (const field of [
    "width",
    "depth",
    "boxWidth",
    "boxDepth",
    "jackpots",
    "clashDamage",
    "healAmount",
  ] as const) {
    if (!wholeNumber(outer[field])) report("設定 outer", `${field} は0以上の整数です`);
  }
  const withOuter = outer.width > 0 && outer.depth > 0;
  if (withOuter) {
    if (outer.boxWidth < 1 || outer.boxDepth < 1) {
      report("設定 outer", "お片付け箱（boxWidth・boxDepth）は1マス以上にしてください");
    }
    if (outer.boxWidth >= outer.width && outer.boxDepth >= outer.depth) {
      report("設定 outer", "お片付け箱が場と同じ広さで、床が1枚もありません");
    }
    const floors = outer.width * outer.depth - outer.boxWidth * outer.boxDepth;
    if (floors > 0 && outer.jackpots > floors) {
      report("設定 outer", "豪華な箱の数が、床の枚数より多いです");
    }
  }
  for (const field of ["first", "growth", "lastCycle"] as const) {
    if (!wholeNumber(outer.tidy[field])) report("設定 outer", `tidy.${field} は0以上の整数です`);
  }
  if (withOuter && outer.tidy.lastCycle === 0 && outer.tidy.first + outer.tidy.growth === 0) {
    report("設定 outer", "お片付けが進みません（tidy の first・growth・lastCycle がすべて0）");
  }
  if (!wholeNumber(outer.throwIn.freeSteps) || !wholeNumber(outer.throwIn.stepsPerDamage)) {
    report("設定 outer", "throwIn の freeSteps・stepsPerDamage は0以上の整数です");
  }
  if (!positiveInteger(outer.offerCount)) report("設定 outer", "offerCount は1以上の整数です");
  const weights = [
    ...Object.values(outer.floorWeights),
    ...Object.values(outer.mobWeights.near),
    ...Object.values(outer.mobWeights.far),
  ];
  if (weights.some((weight) => !(weight >= 0))) report("設定 outer", "重みは0以上にしてください");
  if (Object.values(outer.floorWeights).every((weight) => weight === 0)) {
    report("設定 outer", "floorWeights がすべて0です");
  }
  for (const side of ["near", "far"] as const) {
    if (Object.values(outer.mobWeights[side]).every((weight) => weight === 0)) {
      report("設定 outer", `mobWeights.${side} がすべて0です`);
    }
  }
  if (!withOuter && map && map.startSpots.length < 2) {
    report("設定 outer", "外周なしで始めるマップには、開始位置が2つ以上必要です");
  }
  for (const field of ["maxHeight", "blockDamage", "jackpots"] as const) {
    if (!wholeNumber(center[field])) report("設定 center", `${field} は0以上の整数です`);
  }
  for (const field of ["minWidth", "minDepth"] as const) {
    if (!positiveInteger(center.fill[field])) {
      report("設定 center", `fill.${field} は1以上の整数です`);
    }
  }
  if (level.xpToNext.some((need) => !positiveInteger(need))) {
    report("設定 level", "xpToNext は1以上の整数を並べてください");
  }
  for (const [name, need] of Object.entries(battle.skillUnlockLevels)) {
    if (!positiveInteger(need) || need > level.xpToNext.length + 1) {
      report("設定 battle", `${name} の解放レベルは1以上、最大レベル以下の整数です`);
    }
  }

  return problems;
}
