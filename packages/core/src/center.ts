import { eliminateFallen } from "./battle.ts";
import { add, cellAt, inBounds, keyOf, manhattan, ORTHOGONAL, sameCell } from "./grid.ts";
import { fighters } from "./movement.ts";
import { floorAt, standingFloors } from "./outer.ts";
import { nextInt, type Rng, shuffled } from "./rng.ts";
import type {
  CenterMapDef,
  CenterMob,
  DropState,
  GameEvent,
  ItemKind,
  LandedBlock,
  RoundState,
  Rules,
  Stage,
  Vec,
} from "./types.ts";

/**
 * 箱の中（中央）に降ってくる物。
 * - 外周に人が残っている間: 片付けられた床のブロックと、床に残っていた中身が、ランダムなマスへ降ってくる
 * - 残っている全員が箱の中に入った後: 手前を除く3辺（左・右・奥）から、ブロックがそろって積もり、箱が埋まっていく
 * どちらも、落ちるマスは1サイクル前に決まる（影が出る）。
 */

/** ブロックが降ってくるのは、動く小節の最後の段 */
const STAGE: Stage = 3;

/** いちばん手前の列（y がいちばん大きい列）。ここには降ってこない */
function frontRow(map: CenterMapDef): number {
  return map.depth - 1;
}

/** 物も雑魚もないマスか */
function isBare(s: RoundState, cell: Vec): boolean {
  return (
    !s.items.some((item) => sameCell(item.pos, cell)) &&
    !s.mobs.some((mob) => sameCell(mob.pos, cell))
  );
}

/**
 * 最初から箱の中に置いておく豪華な箱を、ランダムな空きマスに置く。開始位置と、乗れないマスには置かない。
 * s は書き換える
 */
export function placeJackpots(s: RoundState, count: number, rng: Rng): void {
  if (count <= 0) return;
  const spots = new Set(s.map.startSpots.map(keyOf));
  const cells: Vec[] = [];
  for (let y = 0; y < s.map.depth; y++) {
    for (let x = 0; x < s.map.width; x++) {
      const cell = { x, y };
      if (!cellAt(s.map, cell).obstacle && !spots.has(keyOf(cell))) cells.push(cell);
    }
  }
  for (const pos of shuffled(rng, cells).slice(0, count)) s.items.push({ pos, kind: "jackpot" });
}

/** 外側から k 番目（いちばん外が0）の「コの字」のマス: 奥の列と、左右の列（手前の列まで） */
function ringCells(map: CenterMapDef, k: number): Vec[] {
  const right = map.width - 1 - k;
  if (right < k) return [];
  const cells: Vec[] = [];
  for (let x = k; x <= right; x++) cells.push({ x, y: k });
  for (let y = k + 1; y < map.depth; y++) {
    cells.push({ x: k, y });
    if (right !== k) cells.push({ x: right, y });
  }
  return cells.filter((cell) => inBounds(map, cell));
}

/**
 * 箱を埋めていくブロックが、次に積もるマス。
 * いちばん外側のコの字から。コの字がすべて乗れないマスになったら、1つ内側へ進む。
 * 内側の広さが、設定の下限より小さくなる所までは進まない（そのときは、空の一覧）
 */
function fillCells(s: RoundState, rules: Rules): Vec[] {
  const { minWidth, minDepth } = rules.config.center.fill;
  for (let k = 0; ; k++) {
    const inner = { width: s.map.width - 2 * (k + 1), depth: s.map.depth - (k + 1) };
    if (inner.width < minWidth || inner.depth < minDepth) return [];
    if (inner.width < 0 || inner.depth < 0) return [];
    const open = ringCells(s.map, k).filter((cell) => !cellAt(s.map, cell).obstacle);
    if (open.length > 0) return open;
  }
}

/**
 * 次のサイクルの終わりに降ってくるブロックと、落ちるマスを決める（影を出す）。s は書き換える。
 * - 外周に人が残っている間は、いま予告されている外周の床が、ランダムなマスへ降ってくる
 * - 残っている全員が箱の中に入った後は、箱を埋めていくブロックが、コの字のマスへ1段ずつ積もる
 */
export function planDrops(s: RoundState, rules: Rules, rng: Rng, events: GameEvent[]): void {
  const outside = s.players.some((p) => p.alive && p.place === "outer");
  s.drops = outside ? floorDrops(s, rng) : fillCells(s, rules).map((pos) => ({ pos, from: null }));
  if (s.drops.length === 0) return;
  events.push({
    type: "dropsWarned",
    drops: s.drops.map((drop) => ({ pos: { ...drop.pos }, from: drop.from })),
    stage: STAGE,
  });
}

/**
 * 予告されている外周の床が、落ちるマスを決める。
 * 落ちるマス: いちばん手前の列を除く、乗れるマスのうち、物も雑魚もない所。同じマスに2つは落ちない。
 * 落ちる場所が足りなければ、そのぶんは降ってこない
 */
function floorDrops(s: RoundState, rng: Rng): DropState[] {
  const sources = standingFloors(s.outer).filter((ref) => floorAt(s.outer, ref)?.tidy === "warned");
  if (sources.length === 0) return [];

  const cells: Vec[] = [];
  for (let y = 0; y < frontRow(s.map); y++) {
    for (let x = 0; x < s.map.width; x++) {
      const cell = { x, y };
      if (!cellAt(s.map, cell).obstacle && isBare(s, cell)) cells.push(cell);
    }
  }
  const picked = shuffled(rng, cells).slice(0, sources.length);
  return picked.flatMap((pos, index) => {
    const from = sources[index];
    return from ? [{ pos, from }] : [];
  });
}

/**
 * from にいちばん近い（上下左右で数える）、空いている乗れるマス。同じ近さのものを、すべて返す。
 * ブロックが落ちるマス（targets）・乗れないマス・人や雑魚のいるマスは除く。高さは問わない
 */
