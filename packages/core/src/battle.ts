import { availability, castContext, computeCells, hasEffect, needsTarget } from "./actions.ts";
import {
  add,
  canEnterTerrain,
  inBounds,
  keyOf,
  manhattan,
  orthogonalDirection,
  sameCell,
} from "./grid.ts";
import { applyReward, gainXp } from "./growth.ts";
import {
  characterOf,
  fighters,
  type Mover,
  pathToward,
  reachCells,
  runSteps,
  solidKeys,
  zoneCells,
} from "./movement.ts";
import { nextInt, type Rng } from "./rng.ts";
import type {
  CenterMob,
  Choice,
  Choices,
  GameEvent,
  PlayerId,
  PlayerState,
  RoundState,
  Rules,
  SkillDef,
  SkillSlot,
  Stage,
  Vec,
} from "./types.ts";

/** 動く小節の中の段。この順に解決する */
const STAGE = { stance: 0, first: 1, move: 2, attack: 3 } as const satisfies Record<string, Stage>;

function isVec(value: unknown): value is Vec {
  if (typeof value !== "object" || value === null) return false;
  const v = value as { x?: unknown; y?: unknown };
  return Number.isInteger(v.x) && Number.isInteger(v.y);
}

/** 処理順: 重い人から。同じ重さなら席順 */
export function byWeight(rules: Rules, players: PlayerState[]): PlayerState[] {
  return [...players].sort(
    (a, b) => characterOf(rules, b).weight - characterOf(rules, a).weight || a.seat - b.seat,
  );
}

// ───────── 選択の読み取り ─────────

/** 1人ぶんの行動を、解決しやすい形にしたもの */
type Action =
  | { kind: "stance" }
  | { kind: "move"; to: Vec }
  | { kind: "skill"; slot: SkillSlot; skill: SkillDef; target: Vec | null };

interface Actor {
  player: PlayerState;
  action: Action;
}

type Caster = { player: PlayerState; slot: SkillSlot; skill: SkillDef; target: Vec | null };

const STANCE: Action = { kind: "stance" };

/**
 * 選択を読み取る。選択がない・形がおかしい・使えない技を選んだ場合は「構え」にする。
 * 届くかどうかは、解決の瞬間に判定する。
 */
function readAction(
  state: RoundState,
  player: PlayerState,
  choice: Choice | undefined,
  rules: Rules,
): Action {
  if (typeof choice !== "object" || choice === null) return STANCE;
  const raw = choice as { kind?: unknown; to?: unknown; target?: unknown; skill?: unknown };

  if (raw.kind === "move") {
    return isVec(raw.to) && inBounds(state.map, raw.to)
      ? { kind: "move", to: { x: raw.to.x, y: raw.to.y } }
      : STANCE;
  }

  let slot: SkillSlot;
  if (raw.kind === "attack") slot = "normal";
  else if (raw.kind === "skill" && (raw.skill === "skill1" || raw.skill === "skill2")) {
    slot = raw.skill;
  } else return STANCE;

  if (availability(player, slot, rules) !== "ok") return STANCE;
  const skill = characterOf(rules, player).skills[slot];
  if (!needsTarget(skill)) return { kind: "skill", slot, skill, target: null };
  if (!isVec(raw.target)) return STANCE;
  return { kind: "skill", slot, skill, target: { x: raw.target.x, y: raw.target.y } };
}

// ───────── 解決の部品 ─────────

interface Hit {
  target: PlayerId;
  by: PlayerId;
  amount: number;
}

/** 箱の中の雑魚に当たった攻撃 */
interface MobHit {
  mob: string;
  by: PlayerId;
  amount: number;
}

/** 1つの段で当たった攻撃（キャラへと、雑魚へ） */
interface Hits {
  players: Hit[];
  mobs: MobHit[];
}

/** 押す・引き寄せるで1マス動かす。動けなければ false（キャラや雑魚のいるマスへは入れない） */
function forcedStep(state: RoundState, victim: PlayerState, direction: Vec, rules: Rules): boolean {
  const next = add(victim.pos, direction);
  const climb = rules.config.battle.forcedMoveMaxClimb;
  if (!canEnterTerrain(state.map, victim.pos, next, climb)) return false;
  if (solidKeys(state).has(keyOf(next))) return false;
  victim.pos = next;
  return true;
}

