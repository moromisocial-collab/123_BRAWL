import {
  type BotBrain,
  type Choice,
  type Choices,
  type GameEvent,
  nextFloat,
  type PlayerId,
  type Rng,
  type Rules,
} from "@brawl/core";
import type { ClockPhase, SeatInfo, ServerMessage } from "./protocol.ts";
import {
  type BotSeat,
  botChoices,
  createBotRng,
  type MatchRecord,
  RoundSession,
  type SessionSnapshot,
} from "./session.ts";

/**
 * 進行役が外の世界とやりとりする手段。
 * ブラウザ内でもサーバーでも、これを差し替えるだけで動く。
 */
export interface RoomIO {
  /** 現在時刻（ミリ秒） */
  now(): number;
  /** delayMs 後に callback を呼ぶ。戻り値を呼ぶと取り消す */
  setTimer(delayMs: number, callback: () => void): () => void;
  send(playerId: PlayerId, message: ServerMessage): void;
}

export interface Seat {
  id: PlayerId;
  characterId: string;
  weaponId: string;
  name: string;
  /** ボットの思考。人間の席は null */
  brain: BotBrain | null;
}

/** 試合を途中から続けるための保存データ。サイクルの始まり（「見る」の開始時点）で取る */
export interface RoomSnapshot {
  seed: number;
  cycle: number;
  session: SessionSnapshot;
  botRng: Rng;
  seats: SeatInfo[];
}

export interface RoomOptions {
  io: RoomIO;
  rules: Rules;
  seats: Seat[];
  seed: number;
  /** 切断している人の代わりに選ぶ思考。なければ時間切れの既定動作になる */
  substitute?: BotBrain | null;
  /** サイクルの始まりごとに呼ばれる（状態の保存用） */
  onCycleStart?: () => void;
  onFinished?: () => void;
  /** 渡すと、保存した時点から再開する */
  snapshot?: RoomSnapshot;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * 進行役。8拍子の時計（見る → 選ぶ → ドン・動く）を進め、選択を集め、core で解決し、結果を配る。
 * ルールの計算はすべて core に任せる。
 */
export class Room {
  private readonly io: RoomIO;
  private readonly rules: Rules;
  private readonly seats: Seat[];
  private readonly seed: number;
  private readonly session: RoundSession;
  private readonly bots: BotSeat[];
  private readonly botRng: Rng;
  private readonly substitute: BotBrain | null;
  private readonly onCycleStart: (() => void) | null;
  private readonly onFinished: (() => void) | null;
  private readonly away = new Set<PlayerId>();
  private phase: ClockPhase | null = null;
  private phaseStartsAt = 0;
  private cycle = 0;
  private choices: Choices<Choice> = {};
  private cancelTimer: (() => void) | null = null;

  constructor(options: RoomOptions) {
    this.io = options.io;
    this.rules = options.rules;
    this.seats = options.seats;
    this.seed = options.seed;
    this.substitute = options.substitute ?? null;
    this.onCycleStart = options.onCycleStart ?? null;
    this.onFinished = options.onFinished ?? null;
    this.session = new RoundSession(
      options.rules,
      options.seats,
      options.seed,
      options.snapshot?.session,
    );
    this.bots = options.seats.flatMap((s) => (s.brain ? [{ id: s.id, brain: s.brain }] : []));
    this.botRng = options.snapshot ? { ...options.snapshot.botRng } : createBotRng(options.seed);
    this.cycle = options.snapshot?.cycle ?? 0;
  }

  get record(): MatchRecord {
    return this.session.record;
  }

  get finished(): boolean {
    return this.phase === "finished";
  }

  start(): void {
    if (this.phase !== null) return;
    for (const seat of this.humans()) this.sendWelcome(seat.id);
    if (this.session.finished) this.enter("finished", this.io.now(), []);
    else this.enter("watch", this.io.now(), []);
  }

  stop(): void {
    this.cancelTimer?.();
    this.cancelTimer = null;
  }

  snapshot(): RoomSnapshot {
    return {
      seed: this.seed,
      cycle: this.cycle,
      session: this.session.snapshot(),
      botRng: { ...this.botRng },
      seats: this.seatInfos(),
    };
  }

  /** 切断・復帰を伝える。切断中の席は、代わりの思考が選ぶ */
  setConnected(playerId: PlayerId, connected: boolean): void {
    if (connected) this.away.delete(playerId);
    else this.away.add(playerId);
  }