function nearestFree(s: RoundState, from: Vec, targets: ReadonlySet<string>): Vec[] {
  let best = Number.POSITIVE_INFINITY;
  let found: Vec[] = [];
  for (let y = 0; y < s.map.depth; y++) {
    for (let x = 0; x < s.map.width; x++) {
      const cell = { x, y };
      if (targets.has(keyOf(cell)) || cellAt(s.map, cell).obstacle) continue;
      if (s.mobs.some((mob) => sameCell(mob.pos, cell))) continue;
      if (fighters(s).some((p) => sameCell(p.pos, cell))) continue;
      const distance = manhattan(from, cell);
      if (distance < best) {
        best = distance;
        found = [cell];
      } else if (distance === best) {
        found.push(cell);
      }
    }
  }
  return found;
}

/** 片付けられた床に残っていた中身（誰も取らなかった物）。何もなければ null */
function contentOf(s: RoundState, drop: DropState, rules: Rules): ItemKind | CenterMob | null {
  if (!drop.from) return null;
  const floor = floorAt(s.outer, drop.from);
  if (!floor || floor.taken || floor.kind === "empty") return null;
  if (floor.kind !== "mob") return floor.kind;
  const tier = floor.tier ?? "weak";
  const hp = rules.content.mobs[tier].hp;
  return { id: `mob:${keyOf(drop.from)}`, pos: { ...drop.pos }, tier, hp, maxHp: hp };
}

/**
 * 予告されていたブロックを、箱の中へ落とす。s は書き換える。
 * - 落ちたマスは1段高くなる。高さの上限のマスに落ちると、乗れないマスになる。
 *   箱を埋めていくブロックは、上限に届いたときにも、乗れないマスにする（整然と並んだ壁になる）
 * - 乗れないマスになったら、そこにあった物・雑魚は、なくなる
 * - 片付けられた床に残っていた中身（物・雑魚）は、落ちたマスに置かれる。乗れないマスになった場合は、なくなる
 * - 人のいるマスに落ちると、その人は体力を失い、隣のマスへ押し出される。
 *   押し出される先は、もともといたマスの高さ以下の、空いているマス（このとき別のブロックが落ちるマスは除く）。
 *   2つ以上あれば乱数で決める。1つもなければ、その場に残って、ブロックの上に乗る。
 *   箱を埋めていくブロックだけは、隣に行ける先がなくても、いちばん近い空きマスへ押し出す
 *   （高さの上限だった場合は、マスはそのまま。雑魚は置かれない）
 */
export function landDrops(s: RoundState, rules: Rules, rng: Rng, events: GameEvent[]): void {
  const landing = s.drops;
  s.drops = [];
  if (landing.length === 0) return;
  const { maxHeight, blockDamage } = rules.config.center;
  const targets = new Set(landing.map((drop) => keyOf(drop.pos)));
  const blocks: LandedBlock[] = [];
  const crushes: GameEvent[] = [];

  for (const drop of landing) {
    const cell = cellAt(s.map, drop.pos);
    if (cell.obstacle) continue;
    const before = cell.height;
    const full = before >= maxHeight;

    const victim = fighters(s).find((p) => sameCell(p.pos, drop.pos));
    let stuck = false;
    if (victim) {
      const exits = ORTHOGONAL.map((direction) => add(drop.pos, direction)).filter((to) => {
        if (!inBounds(s.map, to) || targets.has(keyOf(to))) return false;
        const next = cellAt(s.map, to);
        if (next.obstacle || next.height > before) return false;
        if (s.mobs.some((mob) => sameCell(mob.pos, to))) return false;
        return !fighters(s).some((p) => sameCell(p.pos, to));
      });
      // 箱を埋めていくブロックは、隣に行ける先がなければ、いちばん近い空きマスへ押し出す
      // （コの字の角などで、壁の上に取り残されないように）
      const choices =
        exits.length === 0 && drop.from === null ? nearestFree(s, drop.pos, targets) : exits;
      const to = choices.length > 1 ? choices[nextInt(rng, choices.length)] : choices[0];
      const hpBefore = victim.hp;
      victim.hp = Math.max(0, victim.hp - blockDamage);
      if (to) victim.pos = to;
      else stuck = true;
      crushes.push({
        type: "crushed",
        player: victim.id,
        from: { ...drop.pos },
        to: { ...victim.pos },
        amount: hpBefore - victim.hp,
        hpAfter: victim.hp,
        stage: STAGE,
      });
    }

    const filling = drop.from === null;
    if (!full) cell.height += 1;
    if (!stuck && (full || (filling && cell.height >= maxHeight))) {
      cell.obstacle = true;
      s.items = s.items.filter((item) => !sameCell(item.pos, drop.pos));
      s.mobs = s.mobs.filter((mob) => !sameCell(mob.pos, drop.pos));
    }

    // 乗れないマスになったら、中身はなくなる。人が残ったマスには、雑魚は置かれない
    const content = cell.obstacle ? null : contentOf(s, drop, rules);
    const item = typeof content === "string" ? content : null;
    const mob = content !== null && typeof content !== "string" && !stuck ? content : null;
    if (item) s.items.push({ pos: { ...drop.pos }, kind: item });
    if (mob) s.mobs.push(mob);
    blocks.push({
      pos: { ...drop.pos },
      from: drop.from,
      height: cell.height,
      obstacle: cell.obstacle,
      item,
      mob: mob ? { ...mob, pos: { ...mob.pos } } : null,
    });
  }

  if (blocks.length > 0) events.push({ type: "blocksLanded", blocks, stage: STAGE });
  events.push(...crushes);
  eliminateFallen(s, new Map(), STAGE, events);
}
