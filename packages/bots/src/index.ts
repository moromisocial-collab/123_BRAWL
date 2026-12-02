/** ボットの思考 */
import {
  type ActionChoice,
  type BotBrain,
  type CastContext,
  type Choice,
  computeCells,
  type FloorView,
  heightAt,
  keyOf,
  manhattan,
  type PlayerView,
  type PublicPlayer,
  type RewardDef,
  type Rules,
  reachCells,
  type SkillDef,
  sameCell,
  type Vec,
} from "@brawl/core";

export const PACKAGE_NAME = "@brawl/bots";

/** 候補の選ばれやすさ（仮）。数が大きいほど選ばれやすい */
const WEIGHT = {
  /** 通常攻撃。相手がこのサイクルに動かなければ当たる */
  attack: 1.0,
  /** すぐ出せる技 */
  skill: 1.1,
  /** 先制の技。相手が動いても当たる */
  firstSkill: 1.6,
  /** 溜めが要る技。溜まっているなら撃ちたい */
  chargedSkill: 1.4,
  /** 攻撃できるときに、あえて動く（かわす） */
  dodge: 3,
  /** 攻撃できないときに近づく */
  approach: 4,
  /** 溜める（まだ溜まっていないとき） */
  charge: 3,
  /** 防御する（敵が近いとき） */
  guard: 1.5,
  /** 構えを考える距離 */
  nearRange: 4,
  /** 箱の中の雑魚に当たることの値打ち（相手1人に当たることを1として） */
  mobHit: 0.4,
  /** 降ってくるブロックの影の上にいるときに、動く */
  flee: 12,
};

/** 箱の中で、動く先を選ぶときの点数（小さいほど良い）への足し引き（仮） */
const STAND = {
  /** ブロックが降ってくるマス（影）には立たない */
  shadow: 6,
  /** 物のあるマスへ乗る（拾う） */
  item: 2.5,
  /** 離れた物へ、1マス近づくごとの良さ */
  itemPull: 0.3,
  /** 高い所を少し好む */
  height: 0.1,
};

/** 外周での、動きの選ばれやすさ（仮） */
const OUTER_WEIGHT = {
  /** 何もない床 */
  empty: 1,
  /** 雑魚: 下地 + 経験値 */
  mob: 2,
  /** 雑魚と戦った後の体力が、最大体力のこの割合を下回るなら避ける */
  mobSafeHp: 0.35,
  mobRisky: 0.3,
  /** 回復: 下地 + 減っている体力。減りがこの値より小さければ寄らない */
  heal: 3,
  healWorth: 4,
  healSkip: 0.5,
  box: 5,
  jackpot: 10,
  /** 離れた所にある、まだ取られていない床へ引き寄せられる強さ */
  pull: 1.5,
  /** とどまる */
  stay: 0.3,
  /** 箱へ飛び込む（急がないとき）。体力を1失うごとに、この割合になる */
  enter: 0.5,
  enterPerLoss: 0.6,
  /** 外周がもうすぐ片付く（残り2サイクル以下）ときに、飛び込むほうへ足す */
  enterSoon: 3,
  /** 予告された床へ入る・とどまる（放り込まれる）ときに掛ける */
  warned: 0.15,
};

interface Candidate {
  weight: number;
  action: ActionChoice;
}

/** 重みに比例した確率で1つ選ぶ */
function pickWeighted<T extends { weight: number }>(
  items: readonly T[],
  random: () => number,
): T | undefined {
  const total = items.reduce((sum, item) => sum + item.weight, 0);
  let roll = random() * total;
  for (const item of items) {
    roll -= item.weight;
    if (roll <= 0) return item;
  }
  return items.at(-1);
}

function pick<T>(items: readonly T[], random: () => number): T | undefined {
  return items[Math.floor(random() * items.length)];
}

/** 中央にいる敵 */
function enemiesOf(view: PlayerView): PublicPlayer[] {
  return view.players.filter((p) => p.alive && p.id !== view.you && p.place === "center");
}

/** その床に入る値打ち。hpLoss と xp は、入ったときの見込み */
function floorWorth(view: PlayerView, floor: FloorView, hpLoss: number, xp: number): number {
  if (floor.taken) return OUTER_WEIGHT.empty;
  const { hp, maxHp } = view.me;
  switch (floor.kind) {
    case "mob":
      return hp - hpLoss < maxHp * OUTER_WEIGHT.mobSafeHp
        ? OUTER_WEIGHT.mobRisky
        : OUTER_WEIGHT.mob + xp;
    case "heal": {
      const missing = maxHp - hp;
      return missing >= OUTER_WEIGHT.healWorth
        ? OUTER_WEIGHT.heal + missing
        : OUTER_WEIGHT.healSkip;
    }
    case "box":
      return OUTER_WEIGHT.box;
    case "jackpot":
      return OUTER_WEIGHT.jackpot;
    case "empty":
      return OUTER_WEIGHT.empty;
  }
}

