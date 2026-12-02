import {
  add,
  canEnterTerrain,
  cellAt,
  heightAt,
  inBounds,
  keyOf,
  manhattan,
  ORTHOGONAL,
  orthogonalDirection,
  sameCell,
} from "./grid.ts";
import { characterOf, getPlayer, solidKeys } from "./movement.ts";
import type {
  Availability,
  CenterMapDef,
  EffectDef,
  PlayerId,
  PlayerState,
  RoundState,
  Rules,
  SkillDef,
  SkillOption,
  SkillSlot,
  Vec,
} from "./types.ts";

export const SKILL_SLOTS: readonly SkillSlot[] = ["normal", "skill1", "skill2"];

export function hasEffect(skill: SkillDef, kind: EffectDef["kind"]): boolean {
  return skill.effects.some((e) => e.kind === kind);
}

/** 狙うマスを選ぶ技か。周囲に当たる技と、自分だけに効く技は、狙うマスが要らない */
export function needsTarget(skill: SkillDef): boolean {
  return skill.area !== "around" && skill.area !== "self";
}

export function unlockLevel(action: SkillSlot, rules: Rules): number {
  if (action === "skill1" || action === "skill2") {
    return rules.config.battle.skillUnlockLevels[action];
  }
  return 1;
}

export function availability(player: PlayerState, action: SkillSlot, rules: Rules): Availability {
  if (action === "normal") return "ok";
  if (player.level < unlockLevel(action, rules)) return "locked";
  if (player.cooldowns[action] > 0) return "cooldown";
  if (characterOf(rules, player).skills[action].needsCharge && !player.charged) {
    return "needsCharge";
  }
  return "ok";
}

export function skillOptions(state: RoundState, playerId: PlayerId, rules: Rules): SkillOption[] {
  const me = getPlayer(state, playerId);
  return (["skill1", "skill2"] as const).map((skill) => ({
    skill,
    availability: availability(me, skill, rules),
    cooldownLeft: me.cooldowns[skill],
    unlockLevel: unlockLevel(skill, rules),
  }));
}

export interface CastContext {
  map: CenterMapDef;
  from: Vec;
  /** 使う人の登坂（突進で使う） */
  climb: number;
  rules: Rules;
  /** そのマスにキャラ（使う人以外）か雑魚がいるか。渡さなければ誰もいないものとして計算する */
  occupied?: (cell: Vec) => boolean;
}

/**
 * まっすぐな射線が通るマスを、近い順に返す（距離1から）。
 * 障害物と、撃つ人より高い地形で切れる。
 * 最大射程より先は、撃つ人より低いマスに限り、上乗せぶんだけ届く。
 */
function straightLine(ctx: CastContext, direction: Vec, maxRange: number): Vec[] {
  const bonus = ctx.rules.config.battle.highGroundRangeBonus;
  const baseHeight = heightAt(ctx.map, ctx.from);
  const cells: Vec[] = [];
  let current = ctx.from;
  for (let distance = 1; distance <= maxRange + bonus; distance++) {
    current = add(current, direction);
    if (!inBounds(ctx.map, current)) break;
    const cell = cellAt(ctx.map, current);
    if (cell.obstacle || cell.height > baseHeight) break;
    if (distance > maxRange && cell.height >= baseHeight) break;
    cells.push(current);
  }
  return cells;
}

/** 狙えるマスのうち、障害物でなく、近接なら高低差が届くもの */
function hittable(ctx: CastContext, skill: SkillDef, cells: Vec[]): Vec[] {
  const baseHeight = heightAt(ctx.map, ctx.from);
  return cells.filter((cell) => {
    if (!inBounds(ctx.map, cell)) return false;
    const def = cellAt(ctx.map, cell);
    if (def.obstacle) return false;
    return skill.trajectory !== "melee" || Math.abs(def.height - baseHeight) <= skill.heightReach;
  });
}

/**
 * target を狙ったときに効果が及ぶマスを返す。狙えないなら null。
 * 突進の場合は「通る道順」を返す。
 */
