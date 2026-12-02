import { add, canEnterTerrain, directionsFor, keyOf, manhattan, sameCell } from "./grid.ts";
import type {
  CenterMapDef,
  CharacterDef,
  PlayerId,
  PlayerState,
  RoundState,
  Rules,
  Vec,
} from "./types.ts";

export function getPlayer(state: RoundState, id: PlayerId): PlayerState {
  const player = state.players.find((p) => p.id === id);
  if (!player) throw new Error(`プレイヤーがいません: ${id}`);
  return player;
}

/** 中央マップにいて、まだ脱落していない人 */
export function fighters(state: RoundState): PlayerState[] {
  return state.players.filter((p) => p.alive && p.place === "center");
}

/**
 * 入れないマス（自分以外のキャラがいるマスと、箱の中の雑魚がいるマス）。
 * 通り道と、直線の射線をふさぐ
 */
export function solidKeys(state: RoundState, exceptId?: PlayerId): Set<string> {
  const keys = new Set(state.mobs.map((mob) => keyOf(mob.pos)));
  for (const player of fighters(state)) {
    if (player.id !== exceptId) keys.add(keyOf(player.pos));
  }
  return keys;
}

/** キャラと武器を合わせた、その人の性能（通常攻撃と技1は武器、技2はキャラ） */
export function characterOf(rules: Rules, player: PlayerState): CharacterDef {
  const animal = rules.content.characters[player.characterId];
  if (!animal) throw new Error(`キャラのデータがありません: ${player.characterId}`);
  const weapon = rules.content.weapons[player.weaponId];
  if (!weapon) throw new Error(`武器のデータがありません: ${player.weaponId}`);
  const { skill2, ...base } = animal;
  return {
    ...base,
    weaponId: weapon.id,
    stance: weapon.stance,
    skills: { normal: weapon.skills.normal, skill1: weapon.skills.skill1, skill2 },
  };
}

/**
 * 敵の「通り抜け不可エリア」に含まれるマス。
 * その移動が始まる時点の位置で判定する。入ることはできるが、入ったらそこで止まる。
 */
export function zoneCells(state: RoundState, playerId: PlayerId, rules: Rules): Vec[] {
  const cells: Vec[] = [];
  for (const other of fighters(state)) {
    if (other.id === playerId) continue;
    const passive = characterOf(rules, other).passive;
    if (passive?.kind !== "blockZone") continue;
    for (let dy = -passive.range; dy <= passive.range; dy++) {
      for (let dx = -passive.range; dx <= passive.range; dx++) {
        const distance = Math.abs(dx) + Math.abs(dy);
        if (distance === 0 || distance > passive.range) continue;
        cells.push({ x: other.pos.x + dx, y: other.pos.y + dy });
      }
    }
  }
  return cells;
}

export interface ReachInput {
  map: CenterMapDef;
  /** 動く人の移動力・移動の形・登坂 */
  mover: Pick<CharacterDef, "move" | "moveShape" | "climb">;
  from: Vec;
  /** 他のキャラや雑魚がいるマス（入れない） */
  occupied: ReadonlySet<string>;
  /** 入ったら足が止まるマス */
  zone: ReadonlySet<string>;
}

export interface Reach {
  /** 行けるマス。先頭は出発点 */
  cells: Vec[];
  /** そのマスへ来る直前のマス。出発点は null */
  parent: Map<string, Vec | null>;
}

/**
 * 移動で行けるマスを幅優先で調べる。画面の下見にも、解決にも使う。
 * - 他のキャラがいるマスには入れない
 * - 登れる段差は登坂まで。降りるのは自由
 * - 通り抜け不可エリアに入ったら、その先へは進めない
 */
export function reachCells(input: ReachInput): Reach {
  const { map, mover, from, occupied, zone } = input;
  const startKey = keyOf(from);
  const parent = new Map<string, Vec | null>([[startKey, null]]);
  const cells: Vec[] = [from];
  let frontier: Vec[] = [from];

  for (let step = 0; step < mover.move && frontier.length > 0; step++) {
    const next: Vec[] = [];
    for (const current of frontier) {
      const currentKey = keyOf(current);
      if (currentKey !== startKey && zone.has(currentKey)) continue;
      for (const direction of directionsFor(mover.moveShape)) {
        const to = add(current, direction);
        const key = keyOf(to);
        if (parent.has(key) || occupied.has(key)) continue;
        if (!canEnterTerrain(map, current, to, mover.climb)) continue;
        parent.set(key, current);
        cells.push(to);
        next.push(to);
      }
    }
    frontier = next;
  }
  return { cells, parent };
}

function reachOf(state: RoundState, playerId: PlayerId, rules: Rules): Reach {
  const me = getPlayer(state, playerId);
  return reachCells({
    map: state.map,
    mover: characterOf(rules, me),
    from: me.pos,
    occupied: solidKeys(state, playerId),
    zone: new Set(zoneCells(state, playerId, rules).map(keyOf)),
  });
}

/** いまの位置から移動で行けるマス（自分のマスを含む） */
export function legalMoves(state: RoundState, playerId: PlayerId, rules: Rules): Vec[] {
  return reachOf(state, playerId, rules).cells;
}

/**
 * to へ向かう道順（出発点は含まない）。
 * 届かない場合は、行けるマスのうち to にいちばん近い所まで進む（いまより近づけないなら動かない）。
 */