/** パッシブ「体力が減ると、与えるダメージが増える」の上乗せ。いまの体力で決まる */
function rageBonus(player: PlayerState, rules: Rules): number {
  const passive = characterOf(rules, player).passive;
  if (passive?.kind !== "rage") return 0;
  return player.hp * 100 <= player.maxHp * passive.hpPercent ? passive.bonus : 0;
}

/** 体力を回復する（最大体力まで）。増えたときだけ記録する */
function heal(player: PlayerState, amount: number, stage: Stage, events: GameEvent[]): void {
  const gain = Math.min(amount, player.maxHp - player.hp);
  if (gain <= 0) return;
  player.hp += gain;
  events.push({ type: "healed", player: player.id, amount: gain, hpAfter: player.hp, stage });
}

/** 技を出す人が、体力を払う（selfCost）。体力は1より下がらない */
function payCosts(casters: Caster[], stage: Stage, events: GameEvent[]): void {
  for (const { player, skill } of casters) {
    for (const effect of skill.effects) {
      if (effect.kind !== "selfCost") continue;
      const paid = Math.min(effect.amount, player.hp - 1);
      if (paid <= 0) continue;
      player.hp -= paid;
      events.push({
        type: "damage",
        player: player.id,
        by: player.id,
        amount: paid,
        hpAfter: player.hp,
        guarded: false,
        stage,
      });
    }
  }
}

/** 技を出した人が、自分を回復する（heal）。その段の攻撃を受けた後に効く。倒れていたら効かない */
function healCasters(casters: Caster[], stage: Stage, events: GameEvent[]): void {
  for (const { player, skill } of casters) {
    if (!player.alive) continue;
    for (const effect of skill.effects) {
      if (effect.kind === "heal") heal(player, effect.amount, stage, events);
    }
  }
}

/**
 * 雑魚へのダメージをまとめて当てる。体力が尽きた雑魚は倒れ、とどめを当てた人が経験値を得る
 * （同じ段に重なれば、当てた全員）。bonus は、攻撃する人ごとのダメージの上乗せ
 */
function applyMobHits(
  state: RoundState,
  hits: MobHit[],
  bonus: ReadonlyMap<PlayerId, number>,
  stage: Stage,
  rules: Rules,
  events: GameEvent[],
): void {
  const killers = new Map<string, PlayerId[]>();
  for (const hit of hits) {
    const mob = state.mobs.find((m) => m.id === hit.mob);
    const amount = hit.amount + (bonus.get(hit.by) ?? 0);
    if (!mob || amount <= 0) continue;
    // その段が始まったときに生きていた雑魚には、倒れた後の攻撃も当たる（とどめが重なる）
    mob.hp = Math.max(0, mob.hp - amount);
    events.push({ type: "mobHit", mob: mob.id, by: hit.by, amount, hpAfter: mob.hp, stage });
    const list = killers.get(mob.id) ?? [];
    if (!list.includes(hit.by)) list.push(hit.by);
    killers.set(mob.id, list);
  }
  const fallen = state.mobs.filter((mob) => mob.hp <= 0);
  if (fallen.length === 0) return;
  state.mobs = state.mobs.filter((mob) => mob.hp > 0);
  for (const mob of fallen) {
    const by = killers.get(mob.id) ?? [];
    events.push({ type: "mobDefeated", mob: mob.id, by, stage });
    for (const id of by) {
      const killer = state.players.find((p) => p.id === id);
      if (killer?.alive) gainXp(killer, rules.content.mobs[mob.tier].xp, stage, rules, events);
    }
  }
}

/**
 * ダメージをまとめて当てる。攻撃を受けた人の溜めは解ける。同じ段の中は同時（相打ちあり）。
 * 「与えるダメージが増える」パッシブは、この段が始まる時点の体力で決める。
 */
