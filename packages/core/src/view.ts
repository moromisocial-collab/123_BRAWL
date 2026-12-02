import { skillOptions } from "./actions.ts";
import { characterOf, getPlayer, zoneCells } from "./movement.ts";
import {
  boxDistance,
  floorAt,
  floorDistance,
  outerClearsIn,
  outerSteps,
  standingFloors,
  throwInDamage,
} from "./outer.ts";
import type {
  FloorRef,
  FloorView,
  GameEvent,
  OuterMove,
  PlayerId,
  PlayerState,
  PlayerView,
  PublicPlayer,
  RoundState,
  Rules,
} from "./types.ts";

/** 他人をどう見せるか。見えない相手の位置と体力は出さない */
function publicPlayer(me: PlayerState, other: PlayerState, rules: Rules): PublicPlayer {
  const base = {
    id: other.id,
    characterId: other.characterId,
    weaponId: other.weaponId,
    alive: other.alive,
  };
  const hidden = { pos: { x: 0, y: 0 }, floor: null, hp: null, charged: false };
  const watchingCenter = !me.alive || me.place === "center";

  if (other.place === "center") {
    // 中央は全体が見える。外周にいる人には「誰が中央にいるか」だけを見せる
    if (!watchingCenter && other.id !== me.id) return { ...base, place: "center", ...hidden };
    return {
      ...base,
      place: "center",
      pos: { ...other.pos },
      floor: null,
      hp: other.hp,
      charged: other.charged,
    };
  }
  // まだどの床にも入っていない人は、本人にも位置がない
  if (!other.floor)
    return { ...base, place: "unseen", ...hidden, hp: other.id === me.id ? other.hp : null };
  const vision = characterOf(rules, me).vision;
  const visible =
    other.id === me.id ||
    (me.alive &&
      me.place === "outer" &&
      me.floor !== null &&
      floorDistance(me.floor, other.floor) <= vision);
  if (!visible) return { ...base, place: "unseen", ...hidden };
  return {
    ...base,
    place: "outer",
    pos: { x: 0, y: 0 },
    floor: { ...other.floor },
    hp: other.hp,
    charged: false,
  };
}

function floorView(state: RoundState, ref: FloorRef): FloorView | null {
  const floor = floorAt(state.outer, ref);
  return floor ? { x: ref.x, y: ref.y, ...floor } : null;
}

/** 部屋が暗いか。ラウンドの最初（開始位置を選ぶ間）は暗く、最初の動く小節で電気がつく */
function isDark(state: RoundState): boolean {
  if (state.cycle !== 0 || state.outer.clearedAt !== null) return false;
  // まだ誰も、床に入っていない
  return state.players.every((p) => p.place !== "outer" || p.floor === null);
}

/** 残っている床。暗い間は、並びだけを見せる（乗っている物は見せない） */
function allFloors(state: RoundState): FloorView[] {
  const dark = isDark(state);
  return standingFloors(state.outer).flatMap((ref): FloorView[] => {
    const floor = floorView(state, ref);
    if (!floor) return [];
    return dark ? [{ ...floor, kind: "empty", tier: null, taken: false }] : [floor];
  });
}

/** 選べる動きと、選んだときの見込み */
function outerMoves(state: RoundState, me: PlayerState, rules: Rules): OuterMove[] {
  const here = me.floor;
  const hereWarned = here ? floorAt(state.outer, here)?.tidy === "warned" : false;
  return outerSteps(state, me).map((choice): OuterMove => {
    if (choice.kind === "enter") {
      const distance = here ? boxDistance(state.outer.box, here) : 0;
      // 外周では、体力は1未満にならない
      const loss = Math.min(throwInDamage(rules.config.outer, distance), Math.max(0, me.hp - 1));
      return { choice, floor: null, hpLoss: loss, xp: 0, warned: false };
    }
    if (choice.kind === "stay") {
      return { choice, floor: null, hpLoss: 0, xp: 0, warned: hereWarned };
    }
    // 暗い間は、行き先に何が乗っているかを見せない
    const real = floorView(state, choice);
    const floor: FloorView | null =
      real && isDark(state) ? { ...real, kind: "empty", tier: null, taken: false } : real;
    const mob =
      floor && floor.kind === "mob" && !floor.taken
        ? rules.content.mobs[floor.tier ?? "weak"]
        : null;
    return {
      choice,
      floor,
      hpLoss: mob ? Math.min(mob.damage, Math.max(0, me.hp - 1)) : 0,
      xp: mob ? mob.xp : 0,
      warned: floor?.tidy === "warned",
    };
  });
}