export function pathToward(reach: Reach, to: Vec): Vec[] {
  let goal: Vec | null = reach.parent.has(keyOf(to)) ? to : null;
  if (!goal) {
    const start = reach.cells[0];
    if (!start) return [];
    let best = manhattan(start, to);
    for (const cell of reach.cells) {
      const distance = manhattan(cell, to);
      if (distance < best) {
        best = distance;
        goal = cell;
      }
    }
    if (!goal) return [];
  }
  const path: Vec[] = [];
  let current: Vec = goal;
  for (;;) {
    const previous = reach.parent.get(keyOf(current));
    if (!previous) break;
    path.unshift(current);
    current = previous;
  }
  return path;
}

/** いまの状況で、to へ向かう道順 */
export function findPath(state: RoundState, playerId: PlayerId, to: Vec, rules: Rules): Vec[] {
  return pathToward(reachOf(state, playerId, rules), to);
}

// ───────── 同時移動 ─────────

export interface Mover {
  id: PlayerId;
  weight: number;
  /** 進みたい道順（いまいるマスは含まない） */
  path: Vec[];
}

export type StepLog =
  | { type: "moved"; player: PlayerId; from: Vec; to: Vec; step: number }
  | { type: "blocked"; player: PlayerId; at: Vec; wanted: Vec; by: PlayerId | null; step: number }
  | { type: "zoneStopped"; player: PlayerId; at: Vec; step: number };

export interface StepResult {
  log: StepLog[];
  /** 止められた人と、立ちふさがった相手（取り合いに負けた場合は null） */
  blockedBy: Map<PlayerId, PlayerId | null>;
}

/**
 * 全員を1歩ずつ同時に進める。positions は書き換える。
 *
 * 1歩ごとの規則:
 * 1. 動かない人（と、positions に入れた動かないもの。雑魚など）がいるマスへは入れない
 * 2. 2人が互いのマスへ入ろうとした場合（入れ替わり）は、両方止まる
 * 3. 同じマスを取り合った場合、いちばん重い1人だけが入る。いちばん重い人が複数なら全員止まる
 * 4. 止まった人のマスへ入ろうとしていた人も止まる（玉突き）
 * 5. 一度止まった人は、その移動ではもう動かない
 */
export function runSteps(
  positions: Map<PlayerId, Vec>,
  movers: readonly Mover[],
  stopAfterEnter?: (id: PlayerId, cell: Vec) => boolean,
): StepResult {
  const log: StepLog[] = [];
  const blockedBy = new Map<PlayerId, PlayerId | null>();
  const active = movers.filter((m) => m.path.length > 0);
  const stopped = new Set<PlayerId>();
  const maxSteps = Math.max(0, ...active.map((m) => m.path.length));

  for (let step = 0; step < maxSteps; step++) {
    const want = new Map<PlayerId, Vec>();
    const weightOf = new Map<PlayerId, number>();
    for (const mover of active) {
      const cell = mover.path[step];
      if (!cell || stopped.has(mover.id)) continue;
      want.set(mover.id, cell);
      weightOf.set(mover.id, mover.weight);
    }
    if (want.size === 0) break;

    const occupant = new Map<string, PlayerId>();
    for (const [id, pos] of positions) occupant.set(keyOf(pos), id);
    const blocked = new Map<PlayerId, PlayerId | null>();

    // 1. 動かない人がいるマス / 2. 入れ替わり
    for (const [id, cell] of want) {
      const other = occupant.get(keyOf(cell));
      if (other === undefined || other === id) continue;
      const otherWant = want.get(other);
      if (!otherWant) {
        blocked.set(id, other);
        continue;
      }
      const myPos = positions.get(id);
      if (myPos && sameCell(otherWant, myPos)) blocked.set(id, other);
    }

    // 3. 同じマスの取り合い
    const contenders = new Map<string, PlayerId[]>();
    for (const [id, cell] of want) {
      const key = keyOf(cell);
      const list = contenders.get(key);
      if (list) list.push(id);
      else contenders.set(key, [id]);
    }
    for (const ids of contenders.values()) {
      if (ids.length < 2) continue;
      const heaviest = Math.max(...ids.map((id) => weightOf.get(id) ?? 0));
      const winners = ids.filter((id) => weightOf.get(id) === heaviest);
      for (const id of ids) {
        if (blocked.has(id)) continue;
        if (winners.length > 1 || winners[0] !== id) blocked.set(id, null);
      }
    }

    // 4. 玉突き
    let changed = true;
    while (changed) {
      changed = false;
      for (const [id, cell] of want) {
        if (blocked.has(id)) continue;
        const other = occupant.get(keyOf(cell));
        if (other === undefined || other === id) continue;
        if (blocked.has(other)) {
          blocked.set(id, other);
          changed = true;
        }
      }
    }

    for (const [id, cell] of want) {
      const from = positions.get(id);
      if (!from) continue;
      if (blocked.has(id)) {
        const by = blocked.get(id) ?? null;
        blockedBy.set(id, by);
        stopped.add(id);
        log.push({ type: "blocked", player: id, at: from, wanted: cell, by, step });
        continue;
      }
      positions.set(id, cell);
      log.push({ type: "moved", player: id, from, to: cell, step });
      if (stopAfterEnter?.(id, cell)) {
        stopped.add(id);
        log.push({ type: "zoneStopped", player: id, at: cell, step });
      }
    }
  }
  return { log, blockedBy };
}