  /** 復帰した人に、いまの状況を送り直す */
  sync(playerId: PlayerId): void {
    if (this.phase === null || !this.humans().some((s) => s.id === playerId)) return;
    this.sendWelcome(playerId);
    this.sendPhase(playerId, this.phase, []);
  }

  /** プレイヤーから届いたメッセージ。信用せず、形と時機を確かめてから受け取る */
  receive(playerId: PlayerId, message: unknown): void {
    if (!isObject(message) || message.type !== "choice") return;
    if (this.phase !== "choose" || message.cycle !== this.cycle) return;
    if (!this.humans().some((s) => s.id === playerId)) return;
    if (message.choice === null) {
      // 取り消し: 選んでいない状態に戻す
      delete this.choices[playerId];
      return;
    }
    if (!isObject(message.choice)) return;
    // 中身（形が正しいか、使える技か、届くか、進める先か）の検証は、解決のときに core が行う
    this.choices[playerId] = message.choice as unknown as Choice;
  }

  private humans(): Seat[] {
    return this.seats.filter((s) => s.brain === null);
  }

  private seatInfos(): SeatInfo[] {
    return this.seats.map((s) => ({
      id: s.id,
      characterId: s.characterId,
      weaponId: s.weaponId,
      name: s.name,
      isBot: s.brain !== null,
    }));
  }

  /** ボットの席と、切断中で選択を送っていない人の席 */
  private autoSeats(chosen: Choices<unknown>): BotSeat[] {
    const substitute = this.substitute;
    if (!substitute) return this.bots;
    const stand = this.humans()
      .filter((s) => this.away.has(s.id) && chosen[s.id] === undefined)
      .map((s) => ({ id: s.id, brain: substitute }));
    return [...this.bots, ...stand];
  }

  private random = (): number => nextFloat(this.botRng);

  private sendWelcome(playerId: PlayerId): void {
    this.io.send(playerId, {
      type: "welcome",
      you: playerId,
      seats: this.seatInfos(),
      config: this.rules.config,
      seed: this.seed,
    });
  }

  private sendPhase(playerId: PlayerId, phase: ClockPhase, events: GameEvent[]): void {
    this.io.send(playerId, {
      type: "phase",
      phase,
      cycle: this.cycle,
      startsAt: this.phaseStartsAt,
      endsAt: this.phaseStartsAt + this.duration(phase),
      view: this.session.view(playerId),
      // 外周で起きたことは本人にだけ、中央の戦闘は中央にいる人にだけ配る
      events: this.session.visibleEvents(playerId, events),
    });
  }

  private duration(phase: ClockPhase): number {
    const clock = this.rules.config.clock;
    switch (phase) {
      case "watch":
        return clock.watchBeats * clock.beatMs;
      case "choose":
        return (clock.thinkBeats + clock.countBeats) * clock.beatMs;
      case "action":
        // 「ドン」の拍は、結果を配ってから画面が動き出すまでの間（ま）
        return (clock.lockBeats + clock.actionBeats) * clock.beatMs;
      case "finished":
        return 0;
    }
  }

  private enter(phase: ClockPhase, startsAt: number, events: GameEvent[]): void {
    this.phase = phase;
    this.phaseStartsAt = startsAt;
    if (phase === "watch") this.onCycleStart?.();
    for (const seat of this.humans()) this.sendPhase(seat.id, phase, events);
    if (phase === "finished") {
      this.cancelTimer = null;
      this.onFinished?.();
      return;
    }
    // 段階の終わりは「前の段階の終わり + 長さ」で決める。タイマーの遅れを積み上げない。
    // 選ぶ段階だけ、通信の遅れを見込んで締め切りを少し待つ（次の段階の開始時刻はずらさない）
    const endsAt = startsAt + this.duration(phase);
    const grace = phase === "choose" ? this.rules.config.clock.graceMs : 0;
    const delay = Math.max(0, endsAt + grace - this.io.now());
    this.cancelTimer = this.io.setTimer(delay, () => this.leave(phase, endsAt));
  }

  private leave(phase: ClockPhase, at: number): void {
    switch (phase) {
      case "watch":
        this.enter("choose", at, []);
        return;
      case "choose": {
        const chosen = this.choices;
        this.choices = {};
        const auto = botChoices(this.session, this.autoSeats(chosen), this.random);
        this.enter("action", at, this.session.resolve({ ...chosen, ...auto }));
        return;
      }
      case "action":
        if (this.session.finished) {
          this.enter("finished", at, []);
        } else {
          this.cycle += 1;
          this.enter("watch", at, []);
        }
        return;
      case "finished":
        return;
    }
  }
}
