import type { BotBrain, ContentDb, MatchConfig, PlayerId } from "@brawl/core";
import type { LobbyMember, RoomErrorCode, ServerMessage } from "./protocol.ts";
import { Room, type RoomSnapshot, type Seat } from "./room.ts";
import type { MatchRecord } from "./session.ts";

/**
 * 部屋が外の世界とやりとりする手段。
 * token は「接続してきた本人だけが知っている合言葉」。他の人には配らない。
 */
export interface GameRoomIO {
  now(): number;
  setTimer(delayMs: number, callback: () => void): () => void;
  send(token: string, message: ServerMessage): void;
  /** 状態を保存する。部屋が作り直されたときに、ここから続ける */
  save(snapshot: GameRoomSnapshot): void;
  /** 試合ごとのシードを決める */
  randomSeed(): number;
}

interface Member {
  /** 全員に見える席の名前（p1, p2, …） */
  id: PlayerId;
  token: string;
  name: string;
  characterId: string;
  weaponId: string;
  connected: boolean;
}

export interface GameRoomSnapshot {
  // 状態の形が変わったら上げる。古い保存は読まずに、空の部屋から始める
  version: 3;
  phase: "lobby" | "playing";
  members: Member[];
  hostId: PlayerId | null;
  fillBots: boolean;
  nextNumber: number;
  room: RoomSnapshot | null;
}

export interface GameRoomOptions {
  io: GameRoomIO;
  content: ContentDb;
  config: MatchConfig;
  /** キャラを並べる順（空いているキャラを割り当てるときに使う） */
  characterOrder: readonly string[];
  /** 動物ごとの、最初に持たせる武器（参加したときと、ボットに使う） */
  starterWeapons: Readonly<Record<string, string>>;
  createBot: () => BotBrain;
  botName: (index: number) => string;
  defaultName: (index: number) => string;
  snapshot?: GameRoomSnapshot | null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function copy<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * 1つの部屋。ロビー（参加・名前・キャラ選択・開始）と、試合中の接続（切断・復帰）を受け持つ。
 * 試合そのものは Room に任せる。ブラウザにも Cloudflare にも依存しない。
 */
export class GameRoom {
  private readonly io: GameRoomIO;
  private readonly options: GameRoomOptions;
  private members: Member[] = [];
  private hostId: PlayerId | null = null;
  private fillBots = true;
  private nextNumber = 1;
  private phase: "lobby" | "playing" = "lobby";
  private room: Room | null = null;
  /** 直前に終わった試合の記録（ロビーに戻った後も、結果の画面から写せるように残す） */
  private lastRecord: MatchRecord | null = null;

  constructor(options: GameRoomOptions) {
    this.io = options.io;
    this.options = options;
    const snapshot = options.snapshot;
    if (snapshot?.version !== 3) return;
    this.fillBots = snapshot.fillBots;
    // ロビーの途中で作り直された場合は、空の部屋からやり直す（入り直した人が新しく席を取る）
    if (snapshot.phase !== "playing" || !snapshot.room) return;
    // 試合中に作り直された場合は、保存した時点から続ける。全員いったん切断扱いにして、戻るまでボットが代行する
    this.members = copy(snapshot.members).map((m) => ({ ...m, connected: false }));
    this.hostId = snapshot.hostId;
    this.nextNumber = snapshot.nextNumber;
    this.phase = "playing";
    this.room = this.createRoom(snapshot.room.seed, snapshot.room);
    for (const member of this.members) this.room.setConnected(member.id, false);
    this.room.start();
  }

  get isPlaying(): boolean {
    return this.phase === "playing";
  }

  /** いまの試合（なければ、直前に終わった試合）の記録。まだ1試合もしていなければ null */
  get record(): MatchRecord | null {
    return this.room?.record ?? this.lastRecord;
  }