function applyHits(
  state: RoundState,
  all: Hits,
  guarding: Set<PlayerId>,
  stage: Stage,
  rules: Rules,
  events: GameEvent[],
): void {
  const hits = all.players;
  const percent = rules.config.battle.guardDamagePercent;
  const attackers = new Map<PlayerId, PlayerId[]>();
  const bonus = new Map<PlayerId, number>();
  for (const hit of [...hits, ...all.mobs]) {
    if (bonus.has(hit.by)) continue;
    const attacker = state.players.find((p) => p.id === hit.by);
    bonus.set(hit.by, attacker ? rageBonus(attacker, rules) : 0);
  }
  for (const hit of hits) {
    const target = state.players.find((p) => p.id === hit.target);
    if (!target?.alive || hit.amount <= 0) continue;
    const guarded = guarding.has(target.id);
    const raw = hit.amount + (bonus.get(hit.by) ?? 0);
    const amount = guarded ? Math.ceil((raw * percent) / 100) : raw;
    target.hp = Math.max(0, target.hp - amount);
    events.push({
      type: "damage",
      player: target.id,
      by: hit.by,
      amount,
      hpAfter: target.hp,
      guarded,
      stage,
    });
    if (target.charged) {
      target.charged = false;
      events.push({ type: "chargeLost", player: target.id, stage });
    }
    const list = attackers.get(target.id) ?? [];
    if (!list.includes(hit.by)) list.push(hit.by);
    attackers.set(target.id, list);
  }
  eliminateFallen(state, attackers, stage, events);
  applyMobHits(state, all.mobs, bonus, stage, rules, events);
}

/** 体力が尽きた人を脱落させる。同時に倒れた人は同じ順位になる */
export function eliminateFallen(
  state: RoundState,
  attackers: ReadonlyMap<PlayerId, PlayerId[]>,
  stage: Stage,
  events: GameEvent[],
): void {
  const fallen = fighters(state).filter((p) => p.hp <= 0);
  if (fallen.length === 0) return;
  for (const player of fallen) {
    player.alive = false;
    player.charged = false;
    events.push({
      type: "eliminated",
      player: player.id,
      by: attackers.get(player.id) ?? [],
      stage,
    });
  }
  state.eliminations.push(fallen.map((p) => p.id));
}

/** 技で当たる相手（キャラと雑魚）を調べて、技を出したことを記録する */
function strike(
  state: RoundState,
  caster: Caster,
  stage: Stage,
  rules: Rules,
  events: GameEvent[],
): { victims: PlayerState[]; mobs: CenterMob[] } {
  const ctx = castContext(state, caster.player.id, rules, true);
  const cells = computeCells(caster.skill, ctx, caster.target) ?? [];
  const victims = fighters(state).filter(
    (p) => p.id !== caster.player.id && cells.some((c) => sameCell(c, p.pos)),
  );
  const mobs = state.mobs.filter((mob) => cells.some((c) => sameCell(c, mob.pos)));
  events.push({
    type: "action",
    player: caster.player.id,
    action: caster.slot,
    target: caster.target,
    cells,
    // 自分だけに効く技は、空振りにならない
    hit: victims.length > 0 || mobs.length > 0 || caster.skill.area === "self",
    stage,
  });
  return { victims, mobs };
}

/**
 * 箱の中に置いてある物を拾う。動きが止まったマスに物があれば、行動を使わずに拾える。
 * 回復 = 外周の回復の床と同じ量 / 箱・豪華な箱 = 報酬が1つ、ランダムで出る（豪華な箱は、良い物から）
 */
function pickUp(
  state: RoundState,
  stage: Stage,
  rules: Rules,
  rng: Rng,
  events: GameEvent[],
): void {
  if (state.items.length === 0) return;
  const { rewards } = rules.content;
  for (const player of byWeight(rules, fighters(state))) {
    const index = state.items.findIndex((item) => sameCell(item.pos, player.pos));
    const item = state.items[index];
    if (!item) continue;
    state.items.splice(index, 1);
    events.push({ type: "pickedUp", player: player.id, pos: item.pos, kind: item.kind, stage });
    if (item.kind === "heal") {
      heal(player, rules.config.outer.healAmount, stage, events);
      continue;
    }
    const best = item.kind === "jackpot" ? rewards.rare : rewards.common;
    const pool = best.length > 0 ? best : rewards.common;
    const reward = pool[nextInt(rng, pool.length)];
    if (reward) applyReward(player, reward, "card", { reward: stage, gain: stage }, rules, events);
  }
}

