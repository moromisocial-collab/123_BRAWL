import { byWeight, runBattle } from "./battle.ts";
import { landDrops, placeJackpots, planDrops } from "./center.ts";
import { cellAt, keyOf } from "./grid.ts";
import { scatterObjects } from "./mapgen.ts";
import { solidKeys } from "./movement.ts";
import { createOuter, noOuter, runOuter, runTidy, throwIn } from "./outer.ts";
import { nextInt, type Rng, shuffled } from "./rng.ts";
import type {
  Choice,
  Choices,
  GameEvent,
  PlayerId,
  PlayerState,
  Resolution,
  RoundState,
  Rules,
  Stage,
  Vec,
} from "./types.ts";

export interface RoundSetup {
  players: { id: PlayerId; characterId: string; weaponId: string }[];
}

/** 箱の中へ入る人が現れるのは、動く小節の最後の段 */
const LAST_STAGE: Stage = 3;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * ラウンドを始める。
 * 外周があれば、全員が外周にいて、まだどの床にも入っていない（最初の1手で、好きな床へ入る）。
 * 外周の広さが0なら、全員が中央（お片付け箱の中）から始まる。
 * 中央マップに scatter があれば、高低差を作るものをランダムに並べる。
 * 最初から箱の中に置く豪華な箱があれば、ランダムな空きマスに置く。
 */
export function createRound(setup: RoundSetup, rules: Rules, rng: Rng): RoundState {
  const map = rules.content.maps[rules.config.mapId];
  if (!map) throw new Error(`マップのデータがありません: ${rules.config.mapId}`);
  const count = setup.players.length;
  if (count < 2) throw new Error("プレイヤーは2人以上必要です");
  const withOuter = rules.config.outer.width > 0 && rules.config.outer.depth > 0;
  if (!withOuter && count > map.startSpots.length) {
    throw new Error("開始位置が人数ぶんありません");
  }

  const spots = withOuter ? [] : shuffled(rng, map.startSpots.slice(0, count));
  const outer = withOuter ? createOuter(rules.config.outer, rng) : noOuter();

  const players = setup.players.map((entry, seat): PlayerState => {
    const def = rules.content.characters[entry.characterId];
    if (!def) throw new Error(`キャラのデータがありません: ${entry.characterId}`);
    if (!rules.content.weapons[entry.weaponId]) {
      throw new Error(`武器のデータがありません: ${entry.weaponId}`);
    }
    const pos = spots[seat];
    if (!withOuter && !pos) throw new Error("開始位置が足りません");
    return {
      id: entry.id,
      characterId: entry.characterId,
      weaponId: entry.weaponId,
      seat,
      place: withOuter ? "outer" : "center",
      pos: pos ? { ...pos } : { x: 0, y: 0 },
      floor: null,
      offer: null,
      hp: def.hp,
      maxHp: def.hp,
      level: rules.config.battle.startLevel,
      xp: 0,
      alive: true,
      charged: false,
      cooldowns: { skill1: 0, skill2: 0 },
      build: [],
    };
  });

  const state: RoundState = {
    cycle: 0,
    phase: "choose",
    // 高低差を作るものは、試合のたびにランダムに並べる（乱数は最後に使う）
    map: scatterObjects(clone(map), rules.content.mapObjects ?? {}, rng),
    items: [],
    mobs: [],
    drops: [],
    outer,
    players,
    eliminations: [],
    result: null,
  };
  placeJackpots(state, rules.config.center.jackpots, rng);
  return state;
}

// ───────── 中央へ入る ─────────

/**
 * 箱の中の、空いていて乗れるマス（奥の左から順）。キャラも雑魚もいないマス。
 * 物が置いてあるマスは、ほかに空きがあるかぎり避ける（落ちただけで拾うことがないように）
 */