  /** 誰かがつながった */
  connect(token: string): void {
    const known = this.members.find((m) => m.token === token);
    if (known) {
      known.connected = true;
      if (this.phase === "playing" && this.room) {
        this.room.setConnected(known.id, true);
        this.room.sync(known.id);
      }
      this.broadcastLobby();
      return;
    }
    if (this.phase === "playing") {
      this.refuse(token, "inGame");
      return;
    }
    const characterId = this.freeCharacter();
    if (this.members.length >= this.options.config.lobby.maxPlayers || !characterId) {
      this.refuse(token, "full");
      return;
    }
    const number = this.nextNumber++;
    const member: Member = {
      id: `p${number}`,
      token,
      name: this.options.defaultName(number),
      characterId,
      weaponId: this.starterWeapon(characterId),
      connected: true,
    };
    this.members.push(member);
    this.hostId ??= member.id;
    this.broadcastLobby();
  }

  /** 誰かの接続が切れた */
  disconnect(token: string): void {
    const member = this.members.find((m) => m.token === token);
    if (!member) return;
    if (this.phase === "playing") {
      member.connected = false;
      this.room?.setConnected(member.id, false);
    } else {
      this.remove(member);
    }
    this.broadcastLobby();
  }

  /** 届いたメッセージ。信用せず、形・立場・時機を確かめてから受け取る */
  receive(token: string, message: unknown): void {
    if (!isObject(message)) return;
    if (message.type === "ping") {
      if (typeof message.t === "number") {
        this.io.send(token, { type: "pong", t: message.t, serverTime: this.io.now() });
      }
      return;
    }
    const member = this.members.find((m) => m.token === token);
    if (!member) return;
    switch (message.type) {
      case "choice":
        this.room?.receive(member.id, message);
        return;
      case "profile":
        if (this.phase !== "lobby") return;
        this.applyProfile(member, message);
        this.broadcastLobby();
        return;
      case "options":
        if (this.phase !== "lobby" || member.id !== this.hostId) return;
        if (typeof message.fillBots === "boolean") this.fillBots = message.fillBots;
        this.broadcastLobby();
        return;
      case "start":
        if (this.phase !== "lobby" || member.id !== this.hostId || !this.canStart()) return;
        this.startMatch();
        return;
      default:
        return;
    }
  }

  // ───────── ロビー ─────────

  private taken(except?: Member): Set<string> {
    return new Set(this.members.filter((m) => m !== except).map((m) => m.characterId));
  }

  /** まだ誰も選んでいないキャラ（重複が許される設定なら先頭のキャラ） */
  private freeCharacter(): string | undefined {
    const order = this.options.characterOrder;
    if (this.options.config.lobby.allowDuplicateCharacters) return order[0];
    const taken = this.taken();
    return order.find((id) => !taken.has(id));
  }

  private starterWeapon(characterId: string): string {
    const weapon = this.options.starterWeapons[characterId];
    if (weapon && this.options.content.weapons[weapon]) return weapon;
    return Object.keys(this.options.content.weapons)[0] ?? "";
  }

  private applyProfile(member: Member, message: Record<string, unknown>): void {
    const lobby = this.options.config.lobby;
    if (typeof message.name === "string") {
      const name = message.name.trim().slice(0, lobby.nameMaxLength);
      if (name) member.name = name;
    }
    const characterId = message.characterId;
    if (typeof characterId === "string" && this.options.content.characters[characterId]) {
      if (lobby.allowDuplicateCharacters || !this.taken(member).has(characterId)) {
        member.characterId = characterId;
      }
    }
    // 武器は、ほかの人と同じものを選んでよい
    const weaponId = message.weaponId;
    if (typeof weaponId === "string" && this.options.content.weapons[weaponId]) {
      member.weaponId = weaponId;
    }
  }

  private remove(member: Member): void {
    this.members = this.members.filter((m) => m !== member);
    if (this.hostId === member.id) this.hostId = this.members[0]?.id ?? null;
  }