/** 周囲に当たる技の「押す」。当たった相手を、技を出した人から遠ざかる向きへ押す */
function pushAway(
  state: RoundState,
  pushes: { caster: Caster; victims: PlayerState[] }[],
  stage: Stage,
  rules: Rules,
  events: GameEvent[],
): void {
  let order = 0;
  for (const { caster, victims } of pushes) {
    for (const effect of caster.skill.effects) {
      if (effect.kind !== "push") continue;
      for (const victim of victims) {
        if (!victim.alive) continue;
        const direction = orthogonalDirection(caster.player.pos, victim.pos);
        if (!direction) continue;
        for (let i = 0; i < effect.distance; i++) {
          const from = victim.pos;
          if (!forcedStep(state, victim, direction, rules)) break;
          events.push({
            type: "displaced",
            player: victim.id,
            from,
            to: victim.pos,
            cause: "push",
            by: caster.player.id,
            stage,
            step: order++,
          });
        }
      }
    }
  }
}

/**
 * パッシブ「近くにいる相手が、サイクルの終わりに体力を失う」。
 * 攻撃ではないので、防御では減らず、溜めも解けない。全員ぶんを同時に当てる
 */
function runAuras(state: RoundState, stage: Stage, rules: Rules, events: GameEvent[]): void {
  const losses: Hit[] = [];
  for (const source of byWeight(rules, fighters(state))) {
    const passive = characterOf(rules, source).passive;
    if (passive?.kind !== "aura") continue;
    for (const other of fighters(state)) {
      if (other.id === source.id || manhattan(other.pos, source.pos) > passive.range) continue;
      losses.push({ target: other.id, by: source.id, amount: passive.amount });
    }
  }
  const attackers = new Map<PlayerId, PlayerId[]>();
  for (const loss of losses) {
    const target = state.players.find((p) => p.id === loss.target);
    if (!target || loss.amount <= 0) continue;
    target.hp = Math.max(0, target.hp - loss.amount);
    events.push({
      type: "damage",
      player: target.id,
      by: loss.by,
      amount: loss.amount,
      hpAfter: target.hp,
      guarded: false,
      stage,
    });
    attackers.set(target.id, [...(attackers.get(target.id) ?? []), loss.by]);
  }
  eliminateFallen(state, attackers, stage, events);
}

/**
 * 段1: 先制の技。相手が動く前の位置に当たる。
 * 引き寄せ・足止めを受けた人は、このサイクルの移動ができなくなる（rooted に入れる）。
 */
function runFirstStage(
  state: RoundState,
  casters: Caster[],
  rooted: Set<PlayerId>,
  rules: Rules,
  events: GameEvent[],
): Hits {
  const stage = STAGE.first;
  const hits: Hit[] = [];
  const mobHits: MobHit[] = [];
  let order = 0;
  for (const caster of casters) {
    const { victims, mobs } = strike(state, caster, stage, rules, events);
    // 雑魚にはダメージだけが入る（引き寄せ・足止めは効かない）
    for (const mob of mobs) {
      mobHits.push({ mob: mob.id, by: caster.player.id, amount: caster.skill.power });
    }
    for (const victim of victims) {
      hits.push({ target: victim.id, by: caster.player.id, amount: caster.skill.power });
      const stops = hasEffect(caster.skill, "pull") || hasEffect(caster.skill, "root");
      if (stops && !rooted.has(victim.id)) {
        rooted.add(victim.id);
        events.push({ type: "rooted", player: victim.id, by: caster.player.id, stage });
      }
      if (!hasEffect(caster.skill, "pull")) continue;
      const direction = orthogonalDirection(victim.pos, caster.player.pos);
      if (!direction) continue;
      while (manhattan(victim.pos, caster.player.pos) > 1) {
        const from = victim.pos;
        if (!forcedStep(state, victim, direction, rules)) break;
        events.push({
          type: "displaced",
          player: victim.id,
          from,
          to: victim.pos,
          cause: "pull",
          by: caster.player.id,
          stage,
          step: order++,
        });
      }
    }
  }
  return { players: hits, mobs: mobHits };
}