function freeCells(s: RoundState): Vec[] {
  const taken = solidKeys(s);
  const items = new Set(s.items.map((item) => keyOf(item.pos)));
  const cells: Vec[] = [];
  for (let y = 0; y < s.map.depth; y++) {
    for (let x = 0; x < s.map.width; x++) {
      if (!cellAt(s.map, { x, y }).obstacle && !taken.has(`${x},${y}`)) cells.push({ x, y });
    }
  }
  const bare = cells.filter((cell) => !items.has(keyOf(cell)));
  return bare.length > 0 ? bare : cells;
}

/**
 * 外周から来た人を、お片付け箱の中（中央）に置く。重い人から順に、ランダムな空きマスへ落ちる。
 * どこへ落ちるかは選べない（シードで決まる）
 */
function enterCenter(
  s: RoundState,
  entrants: PlayerState[],
  rules: Rules,
  rng: Rng,
  events: GameEvent[],
): void {
  for (const player of byWeight(rules, entrants)) {
    const cells = freeCells(s);
    const pos = cells[nextInt(rng, cells.length)] ?? { x: 0, y: 0 };
    player.place = "center";
    player.pos = pos;
    player.offer = null;
    player.floor = null;
    events.push({ type: "centerEntered", player: player.id, pos, stage: LAST_STAGE });
  }
}

// ───────── 決着 ─────────

/** 決着したかを調べ、決着していれば結果を入れる */
function finishIfDone(state: RoundState, rules: Rules, events: GameEvent[]): void {
  const alive = state.players.filter((p) => p.alive);
  const fallen = [...state.eliminations].reverse();
  const limit = rules.config.battle.maxCycles;
  if (alive.length <= 1) {
    const ranking = alive.length === 1 ? [alive.map((p) => p.id), ...fallen] : fallen;
    state.result = { reason: "lastStanding", ranking };
  } else if (limit > 0 && state.cycle >= limit) {
    // 打ち切り: 残り体力が多い順。同じ体力は同順位
    const groups = new Map<number, PlayerId[]>();
    for (const player of alive) {
      const group = groups.get(player.hp) ?? [];
      group.push(player.id);
      groups.set(player.hp, group);
    }
    const survivors = [...groups.entries()].sort((a, b) => b[0] - a[0]).map(([, ids]) => ids);
    state.result = { reason: "timeLimit", ranking: [...survivors, ...fallen] };
  }
  if (state.result) {
    state.phase = "finished";
    events.push({ type: "roundEnded", result: state.result });
  }
}

/**
 * 1サイクルぶんを解決する。全員の選択を受け取り、次の順に進める。
 *   中央の戦闘（構え → 先制 → 移動 → 攻撃）
 *   → 外周（提示されたものを取る、床へ入る、鉢合わせ、出来事、成果）
 *   → お片付け（予告されていた床を片付け、次の床を予告する。立っていた人は、箱へ放り込まれる）
 *   → 予告されていたブロックが、箱の中へ降ってくる（当たった人は、押し出される）
 *   → 箱へ入る人（飛び込んだ人・放り込まれた人）を置く
 *   → 次に降ってくるブロックの落ちるマスを決める（影を出す）→ 決着の判定
 * 箱の中へ入った人が現れるのは、攻撃とブロックの後なので、入ったサイクルは攻撃もブロックも受けない。
 */
export function resolveCycle(
  state: RoundState,
  choices: Choices<Choice>,
  rules: Rules,
  rng: Rng,
): Resolution {
  if (state.phase !== "choose") throw new Error(`解決はできません（${state.phase}）`);
  const s = clone(state);
  const events: GameEvent[] = [];
  const cycle = s.cycle + 1;

  runBattle(s, choices, rules, rng, events);
  const jumpers = runOuter(s, choices, rules, rng, events);
  for (const player of jumpers) throwIn(s, player, false, rules, events);
  const thrown = runTidy(s, cycle, rules, rng, events);
  landDrops(s, rules, rng, events);
  enterCenter(s, [...jumpers, ...thrown], rules, rng, events);
  planDrops(s, rules, rng, events);

  s.cycle = cycle;
  finishIfDone(s, rules, events);
  return { state: s, events };
}
