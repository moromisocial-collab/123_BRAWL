import {
  type BotBrain,
  type Choice,
  type Choices,
  type ContentDb,
  createRng,
  createRound,
  eventsFor,
  type GameEvent,
  type MatchConfig,
  nextFloat,
  type PlayerId,
  type PlayerView,
  playerView,
  type Rng,
  type RoundState,
  type Rules,
  resolveCycle,
} from "@brawl/core";

/**
 * 対戦の記録。「設定 + シード + 全員の選択の列」があれば、同じ試合を再現できる。
 */
export interface MatchRecord {
  version: 3;
  seed: number;
  config: MatchConfig;
  players: { id: PlayerId; characterId: string; weaponId: string }[];
  /** サイクルごとの、全員の選択（中央の行動、外周の行き先やカード） */
  cycles: Choices<Choice>[];
}

/** 戦闘を途中から続けるための保存データ */
export interface SessionSnapshot {
  state: RoundState;
  rng: Rng;
  record: MatchRecord;
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 1ラウンドの状態・乱数・記録をまとめて持ち、core を1サイクルずつ進める */
export class RoundSession {
  readonly rules: Rules;
  readonly record: MatchRecord;
  state: RoundState;
  /** 直前の解決の前の状態（起きたことを誰に配るかを決めるのに使う） */
  private before: RoundState;
  private readonly rng: Rng;

  constructor(
    rules: Rules,
    players: { id: PlayerId; characterId: string; weaponId: string }[],
    seed: number,
    snapshot?: SessionSnapshot,
  ) {
    this.rules = rules;
    if (snapshot) {
      const restored = copy(snapshot);
      this.rng = restored.rng;
      this.record = restored.record;
      this.state = restored.state;
      this.before = restored.state;
      return;
    }
    this.rng = createRng(seed);
    this.record = {
      version: 3,
      seed,
      config: copy(rules.config),
      players: players.map((p) => ({
        id: p.id,
        characterId: p.characterId,
        weaponId: p.weaponId,
      })),
      cycles: [],
    };
    this.state = createRound({ players }, rules, this.rng);
    this.before = this.state;
  }

  get finished(): boolean {
    return this.state.phase === "finished";
  }

  snapshot(): SessionSnapshot {
    return copy({ state: this.state, rng: this.rng, record: this.record });
  }

  view(playerId: PlayerId): PlayerView {
    return playerView(this.state, playerId, this.rules);
  }

  /** 全員の選択を受け取って、1サイクルを解決する */
  resolve(choices: Choices<Choice>): GameEvent[] {
    this.record.cycles.push(copy(choices));
    const { state, events } = resolveCycle(this.state, choices, this.rules, this.rng);
    this.before = this.state;
    this.state = state;
    return events;
  }

  /** 直前の解決で起きたことのうち、その人に配ってよいものだけを返す */
  visibleEvents(playerId: PlayerId, events: readonly GameEvent[]): GameEvent[] {
    return eventsFor(this.before, events, playerId);
  }
}

/** 記録から試合を再現する。最後の状態と、起きたイベントをすべて返す */
export function replay(
  record: MatchRecord,
  content: ContentDb,
): { state: RoundState; events: GameEvent[] } {
  const session = new RoundSession({ config: record.config, content }, record.players, record.seed);
  const events: GameEvent[] = [];
  for (const cycle of record.cycles) {
    if (session.finished) break;
    events.push(...session.resolve(cycle));
  }
  return { state: session.state, events };
}

export interface BotSeat {
  id: PlayerId;
  brain: BotBrain;
}

/** ボット用の乱数器。戦闘の乱数とは別の系列にする */
export function createBotRng(seed: number): Rng {
  return createRng((seed ^ 0x9e3779b9) >>> 0);
}

export function createBotRandom(seed: number): () => number {
  const rng = createBotRng(seed);
  return () => nextFloat(rng);
}

export function botChoices(
  session: RoundSession,
  bots: readonly BotSeat[],
  random: () => number,
): Choices<Choice> {
  const choices: Choices<Choice> = {};
  for (const bot of bots) {
    const choice = bot.brain.chooseAction(session.view(bot.id), random);
    if (choice) choices[bot.id] = choice;
  }
  return choices;
}

/** 時計なしで、ボット同士の戦闘を最後まで進める（自動対戦とテスト用） */
export function runHeadless(options: {
  rules: Rules;
  seats: { id: PlayerId; characterId: string; weaponId: string; brain: BotBrain }[];
  seed: number;
  /** 決着しない場合に止めるサイクル数 */
  safetyLimit?: number;
}): { state: RoundState; record: MatchRecord; events: GameEvent[] } {
  const session = new RoundSession(options.rules, options.seats, options.seed);
  const random = createBotRandom(options.seed);
  const limit = options.safetyLimit ?? 1000;
  const events: GameEvent[] = [];
  while (!session.finished) {
    if (session.state.cycle >= limit) {
      throw new Error(`${limit}サイクルたっても決着しません（seed ${options.seed}）`);
    }
    events.push(...session.resolve(botChoices(session, options.seats, random)));
  }
  return { state: session.state, record: session.record, events };
}