/**
 * 段2: 移動。歩く人と突進する人を、全員同時に1歩ずつ進める。
 * その後に、突進が当たった相手の押し出しを処理する。
 * 雑魚は動かない。歩く道はふさぎ、突進はぶつかると止まって当たる（雑魚は押されない）。
 */
function runMoveStage(
  state: RoundState,
  walkers: { player: PlayerState; to: Vec }[],
  dashers: Caster[],
  rules: Rules,
  events: GameEvent[],
): Hits {
  const stage = STAGE.move;
  const hits: Hit[] = [];
  const mobHits: MobHit[] = [];
  const movers: Mover[] = [];
  const zones = new Map<PlayerId, Set<string>>();

  for (const { player, to } of walkers) {
    const zone = new Set(zoneCells(state, player.id, rules).map(keyOf));
    const reach = reachCells({
      map: state.map,
      mover: characterOf(rules, player),
      from: player.pos,
      occupied: solidKeys(state, player.id),
      zone,
    });
    const path = pathToward(reach, to);
    if (path.length === 0) continue;
    zones.set(player.id, zone);
    movers.push({ id: player.id, weight: characterOf(rules, player).weight, path });
  }

  const dashPaths = new Map<PlayerId, Vec[]>();
  for (const dasher of dashers) {
    const ctx = castContext(state, dasher.player.id, rules, false);
    const path = computeCells(dasher.skill, ctx, dasher.target) ?? [];
    dashPaths.set(dasher.player.id, path);
    movers.push({ id: dasher.player.id, weight: characterOf(rules, dasher.player).weight, path });
  }

  const positions = new Map(fighters(state).map((p) => [p.id, p.pos] as const));
  // 雑魚は、動かないものとして置く（ぶつかった突進は、そこで止まる）
  for (const mob of state.mobs) positions.set(mob.id, mob.pos);
  const { log, blockedBy } = runSteps(
    positions,
    movers,
    (id, cell) => zones.get(id)?.has(keyOf(cell)) ?? false,
  );
  for (const player of fighters(state)) {
    const pos = positions.get(player.id);
    if (pos) player.pos = { ...pos };
  }

  for (const dasher of dashers) {
    events.push({
      type: "action",
      player: dasher.player.id,
      action: dasher.slot,
      target: dasher.target,
      cells: dashPaths.get(dasher.player.id) ?? [],
      hit: (blockedBy.get(dasher.player.id) ?? null) !== null,
      stage,
    });
  }
  let order = 0;
  for (const entry of log) {
    order = Math.max(order, entry.step + 1);
    if (!dashPaths.has(entry.player)) {
      events.push({ ...entry, stage });
    } else if (entry.type === "moved") {
      events.push({
        type: "displaced",
        player: entry.player,
        from: entry.from,
        to: entry.to,
        cause: "dash",
        by: entry.player,
        stage,
        step: entry.step,
      });
    }
  }

  // 突進が当たった相手へのダメージと押し出し
  for (const dasher of dashers) {
    const victimId = blockedBy.get(dasher.player.id) ?? null;
    if (victimId === null) continue;
    if (state.mobs.some((mob) => mob.id === victimId)) {
      mobHits.push({ mob: victimId, by: dasher.player.id, amount: dasher.skill.power });
      continue;
    }
    const victim = state.players.find((p) => p.id === victimId);
    if (!victim?.alive) continue;
    hits.push({ target: victim.id, by: dasher.player.id, amount: dasher.skill.power });
    const direction = orthogonalDirection(dasher.player.pos, victim.pos);
    if (!direction) continue;
    for (const effect of dasher.skill.effects) {
      if (effect.kind !== "push") continue;
      for (let i = 0; i < effect.distance; i++) {
        const from = victim.pos;
        if (!forcedStep(state, victim, direction, rules)) break;
        events.push({
          type: "displaced",
          player: victim.id,
          from,
          to: victim.pos,
          cause: "push",
          by: dasher.player.id,
          stage,
          step: order++,
        });
      }
    }
  }
  return { players: hits, mobs: mobHits };
}

/**
 * 中央の戦闘を1サイクルぶん解決する。中央にいる人の行動を受け取り、「動く」拍の中を
 * 構え → 先制の技 → 移動 → 攻撃 の順に進める。s は書き換える。
 * 箱の中に置いてある物は、移動の後と、攻撃（押し出し）の後に、乗っている人が拾う。
 */
