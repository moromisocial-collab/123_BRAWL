import { applyReward, gainXp } from "./growth.ts";
import { characterOf } from "./movement.ts";
import { nextFloat, nextInt, type Rng, shuffled } from "./rng.ts";
import type {
  BoxRect,
  Choice,
  Choices,
  FloorKind,
  FloorRef,
  FloorState,
  GameEvent,
  MobTier,
  OuterChoice,
  OuterConfig,
  OuterState,
  PlayerState,
  RoundState,
  Rules,
  Stage,
} from "./types.ts";

/**
 * 外周（散らかったおもちゃの場）。床が升目に並び、真ん中に「お片付け箱」がある。
 * 床はランダムに片付けられていき、立っていた人は箱（中央）へ放り込まれる。
 */

/** 外周の動く小節の中の段。この順に解決する */
const STAGE = { go: 0, clash: 1, event: 2, gain: 3 } as const satisfies Record<string, Stage>;

/** 割り振りと抽選で、同点のときに先にする順 */
const FLOOR_ORDER = ["mob", "box", "heal"] as const;
const TIER_ORDER: readonly MobTier[] = ["weak", "mid", "strong"];

/** 上下左右 */
const SIDES: readonly FloorRef[] = [
  { x: 0, y: -1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
  { x: -1, y: 0 },
];

/** 外周で選べる動き（床へ入る、とどまる、箱へ飛び込む） */
export type OuterStep = Extract<OuterChoice, { kind: "go" | "stay" | "enter" }>;

// ───────── 位置 ─────────

export function sameFloor(a: FloorRef, b: FloorRef): boolean {
  return a.x === b.x && a.y === b.y;
}

export function floorIndex(outer: OuterState, ref: FloorRef): number {
  return ref.y * outer.width + ref.x;
}

function inField(outer: OuterState, ref: FloorRef): boolean {
  return ref.x >= 0 && ref.y >= 0 && ref.x < outer.width && ref.y < outer.depth;
}

/** その位置の床。場の外なら null（箱のマスと、片付けられた所は、tidy が gone の床として返る） */
export function floorAt(outer: OuterState, ref: FloorRef): FloorState | null {
  if (!inField(outer, ref)) return null;
  return outer.floors[floorIndex(outer, ref)] ?? null;
}

/** 入れる床か（場の中にあって、まだ片付けられていない） */
function standsAt(outer: OuterState, ref: FloorRef): boolean {
  const floor = floorAt(outer, ref);
  return floor !== null && floor.tidy !== "gone";
}

/** 床から床への歩数（上下左右で数える） */
export function floorDistance(a: FloorRef, b: FloorRef): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

/** お片付け箱までのマスの数（上下左右で数える。箱に隣り合う床が1） */
export function boxDistance(box: BoxRect, ref: FloorRef): number {
  const dx = Math.max(box.x - ref.x, 0, ref.x - (box.x + box.width - 1));
  const dy = Math.max(box.y - ref.y, 0, ref.y - (box.y + box.depth - 1));
  return dx + dy;
}

/** その床から箱へ入るとき（飛び込む・放り込まれる）に失う体力。遠いほど多い */
export function throwInDamage(config: OuterConfig, distance: number): number {
  const { freeSteps, stepsPerDamage } = config.throwIn;
  if (distance <= freeSteps || stepsPerDamage <= 0) return 0;
  return Math.ceil((distance - freeSteps) / stepsPerDamage);
}

/** 残っている床の位置（左上から順） */
export function standingFloors(outer: OuterState): FloorRef[] {
  const refs: FloorRef[] = [];
  for (let y = 0; y < outer.depth; y++) {
    for (let x = 0; x < outer.width; x++) {
      if (outer.floors[y * outer.width + x]?.tidy !== "gone") refs.push({ x, y });
    }
  }
  return refs;
}

// ───────── 生成 ─────────

/** count 個を、重みの比で種類に割り振る（端数は、余りが大きい順に切り上げる） */
function apportion<K extends string>(
  count: number,
  weights: Record<K, number>,
  order: readonly K[],
): K[] {
  const total = order.reduce((sum, key) => sum + Math.max(0, weights[key]), 0);
  if (total <= 0) return Array<K>(count).fill(order[0] as K);
  const shares = order.map((key) => {
    const exact = (count * Math.max(0, weights[key])) / total;
    return { key, whole: Math.floor(exact), rest: exact - Math.floor(exact) };
  });
  let left = count - shares.reduce((sum, share) => sum + share.whole, 0);
  for (const share of [...shares].sort((a, b) => b.rest - a.rest)) {
    if (left <= 0) break;
    share.whole += 1;
    left -= 1;
  }
  return shares.flatMap((share) => Array<K>(share.whole).fill(share.key));
}

/** 重みに比例した確率で1つ選ぶ */
function pickWeighted<K extends string>(
  rng: Rng,
  weights: Record<K, number>,
  order: readonly K[],
): K {
  const total = order.reduce((sum, key) => sum + Math.max(0, weights[key]), 0);
  let roll = nextFloat(rng) * total;
  for (const key of order) {
    roll -= Math.max(0, weights[key]);
    if (roll < 0) return key;
  }
  return order[order.length - 1] as K;
}

/** 外周がない状態（全員が箱の中から始まる） */
export function noOuter(): OuterState {
  return {
    width: 0,
    depth: 0,
    box: { x: 0, y: 0, width: 0, depth: 0 },
    floors: [],
    clearedAt: 0,
  };
}

/**
 * 外周を作る。場の真ん中にお片付け箱を置き、残りのマスに、床の種類を配分どおりに割り振って並べる。
 * 箱から遠い床ほど、強いモンスターが出やすい。豪華な箱は、箱から遠い側の半分に置く。
 */
export function createOuter(config: OuterConfig, rng: Rng): OuterState {
  const { width, depth } = config;
  if (width <= 0 || depth <= 0) return noOuter();
  const box: BoxRect = {
    x: Math.floor((width - config.boxWidth) / 2),
    y: Math.floor((depth - config.boxDepth) / 2),
    width: config.boxWidth,
    depth: config.boxDepth,
  };
  const outer: OuterState = { width, depth, box, floors: [], clearedAt: null };
  const spots: FloorRef[] = [];
  for (let y = 0; y < depth; y++) {
    for (let x = 0; x < width; x++) {
      const inBox = boxDistance(box, { x, y }) === 0;
      outer.floors.push({ kind: "empty", tier: null, taken: true, tidy: "gone" });
      if (!inBox) spots.push({ x, y });
    }
  }
  const far = Math.max(1, ...spots.map((ref) => boxDistance(box, ref)));
  const kinds: FloorKind[] = shuffled(
    rng,
    apportion(spots.length, config.floorWeights, FLOOR_ORDER),
  );
  spots.forEach((ref, index) => {
    const kind = kinds[index] ?? "mob";
    // 箱のすぐそば（距離1）を0、いちばん遠い所を1として、雑魚の強さの重みを直線でつなぐ
    const away = far > 1 ? (boxDistance(box, ref) - 1) / (far - 1) : 1;
    const weights = {} as Record<MobTier, number>;
    for (const tier of TIER_ORDER) {
      const near = config.mobWeights.near[tier];
      weights[tier] = near + (config.mobWeights.far[tier] - near) * away;
    }
    const tier = kind === "mob" ? pickWeighted(rng, weights, TIER_ORDER) : null;
    outer.floors[floorIndex(outer, ref)] = { kind, tier, taken: false, tidy: "standing" };
  });

  // 豪華な箱は、箱から遠い側の半分に置く（遠いほど、箱へ入るときに体力を失う）
  const prized = shuffled(
    rng,
    spots.filter((ref) => boxDistance(box, ref) * 2 > far),
  );
  for (const ref of prized.slice(0, config.jackpots)) {
    outer.floors[floorIndex(outer, ref)] = {
      kind: "jackpot",
      tier: null,
      taken: false,
      tidy: "standing",
    };
  }
  return outer;
}

// ───────── 選べる動き ─────────

/**
 * いま選べる動き。
 * まだどの床にも入っていない人: 残っている床のどれか（部屋が暗くて、何が乗っているかは見えない）。
 * 床にいる人: 上下左右の隣の床（片付けられた所と箱のマスを除く）、とどまる、箱へ飛び込む。
 */
export function outerSteps(state: RoundState, player: PlayerState): OuterStep[] {
  const { outer } = state;
  const here = player.floor;
  if (!here) {
    return standingFloors(outer).map((ref) => ({ kind: "go", x: ref.x, y: ref.y }));
  }
  const steps: OuterStep[] = [];
  for (const side of SIDES) {
    const next = { x: here.x + side.x, y: here.y + side.y };
    if (standsAt(outer, next)) steps.push({ kind: "go", ...next });
  }
  steps.push({ kind: "stay" }, { kind: "enter" });
  return steps;
}

/** 選択を読み取る。選べる動きに含まれていなければ undefined */
function readStep(choice: Choice | undefined, steps: readonly OuterStep[]): OuterStep | undefined {
  if (typeof choice !== "object" || choice === null) return undefined;
  const raw = choice as { kind?: unknown; x?: unknown; y?: unknown };
  if (raw.kind === "enter" || raw.kind === "stay") return steps.find((s) => s.kind === raw.kind);
  if (raw.kind !== "go") return undefined;
  return steps.find((s) => s.kind === "go" && s.x === raw.x && s.y === raw.y);
}

// ───────── お片付けの時期 ─────────

/** 残りの床がすべて片付けられるまでのサイクル数（1 = これから解決するサイクルの終わり）。決まっていなければ null */
export function outerClearsIn(state: RoundState, rules: Rules): number | null {
  if (state.outer.clearedAt !== null) return null;
  const last = rules.config.outer.tidy.lastCycle;
  return last > 0 ? Math.max(1, last - state.cycle) : null;
}

// ───────── 床の出来事 ─────────

/** 報酬そのものは出来事の段、経験値とレベルは成果の段に見せる */
const REWARD_STAGES = { reward: STAGE.event, gain: STAGE.gain } as const;

/** 床の出来事を起こす（床を取った1人にだけ起きる） */
function floorEvent(
  player: PlayerState,
  floor: FloorState,
  rules: Rules,
  rng: Rng,
  events: GameEvent[],
): void {
  const { rewards, mobs } = rules.content;
  switch (floor.kind) {
    case "mob": {
      const tier = floor.tier ?? "weak";
      const mob = mobs[tier];
      const before = player.hp;
      // 外周では、体力は1未満にならない
      player.hp = Math.max(1, player.hp - mob.damage);
      events.push({
        type: "mobFought",
        player: player.id,
        tier,
        amount: before - player.hp,
        hpAfter: player.hp,
        stage: STAGE.event,
      });
      gainXp(player, mob.xp, STAGE.gain, rules, events);
      return;
    }
    case "heal":
      applyReward(
        player,
        { kind: "heal", amount: rules.config.outer.healAmount },
        "heal",
        REWARD_STAGES,
        rules,
        events,
      );
      return;
    case "box":
    case "jackpot": {
      // 箱を開けると、いくつか提示される（選ぶのは次のサイクル）。パッシブ「提示されるものが多い」のぶんを足す
      const passive = characterOf(rules, player).passive;
      const extra = passive?.kind === "extraOffer" ? passive.extra : 0;
      // 豪華な箱は、良い物（レア用の報酬）を先に並べる
      const pool =
        floor.kind === "jackpot"
          ? [...shuffled(rng, rewards.rare), ...shuffled(rng, rewards.common)]
          : shuffled(rng, rewards.common);
      const options = pool.slice(0, rules.config.outer.offerCount + extra);
      if (options.length === 0) return;
      player.offer = options.map((option) => ({ ...option }));
      events.push({ type: "offered", player: player.id, options, stage: STAGE.event });
      return;
    }
    case "empty":
      return;
  }
}

// ───────── 解決 ─────────

/**
 * 外周を1サイクルぶん解決する。s は書き換える。
 * 提示されたものを選ぶ番の人は、それを取る（動かない）。それ以外の人は、床へ入る・とどまる・箱へ飛び込む。
 * 選択がない・選べない動きを選んだ人は、とどまる（まだどの床にも入っていない人は、ランダムな床へ入る）。
 * 戻り値は、箱へ飛び込んだ人。
 */
export function runOuter(
  s: RoundState,
  choices: Choices<Choice>,
  rules: Rules,
  rng: Rng,
  events: GameEvent[],
): PlayerState[] {
  const jumpers: PlayerState[] = [];
  /** このサイクルに入ってきた人（床ごと） */
  const arrivals = new Map<number, PlayerState[]>();

  for (const player of s.players) {
    if (!player.alive || player.place !== "outer") continue;

    if (player.offer) {
      const raw = choices[player.id] as { kind?: unknown; index?: unknown } | undefined;
      const index = raw?.kind === "pick" && Number.isInteger(raw.index) ? Number(raw.index) : -1;
      const reward = player.offer[index];
      player.offer = null;
      if (reward) applyReward(player, reward, "card", REWARD_STAGES, rules, events);
      else events.push({ type: "passed", player: player.id, stage: STAGE.event });
      continue;
    }

    const steps = outerSteps(s, player);
    const from = player.floor;
    const fallback = from
      ? steps.find((step) => step.kind === "stay")
      : steps[nextInt(rng, steps.length)];
    const step = readStep(choices[player.id], steps) ?? fallback;
    if (!step || step.kind === "stay") continue;
    if (step.kind === "enter") {
      if (!from) continue;
      events.push({ type: "jumpedIn", player: player.id, from, stage: STAGE.go });
      jumpers.push(player);
      continue;
    }
    const to = { x: step.x, y: step.y };
    const floor = floorAt(s.outer, to);
    if (!floor) continue;
    player.floor = to;
    events.push({
      type: "floorEntered",
      player: player.id,
      from,
      to,
      floor: { ...floor },
      stage: STAGE.go,
    });
    const index = floorIndex(s.outer, to);
    const group = arrivals.get(index);
    if (group) group.push(player);
    else arrivals.set(index, [player]);
  }

  for (const [index, group] of arrivals) {
    const floor = s.outer.floors[index];
    if (!floor) continue;
    let winner: PlayerState | undefined = group[0];
    if (group.length > 1) {
      // 鉢合わせ: 互いに体力を失い、残り体力がいちばん多い1人だけが出来事を得る
      const before = new Map(group.map((p) => [p.id, p.hp] as const));
      for (const player of group) {
        player.hp = Math.max(1, player.hp - rules.config.outer.clashDamage);
      }
      const best = Math.max(...group.map((p) => p.hp));
      const top = group.filter((p) => p.hp === best);
      winner = top.length === 1 ? top[0] : undefined;
      for (const player of group) {
        events.push({
          type: "clashed",
          player: player.id,
          with: group.filter((p) => p !== player).map((p) => p.id),
          amount: (before.get(player.id) ?? player.hp) - player.hp,
          hpAfter: player.hp,
          won: player === winner && !floor.taken,
          stage: STAGE.clash,
        });
      }
    }
    if (floor.taken) continue;
    // 取り合って誰も得られなかった場合も、出来事はなくなる
    floor.taken = true;
    if (winner) floorEvent(winner, floor, rules, rng, events);
  }

  return jumpers;
}

/**
 * 箱へ入る人に、遠さに応じた体力を失わせる（外周では、体力は1未満にならない）。
 * tidied は、立っていた床が片付けられて放り込まれたか。提示されていたものは失う。
 */
export function throwIn(
  s: RoundState,
  player: PlayerState,
  tidied: boolean,
  rules: Rules,
  events: GameEvent[],
): void {
  const from = player.floor;
  if (!from) return;
  const distance = boxDistance(s.outer.box, from);
  const before = player.hp;
  player.hp = Math.max(1, player.hp - throwInDamage(rules.config.outer, distance));
  player.offer = null;
  events.push({
    type: "thrownIn",
    player: player.id,
    from,
    distance,
    tidied,
    amount: before - player.hp,
    hpAfter: player.hp,
    stage: STAGE.gain,
  });
}

/**
 * お片付けを1サイクルぶん進める。s は書き換える。cycle は、これから終わるサイクル（1始まり）。
 * 予告されていた床を片付け、次に片付ける床をランダムに予告する。
 * 戻り値は、片付けられた床に立っていて、箱へ放り込まれる人（体力はここで失う）。
 */
export function runTidy(
  s: RoundState,
  cycle: number,
  rules: Rules,
  rng: Rng,
  events: GameEvent[],
): PlayerState[] {
  const { outer } = s;
  if (outer.clearedAt !== null) return [];
  const { first, growth, lastCycle } = rules.config.outer.tidy;
  const ending = lastCycle > 0 && cycle >= lastCycle;

  // 予告されていた床（最後のサイクルなら、残りすべて）を片付ける
  const tidied = standingFloors(outer).filter(
    (ref) => ending || floorAt(outer, ref)?.tidy === "warned",
  );
  for (const ref of tidied) {
    const floor = floorAt(outer, ref);
    if (floor) floor.tidy = "gone";
  }
  if (tidied.length > 0) events.push({ type: "floorsTidied", floors: tidied, stage: STAGE.gain });

  const thrown: PlayerState[] = [];
  for (const player of s.players) {
    if (!player.alive || player.place !== "outer" || !player.floor) continue;
    if (standsAt(outer, player.floor)) continue;
    throwIn(s, player, true, rules, events);
    thrown.push(player);
  }

  const left = standingFloors(outer);
  if (left.length === 0) {
    outer.clearedAt = cycle;
    // まだどの床にも入っていなかった人も、箱へ入る
    for (const player of s.players) {
      if (player.alive && player.place === "outer" && !thrown.includes(player)) thrown.push(player);
    }
    return thrown;
  }

  // 次のサイクルの終わりに片付ける床を、予告する。最後の1つ前のサイクルなら、残りすべて
  const count =
    lastCycle > 0 && cycle + 1 >= lastCycle ? left.length : first + growth * (cycle - 1);
  const warned = shuffled(rng, left).slice(0, Math.max(0, count));
  // 予告の順は、左上から（イベントの中身を、乱数の並びに左右されない形にする）
  warned.sort((a, b) => a.y - b.y || a.x - b.x);
  for (const ref of warned) {
    const floor = floorAt(outer, ref);
    if (floor) floor.tidy = "warned";
  }
  if (warned.length > 0) events.push({ type: "floorsWarned", floors: warned, stage: STAGE.gain });
  return thrown;
}