/**
 * あるプレイヤーに見せてよい情報だけに絞った状態を作る。
 * 他人の基礎ステータス（最大体力、重さ、再使用待ちなど）は含めない。溜め状態は全員に見せる。
 * 外周では、視界の外にいる相手の位置と体力は含めない。部屋が暗い間（開始位置を選ぶ間）は、床に何が乗っているかも含めない。
 * 行ける範囲や届く範囲は、画面がここにある情報から下見として計算する（当たるかどうかを決めるのは解決のときだけ）。
 */
export function playerView(state: RoundState, playerId: PlayerId, rules: Rules): PlayerView {
  const me = getPlayer(state, playerId);
  const active = me.alive && state.phase !== "finished";
  const inCenter = active && me.place === "center";
  const inOuter = active && me.place === "outer";
  return {
    you: playerId,
    cycle: state.cycle,
    phase: state.phase,
    place: me.place,
    map: state.map,
    items: state.items.map((item) => ({ pos: { ...item.pos }, kind: item.kind })),
    mobs: state.mobs.map((mob) => ({ ...mob, pos: { ...mob.pos } })),
    drops: state.drops.map((drop) => ({ pos: { ...drop.pos }, from: drop.from })),
    outer: {
      width: state.outer.width,
      depth: state.outer.depth,
      box: { ...state.outer.box },
      dark: isDark(state),
      floors: allFloors(state),
      clearsIn: outerClearsIn(state, rules),
      moves: inOuter && !me.offer ? outerMoves(state, me, rules) : [],
      offer: inOuter && me.offer ? me.offer.map((option) => ({ ...option })) : null,
    },
    players: state.players.map((other) => publicPlayer(me, other, rules)),
    me: {
      hp: me.hp,
      maxHp: me.maxHp,
      level: me.level,
      xp: me.xp,
      xpToNext: rules.config.level.xpToNext[me.level - 1] ?? null,
      floor: me.place === "outer" && me.floor ? { ...me.floor } : null,
      cooldowns: { ...me.cooldowns },
      build: me.build.map((reward) => ({ ...reward })),
      character: characterOf(rules, me),
    },
    skills: inCenter ? skillOptions(state, playerId, rules) : [],
    zone: inCenter ? zoneCells(state, playerId, rules) : [],
    result: state.result,
  };
}

type Scope = "all" | "center" | "outer";

/** イベントを誰に配るか。center = 中央を見ている人 / outer = 本人だけ */
const SCOPE: Record<GameEvent["type"], Scope> = {
  moved: "center",
  blocked: "center",
  zoneStopped: "center",
  guard: "center",
  charge: "center",
  chargeLost: "center",
  rooted: "center",
  action: "center",
  displaced: "center",
  damage: "center",
  healed: "center",
  mobHit: "center",
  mobDefeated: "center",
  pickedUp: "center",
  dropsWarned: "center",
  blocksLanded: "center",
  crushed: "center",
  floorEntered: "outer",
  jumpedIn: "outer",
  clashed: "outer",
  mobFought: "outer",
  offered: "outer",
  passed: "outer",
  rewarded: "outer",
  xpGained: "outer",
  leveledUp: "outer",
  thrownIn: "outer",
  eliminated: "all",
  floorsTidied: "all",
  floorsWarned: "all",
  centerEntered: "all",
  roundEnded: "all",
};

/**
 * 解決で起きたことのうち、あるプレイヤーに配ってよいものだけを返す。
 * before は解決する前の状態（そのサイクルに、どこから見ていたかで決める）。
 * 外周で起きたことは本人にだけ、中央の戦闘は中央にいた人（と脱落した人）にだけ配る。
 * 経験値・レベル・報酬は、箱の中で得たものも、本人にだけ配る。
 */
export function eventsFor(
  before: RoundState,
  events: readonly GameEvent[],
  playerId: PlayerId,
): GameEvent[] {
  const viewer = before.players.find((p) => p.id === playerId);
  const watchingCenter = !viewer?.alive || viewer.place === "center";
  return events.filter((event) => {
    const scope = SCOPE[event.type];
    if (scope === "all") return true;
    if (scope === "center") return watchingCenter;
    return "player" in event && event.player === playerId;
  });
}