/** その位置から見た、離れた床の引き寄せ（まだ取られていない床の値打ちを、近いほど強く感じる） */
function pullFrom(view: PlayerView, at: { x: number; y: number }): number {
  let best = 0;
  for (const floor of view.outer.floors) {
    if (floor.taken || floor.tidy === "warned") continue;
    const distance = Math.abs(floor.x - at.x) + Math.abs(floor.y - at.y);
    if (distance === 0) continue;
    best = Math.max(best, floorWorth(view, floor, 0, 0) / (1 + distance));
  }
  return best * OUTER_WEIGHT.pull;
}

/** 提示されたものの値打ち。体力が減っていれば回復、そうでなければ成長を取る */
function rewardWorth(view: PlayerView, reward: RewardDef): number {
  if (reward.kind === "heal") return Math.min(reward.amount, view.me.maxHp - view.me.hp);
  return reward.amount;
}

/**
 * 外周での選び方。
 * 提示されたものがあれば、いちばん値打ちのあるものを取る。
 * なければ、動きを値打ちに応じた確率で選ぶ。予告された床には、なるべく残らない。
 */
function chooseOuter(view: PlayerView, random: () => number): Choice | undefined {
  const { outer } = view;
  if (outer.offer) {
    let best: number[] = [];
    let bestWorth = Number.NEGATIVE_INFINITY;
    outer.offer.forEach((reward, index) => {
      const worth = rewardWorth(view, reward);
      if (worth > bestWorth) {
        best = [index];
        bestWorth = worth;
      } else if (worth === bestWorth) {
        best.push(index);
      }
    });
    const index = pick(best, random);
    return index === undefined ? undefined : { kind: "pick", index };
  }

  const soon = outer.clearsIn !== null && outer.clearsIn <= 2;
  const candidates = outer.moves.map((move) => {
    const caught = move.warned ? OUTER_WEIGHT.warned : 1;
    if (move.choice.kind === "enter") {
      const calm = OUTER_WEIGHT.enter * OUTER_WEIGHT.enterPerLoss ** move.hpLoss;
      return { weight: calm + (soon ? OUTER_WEIGHT.enterSoon : 0), choice: move.choice };
    }
    if (move.choice.kind === "stay") {
      return { weight: OUTER_WEIGHT.stay * caught, choice: move.choice };
    }
    const worth = move.floor
      ? floorWorth(view, move.floor, move.hpLoss, move.xp)
      : OUTER_WEIGHT.empty;
    return { weight: (worth + pullFrom(view, move.choice)) * caught, choice: move.choice };
  });
  return pickWeighted(candidates, random)?.choice;
}

/**
 * 単純なボット。
 * 「攻撃」「技」「移動」「構え」の候補を並べ、当たりそうな度合いに応じた確率で選ぶ。
 * いつも同じ手を選ばないので、相手からは読み切れない。
 *
 * 外周では、行き先を値打ちに応じた確率で選ぶ。
 * 箱の中では、降ってくるブロックの影を避け、物を拾いに行き、届く雑魚も殴る。
 *
 * 自分のキャラの性能と、見えている情報（PlayerView）だけを使う。
 */