export function computeCells(skill: SkillDef, ctx: CastContext, target: Vec | null): Vec[] | null {
  const { map, from } = ctx;
  const baseHeight = heightAt(map, from);

  if (skill.area === "self") return [{ x: from.x, y: from.y }];

  if (skill.area === "around") {
    const cells: Vec[] = [];
    for (let dy = -skill.maxRange; dy <= skill.maxRange; dy++) {
      for (let dx = -skill.maxRange; dx <= skill.maxRange; dx++) {
        const distance = Math.abs(dx) + Math.abs(dy);
        if (distance < skill.minRange || distance > skill.maxRange) continue;
        cells.push({ x: from.x + dx, y: from.y + dy });
      }
    }
    return hittable(ctx, skill, cells);
  }

  if (!target || !inBounds(map, target)) return null;
  const distance = manhattan(from, target);

  if (skill.trajectory === "straight") {
    const direction = orthogonalDirection(from, target);
    if (!direction) return null;

    if (hasEffect(skill, "dash")) {
      if (distance < skill.minRange || distance > skill.maxRange) return null;
      const path: Vec[] = [];
      let current = from;
      for (let i = 0; i < distance; i++) {
        const next = add(current, direction);
        if (!canEnterTerrain(map, current, next, ctx.climb)) return null;
        path.push(next);
        current = next;
      }
      return path;
    }

    const line = straightLine(ctx, direction, skill.maxRange);
    if (distance < skill.minRange || !line.some((c) => sameCell(c, target))) return null;
    const inRange = (cell: Vec) => manhattan(from, cell) >= skill.minRange;
    if (skill.area === "line" || !ctx.occupied) return line.filter(inRange);
    // 単体: 最初に当たったキャラ（か雑魚）で止まる。最小射程より近くで遮られたら誰にも当たらない
    const firstIndex = line.findIndex((c) => ctx.occupied?.(c));
    if (firstIndex < 0) return line.filter(inRange);
    return line.slice(0, firstIndex + 1).filter(inRange);
  }

  // 近接・山なり
  const targetCell = cellAt(map, target);
  if (targetCell.obstacle) return null;
  const bonus =
    skill.trajectory === "arc" && targetCell.height < baseHeight
      ? ctx.rules.config.battle.highGroundRangeBonus
      : 0;
  if (distance < skill.minRange || distance > skill.maxRange + bonus) return null;
  if (
    skill.trajectory === "melee" &&
    Math.abs(targetCell.height - baseHeight) > skill.heightReach
  ) {
    return null;
  }
  switch (skill.area) {
    case "single":
      return [target];
    case "sweep": {
      // 狙ったマスと、その左右。まっすぐ前後左右にだけ振れる
      const direction = orthogonalDirection(from, target);
      if (!direction) return null;
      const side = { x: direction.y, y: direction.x };
      const sides = [add(target, side), add(target, { x: -side.x, y: -side.y })];
      return [target, ...hittable(ctx, skill, sides)];
    }
    case "blast":
      return [
        target,
        ...hittable(
          ctx,
          skill,
          ORTHOGONAL.map((d) => add(target, d)),
        ),
      ];
    case "square": {
      const ring: Vec[] = [];
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx !== 0 || dy !== 0) ring.push({ x: target.x + dx, y: target.y + dy });
        }
      }
      return [target, ...hittable(ctx, skill, ring)];
    }
    default:
      return null;
  }
}

/** その位置から狙えるマスの一覧（画面の下見とボットが使う） */
export function targetsFrom(skill: SkillDef, ctx: CastContext): Vec[] {
  if (!needsTarget(skill)) return [];
  const targets: Vec[] = [];
  for (let y = 0; y < ctx.map.depth; y++) {
    for (let x = 0; x < ctx.map.width; x++) {
      const target = { x, y };
      if (computeCells(skill, ctx, target)) targets.push(target);
    }
  }
  return targets;
}

/** いまの位置から技を出すときの条件 */
export function castContext(
  state: RoundState,
  playerId: PlayerId,
  rules: Rules,
  withOccupancy: boolean,
): CastContext {
  const me = getPlayer(state, playerId);
  const ctx: CastContext = {
    map: state.map,
    from: me.pos,
    climb: characterOf(rules, me).climb,
    rules,
  };
  if (withOccupancy) {
    const occupied = solidKeys(state, playerId);
    ctx.occupied = (cell) => occupied.has(keyOf(cell));
  }
  return ctx;
}