  /** ボットに割り当てるキャラ。人が選んでいないものを順に使う */
  private botCharacters(): string[] {
    if (!this.fillBots) return [];
    const lobby = this.options.config.lobby;
    const need = Math.max(0, lobby.botFillTo - this.members.length);
    const taken = this.taken();
    const free = this.options.characterOrder.filter(
      (id) => lobby.allowDuplicateCharacters || !taken.has(id),
    );
    return free.slice(0, need);
  }

  private canStart(): boolean {
    return this.members.length + this.botCharacters().length >= 2;
  }

  private broadcastLobby(): void {
    if (this.hostId === null) return;
    const members: LobbyMember[] = this.members.map((m) => ({
      id: m.id,
      name: m.name,
      characterId: m.characterId,
      weaponId: m.weaponId,
      connected: m.connected,
    }));
    for (const member of this.members) {
      if (!member.connected) continue;
      this.io.send(member.token, {
        type: "lobby",
        you: member.id,
        hostId: this.hostId,
        phase: this.phase,
        members,
        fillBots: this.fillBots,
        canStart: this.canStart(),
        allowDuplicateCharacters: this.options.config.lobby.allowDuplicateCharacters,
      });
    }
  }

  private refuse(token: string, code: RoomErrorCode): void {
    this.io.send(token, { type: "error", code });
  }

  // ───────── 試合 ─────────

  private seats(bots: readonly { characterId: string; weaponId: string }[]): Seat[] {
    const humans: Seat[] = this.members.map((m) => ({
      id: m.id,
      characterId: m.characterId,
      weaponId: m.weaponId,
      name: m.name,
      brain: null,
    }));
    const botSeats: Seat[] = bots.map((bot, index) => ({
      id: `b${index + 1}`,
      characterId: bot.characterId,
      weaponId: bot.weaponId,
      name: this.options.botName(index + 1),
      brain: this.options.createBot(),
    }));
    return [...humans, ...botSeats];
  }

  private createRoom(seed: number, snapshot?: RoomSnapshot): Room {
    const bots = snapshot
      ? snapshot.seats
          .filter((s) => s.isBot)
          .map((s) => ({ characterId: s.characterId, weaponId: s.weaponId }))
      : this.botCharacters().map((characterId) => ({
          characterId,
          weaponId: this.starterWeapon(characterId),
        }));
    return new Room({
      rules: { config: this.options.config, content: this.options.content },
      seats: this.seats(bots),
      seed,
      substitute: this.options.createBot(),
      onCycleStart: () => this.save(),
      onFinished: () => this.finishMatch(),
      ...(snapshot ? { snapshot } : {}),
      io: {
        now: () => this.io.now(),
        setTimer: (delayMs, callback) => this.io.setTimer(delayMs, callback),
        send: (playerId, message) => {
          const member = this.members.find((m) => m.id === playerId);
          if (member?.connected) this.io.send(member.token, message);
        },
      },
    });
  }

  private startMatch(): void {
    this.phase = "playing";
    this.room = this.createRoom(this.io.randomSeed());
    this.broadcastLobby();
    this.room.start();
  }

  /** 決着したらロビーに戻る。切断したままの人は部屋から外す */
  private finishMatch(): void {
    this.phase = "lobby";
    this.lastRecord = this.room?.record ?? this.lastRecord;
    this.room = null;
    for (const member of this.members.filter((m) => !m.connected)) this.remove(member);
    this.save();
    this.broadcastLobby();
  }

  private save(): void {
    this.io.save({
      version: 3,
      phase: this.phase,
      members: copy(this.members),
      hostId: this.hostId,
      fillBots: this.fillBots,
      nextNumber: this.nextNumber,
      // ロビーに戻った後は、終わった試合を持ち越さない
      room: this.phase === "playing" ? (this.room?.snapshot() ?? null) : null,
    });
  }
}