export function createSimpleBot(rules: Rules): BotBrain {
  return {
    chooseAction(view, random): Choice | undefined {
      if (view.place === "outer") return chooseOuter(view, random);
      const me = view.players.find((p) => p.id === view.you);
      const enemies = enemiesOf(view);
      if (!me?.alive) return undefined;
      const shadows = new Set(view.drops.map((drop) => keyOf(drop.pos)));
      const inShadow = shadows.has(keyOf(me.pos));
      // 相手も、雑魚も、物も、影もなければ、することがない（構える）
      if (enemies.length === 0 && view.mobs.length === 0 && view.items.length === 0 && !inShadow) {
        return undefined;
      }
      const def = view.me.character;
      const normal = def.skills.normal;
      const ctx: CastContext = { map: view.map, from: me.pos, climb: def.climb, rules };

      /** その技で、いまの敵（と雑魚）の位置にいちばん多く当たる狙い。雑魚は、相手より値打ちを低く数える */
      const bestAim = (skill: SkillDef): { target: Vec | null; hits: number } => {
        const count = (cells: Vec[] | null) => {
          if (!cells) return 0;
          const on = (pos: Vec) => cells.some((c) => sameCell(c, pos));
          return (
            enemies.filter((e) => on(e.pos)).length +
            view.mobs.filter((mob) => on(mob.pos)).length * WEIGHT.mobHit
          );
        };
        if (skill.area === "around")
          return { target: null, hits: count(computeCells(skill, ctx, null)) };
        let best: { target: Vec | null; hits: number } = { target: null, hits: 0 };
        // 敵（と雑魚）のいるマスと、その隣を狙いの候補にする
        const aims = [...enemies, ...view.mobs].flatMap((e) => [
          e.pos,
          { x: e.pos.x + 1, y: e.pos.y },
          { x: e.pos.x - 1, y: e.pos.y },
          { x: e.pos.x, y: e.pos.y + 1 },
          { x: e.pos.x, y: e.pos.y - 1 },
        ]);
        for (const target of aims) {
          let hits = count(computeCells(skill, ctx, target));
          // 突進と引き寄せは、最初の1人にだけ当たる
          if (skill.effects.some((e) => e.kind === "dash" || e.kind === "pull")) {
            hits = Math.min(hits, 1);
          }
          if (hits > best.hits) best = { target, hits };
        }
        return best;
      };

      /**
       * 動く先。いちばん近い敵（いなければ雑魚）との距離が、通常攻撃の最大射程に近いマス（同点なら高い所）。
       * ブロックが降ってくるマス（影）は避け、物のあるマスへは寄る
       */
      const bestStand = (): Vec => {
        const reach = reachCells({
          map: view.map,
          mover: def,
          from: me.pos,
          occupied: new Set([...enemies, ...view.mobs].map((e) => keyOf(e.pos))),
          zone: new Set(view.zone.map(keyOf)),
        });
        const foes = enemies.length > 0 ? enemies : view.mobs;
        let best: Vec[] = [];
        let bestScore = Number.POSITIVE_INFINITY;
        for (const cell of reach.cells) {
          const nearest = Math.min(...foes.map((e) => manhattan(cell, e.pos)));
          const toItem = Math.min(...view.items.map((item) => manhattan(cell, item.pos)));
          const score =
            (foes.length > 0 ? Math.abs(nearest - normal.maxRange) : 0) -
            STAND.height * heightAt(view.map, cell) +
            (shadows.has(keyOf(cell)) ? STAND.shadow : 0) +
            (toItem === 0 ? -STAND.item : 0) +
            (view.items.length > 0 ? STAND.itemPull * toItem : 0);
          if (score < bestScore - 1e-9) {
            best = [cell];
            bestScore = score;
          } else if (Math.abs(score - bestScore) <= 1e-9) {
            best.push(cell);
          }
        }
        return pick(best, random) ?? me.pos;
      };

      const candidates: Candidate[] = [];

      // 技
      for (const option of view.skills) {
        if (option.availability !== "ok") continue;
        const skill = def.skills[option.skill];
        if (skill.area === "self") {
          // 自分を回復する技は、回復のぶんだけ体力が減っているときに使う
          const gain = skill.effects.reduce(
            (sum, e) => sum + (e.kind === "heal" ? e.amount : 0),
            0,
          );
          if (gain > 0 && view.me.maxHp - view.me.hp >= gain) {
            candidates.push({
              weight: WEIGHT.skill * (gain + 2),
              action: { kind: "skill", skill: option.skill, target: null },
            });
          }
          continue;
        }
        const aim = bestAim(skill);
        if (aim.hits === 0) continue;
        let weight = WEIGHT.skill;
        if (skill.timing === "first") weight = WEIGHT.firstSkill;
        if (skill.needsCharge) weight = WEIGHT.chargedSkill;
        candidates.push({
          // 威力の低い先制の技も選ばれるよう、下駄を履かせる
          weight: weight * (skill.power + 2) * aim.hits,
          action: { kind: "skill", skill: option.skill, target: aim.target },
        });
      }

      // 通常攻撃
      const aim = bestAim(normal);
      if (aim.hits > 0) {
        candidates.push({
          weight: WEIGHT.attack * (normal.power + 2) * aim.hits,
          action: { kind: "attack", target: aim.target },
        });
      }

      // 移動: 攻撃できるならかわすため、できないなら近づくため。影の上にいるなら、まず逃げる
      const stand = bestStand();
      let moveWeight = candidates.length > 0 ? WEIGHT.dodge : WEIGHT.approach;
      if (inShadow) moveWeight = WEIGHT.flee;
      else if (view.items.some((item) => sameCell(item.pos, stand))) moveWeight *= 2;
      candidates.push({ weight: moveWeight, action: { kind: "move", to: stand } });

      // 構え: 溜め型は溜まっていなければ溜める。防御型は敵が近いときに防御する
      const nearest = Math.min(...enemies.map((e) => manhattan(me.pos, e.pos)));
      if (def.stance === "charge") {
        if (!me.charged) candidates.push({ weight: WEIGHT.charge, action: { kind: "stance" } });
      } else if (nearest <= WEIGHT.nearRange) {
        candidates.push({ weight: WEIGHT.guard, action: { kind: "stance" } });
      }

      return pickWeighted(candidates, random)?.action;
    },
  };
}