export function runBattle(
  s: RoundState,
  choices: Choices<Choice>,
  rules: Rules,
  rng: Rng,
  events: GameEvent[],
): void {
  const actors: Actor[] = byWeight(rules, fighters(s)).map((player) => ({
    player,
    action: readAction(s, player, choices[player.id], rules),
  }));
  /** まだ倒れていない人の、その段で出す技 */
  const castersAt = (timing: SkillDef["timing"]): Caster[] =>
    actors.flatMap(({ player, action }) =>
      player.alive && action.kind === "skill" && action.skill.timing === timing
        ? [{ player, slot: action.slot, skill: action.skill, target: action.target }]
        : [],
    );

  // 溜めが要る技を選んだ人は、ここで溜めを使い切る
  for (const { player, action } of actors) {
    if (action.kind === "skill" && action.skill.needsCharge) player.charged = false;
  }

  // 段0: 構え
  const guarding = new Set<PlayerId>();
  for (const { player, action } of actors) {
    if (action.kind !== "stance") continue;
    const def = characterOf(rules, player);
    if (def.stance === "guard") {
      guarding.add(player.id);
      events.push({ type: "guard", player: player.id, stage: STAGE.stance });
    } else {
      player.charged = true;
      events.push({ type: "charge", player: player.id, stage: STAGE.stance });
    }
    if (def.passive?.kind === "stanceHeal") heal(player, def.passive.amount, STAGE.stance, events);
  }

  // 段1: 先制の技
  const rooted = new Set<PlayerId>();
  const firstCasters = castersAt("first");
  payCosts(firstCasters, STAGE.first, events);
  const firstHits = runFirstStage(s, firstCasters, rooted, rules, events);
  applyHits(s, firstHits, guarding, STAGE.first, rules, events);
  healCasters(firstCasters, STAGE.first, events);

  // 段2: 移動（歩く・突進）。足止めされた人は動けない
  const walkers = actors.flatMap(({ player, action }) =>
    player.alive && action.kind === "move" && !rooted.has(player.id)
      ? [{ player, to: action.to }]
      : [],
  );
  const dashers = castersAt("move").filter((c) => !rooted.has(c.player.id));
  payCosts(dashers, STAGE.move, events);
  const moveHits = runMoveStage(s, walkers, dashers, rules, events);
  applyHits(s, moveHits, guarding, STAGE.move, rules, events);
  healCasters(dashers, STAGE.move, events);
  pickUp(s, STAGE.move, rules, rng, events);

  // 段3: 攻撃。当たる相手は全員ぶんを先に決め、押すのはダメージの後
  const attackCasters = castersAt("attack");
  payCosts(attackCasters, STAGE.attack, events);
  const attackHits: Hits = { players: [], mobs: [] };
  const pushes: { caster: Caster; victims: PlayerState[] }[] = [];
  for (const caster of attackCasters) {
    const { victims, mobs } = strike(s, caster, STAGE.attack, rules, events);
    for (const victim of victims) {
      attackHits.players.push({
        target: victim.id,
        by: caster.player.id,
        amount: caster.skill.power,
      });
    }
    for (const mob of mobs) {
      attackHits.mobs.push({ mob: mob.id, by: caster.player.id, amount: caster.skill.power });
    }
    if (hasEffect(caster.skill, "push")) pushes.push({ caster, victims });
  }
  applyHits(s, attackHits, guarding, STAGE.attack, rules, events);
  pushAway(s, pushes, STAGE.attack, rules, events);
  healCasters(attackCasters, STAGE.attack, events);
  pickUp(s, STAGE.attack, rules, rng, events);

  // サイクルの終わり: 近くの相手の体力を削るパッシブ
  runAuras(s, STAGE.attack, rules, events);

  // 再使用待ち: 使った技は待ちを付け、それ以外は1つ減らす
  for (const { player, action } of actors) {
    if (!player.alive) continue;
    for (const key of ["skill1", "skill2"] as const) {
      if (action.kind === "skill" && action.slot === key) {
        player.cooldowns[key] = action.skill.cooldown;
      } else if (player.cooldowns[key] > 0) {
        player.cooldowns[key] -= 1;
      }
    }
  }
}
