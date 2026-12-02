import type { BotBrain, MatchConfig } from "@brawl/core";
import { describe, expect, test } from "vitest";
import {
  GameRoom,
  type GameRoomIO,
  type GameRoomSnapshot,
  type ServerMessage,
} from "../src/index.ts";
import {
  characterOrder,
  config,
  content,
  FakeClock,
  idle,
  starterWeapons,
  walk,
  walker,
} from "./fixtures.ts";

/** 手で進められる時計と、送信・保存の記録 */
class FakeIO extends FakeClock implements GameRoomIO {
  sent: { to: string; message: ServerMessage }[] = [];
  saved: GameRoomSnapshot[] = [];

  send(to: string, message: ServerMessage): void {
    this.sent.push({ to, message });
  }

  save(snapshot: GameRoomSnapshot): void {
    // 実際の保存と同じく、写しを取る
    this.saved.push(JSON.parse(JSON.stringify(snapshot)));
  }

  randomSeed(): number {
    return 7;
  }

  of<T extends ServerMessage["type"]>(to: string, type: T) {
    return this.sent.flatMap((s) =>
      s.to === to && s.message.type === type
        ? [s.message as Extract<ServerMessage, { type: T }>]
        : [],
    );
  }

  last<T extends ServerMessage["type"]>(to: string, type: T) {
    const message = this.of(to, type).at(-1);
    if (!message) throw new Error(`${to} に ${type} が届いていません`);
    return message;
  }

  positionOf(to: string, id: string) {
    return this.last(to, "phase").view.players.find((p) => p.id === id)?.pos;
  }
}

function setup(
  options: { brain?: BotBrain; config?: MatchConfig; snapshot?: GameRoomSnapshot } = {},
) {
  const io = new FakeIO();
  const room = new GameRoom({
    io,
    content,
    config: options.config ?? config({ graceMs: 200 }),
    characterOrder,
    starterWeapons,
    createBot: () => options.brain ?? idle,
    botName: (n) => `ボット${n}`,
    defaultName: (n) => `プレイヤー${n}`,
    snapshot: options.snapshot ?? null,
  });
  return { io, room };
}

describe("ロビー", () => {
  test("最初に入った人が部屋主になり、空いているキャラが割り当てられる", () => {
    const { io, room } = setup();
    room.connect("tokenA");
    room.connect("tokenB");
    const lobby = io.last("tokenB", "lobby");
    expect(lobby).toMatchObject({ you: "p2", hostId: "p1", phase: "lobby", canStart: true });
    expect(lobby.members).toEqual([
      { id: "p1", name: "プレイヤー1", characterId: "a", weaponId: "a", connected: true },
      { id: "p2", name: "プレイヤー2", characterId: "b", weaponId: "b", connected: true },
    ]);
    // 合言葉（token）は、他の人に配る情報には含まれない
    expect(JSON.stringify(io.sent.map((s) => s.message))).not.toContain("token");
  });

  test("武器は自由に選べる。ほかの人と同じ武器でもよい。ない武器は無視する", () => {
    const { io, room } = setup();
    room.connect("tokenA");
    room.connect("tokenB");
    // 参加したときは、動物ごとの最初の武器を持っている
    expect(io.last("tokenB", "lobby").members.map((m) => m.weaponId)).toEqual(["a", "b"]);
    room.receive("tokenB", { type: "profile", weaponId: "a" });
    room.receive("tokenB", { type: "profile", weaponId: "いない" });
    const members = io.last("tokenA", "lobby").members;
    expect(members.map((m) => [m.characterId, m.weaponId])).toEqual([
      ["a", "a"],
      ["b", "a"],
    ]);
    // 動物を変えても、選んだ武器はそのまま
    room.receive("tokenB", { type: "profile", characterId: "d" });
    expect(io.last("tokenA", "lobby").members[1]).toMatchObject({
      characterId: "d",
      weaponId: "a",
    });
    // 選んだ武器は、試合の席にそのまま入る
    room.receive("tokenA", { type: "start" });
    const seats = io.last("tokenA", "welcome").seats;
    expect(seats.find((s) => s.id === "p2")).toMatchObject({ characterId: "d", weaponId: "a" });
  });

  test("名前とキャラを変えられる。他の人が選んだキャラは選べない", () => {
    const { io, room } = setup();
    room.connect("tokenA");
    room.connect("tokenB");
    room.receive("tokenB", {
      type: "profile",
      name: "  もろみそ先生のともだち1234567  ",
      characterId: "d",
    });
    room.receive("tokenB", { type: "profile", characterId: "a" });
    room.receive("tokenB", { type: "profile", characterId: "いない" });
    const me = io.last("tokenA", "lobby").members.find((m) => m.id === "p2");
    expect(me).toMatchObject({ name: "もろみそ先生のともだち1", characterId: "d" });
  });

  test("ロビーで抜けた人は席を空け、部屋主は次の人に移る", () => {
    const { io, room } = setup();
    room.connect("tokenA");
    room.connect("tokenB");
    room.disconnect("tokenA");
    const lobby = io.last("tokenB", "lobby");
    expect(lobby.hostId).toBe("p2");
    expect(lobby.members.map((m) => m.id)).toEqual(["p2"]);
  });

  test("満員、またはキャラが残っていない部屋には入れない", () => {
    const { io, room } = setup();
    for (const token of ["t1", "t2", "t3", "t4", "t5"]) room.connect(token);
    expect(io.last("t5", "error")).toEqual({ type: "error", code: "full" });
    expect(io.last("t1", "lobby").members).toHaveLength(4);
  });

  test("開始できるのは部屋主だけ。1人でボットもいなければ開始できない", () => {
    const { io, room } = setup();
    room.connect("tokenA");
    room.connect("tokenB");
    room.receive("tokenB", { type: "start" });
    expect(room.isPlaying).toBe(false);
    room.receive("tokenB", { type: "options", fillBots: false });
    expect(io.last("tokenA", "lobby").fillBots).toBe(true);

    room.disconnect("tokenB");
    room.receive("tokenA", { type: "options", fillBots: false });
    expect(io.last("tokenA", "lobby").canStart).toBe(false);
    room.receive("tokenA", { type: "start" });
    expect(room.isPlaying).toBe(false);

    room.receive("tokenA", { type: "options", fillBots: true });
    room.receive("tokenA", { type: "start" });
    expect(room.isPlaying).toBe(true);
  });

  test("時計合わせの ping に、サーバーの時刻を返す", () => {
    const { io, room } = setup();
    io.time = 5000;
    room.receive("誰でも", { type: "ping", t: 123 });
    expect(io.last("誰でも", "pong")).toEqual({ type: "pong", t: 123, serverTime: 5000 });
  });
});

describe("試合", () => {
  function started(brain: BotBrain = idle) {
    const context = setup({ brain });
    context.room.connect("tokenA");
    context.room.connect("tokenB");
    context.room.receive("tokenA", { type: "start" });
    return context;
  }

  /** p1 が1歩で行ける、横のマス */
  function stepFor(io: FakeIO) {
    const start = io.positionOf("tokenA", "p1");
    if (!start) throw new Error("位置がありません");
    return { start, to: { x: start.x === 0 ? 1 : 7, y: start.y } };
  }

  test("ボットで4人まで埋めて始まり、全員に同じ時計が配られる", () => {
    const { io } = started();
    const welcome = io.last("tokenA", "welcome");
    expect(welcome.seats.map((s) => [s.id, s.characterId, s.isBot])).toEqual([
      ["p1", "a", false],
      ["p2", "b", false],
      ["b1", "c", true],
      ["b2", "d", true],
    ]);
    expect(io.last("tokenB", "welcome").you).toBe("p2");
    io.advance(16_000);
    const a = io.of("tokenA", "phase").map((p) => [p.phase, p.startsAt, p.endsAt]);
    const b = io.of("tokenB", "phase").map((p) => [p.phase, p.startsAt, p.endsAt]);
    expect(a).toEqual(b);
    expect(a).toEqual([
      ["watch", 0, 4000],
      ["choose", 4000, 11_000],
      ["action", 11_000, 16_000],
      ["watch", 16_000, 20_000],
    ]);
    expect(io.last("tokenA", "lobby").phase).toBe("playing");
  });

  test("自分の行動だけが自分の席に効く（他人の席は動かせない）", () => {
    const { io, room } = started();
    const { to } = stepFor(io);
    const before = io.positionOf("tokenA", "p2");
    io.advance(4000);
    room.receive("tokenA", { type: "choice", cycle: 0, choice: walk(to) });
    io.advance(7300);
    expect(io.positionOf("tokenB", "p1")).toEqual(to);
    expect(io.positionOf("tokenB", "p2")).toEqual(before);
  });

  test("締め切りを少し過ぎた選択は、猶予の間だけ受け付ける", () => {
    const late = started();
    const { to } = stepFor(late.io);
    late.io.advance(11_100);
    late.room.receive("tokenA", { type: "choice", cycle: 0, choice: walk(to) });
    late.io.advance(100);
    expect(late.io.positionOf("tokenA", "p1")).toEqual(to);
    // 次の段階の開始時刻は、猶予のぶんずれない
    expect(late.io.last("tokenA", "phase")).toMatchObject({ phase: "action", startsAt: 11_000 });

    const tooLate = started();
    const second = stepFor(tooLate.io);
    tooLate.io.advance(11_300);
    tooLate.room.receive("tokenA", { type: "choice", cycle: 0, choice: walk(second.to) });
    tooLate.io.advance(100);
    expect(tooLate.io.positionOf("tokenA", "p1")).toEqual(second.start);
  });

  test("切断した人はボットが代行し、戻ると自分で操作できる", () => {
    const { io, room } = started(walker);
    const start = io.positionOf("tokenA", "p2");
    const mine = io.positionOf("tokenA", "p1");
    room.disconnect("tokenB");
    expect(io.last("tokenA", "lobby").members.find((m) => m.id === "p2")?.connected).toBe(false);
    io.advance(11_300);
    // 代行が動かしたので、開始位置から動いている。つながっている p1 は動いていない
    expect(io.positionOf("tokenA", "p2")).not.toEqual(start);
    expect(io.positionOf("tokenA", "p1")).toEqual(mine);

    const before = io.sent.length;
    io.advance(200);
    room.connect("tokenB");
    const resent = io.sent.slice(before).filter((s) => s.to === "tokenB");
    expect(resent.map((s) => s.message.type)).toEqual(["welcome", "phase", "lobby"]);
    expect(io.last("tokenB", "phase")).toMatchObject({
      phase: "action",
      startsAt: 11_000,
      endsAt: 16_000,
    });

    // 戻った後のサイクルでは、代行は動かさない
    io.advance(600);
    const resumed = io.positionOf("tokenA", "p2");
    io.advance(15_200);
    expect(io.last("tokenA", "phase")).toMatchObject({ phase: "action", cycle: 1 });
    expect(io.positionOf("tokenA", "p2")).toEqual(resumed);
  });

  test("試合中の部屋には途中参加できない", () => {
    const { io, room } = started();
    room.connect("tokenC");
    expect(io.last("tokenC", "error")).toEqual({ type: "error", code: "inGame" });
    expect(io.of("tokenC", "phase")).toEqual([]);
  });

  test("決着するとロビーに戻り、切断したままの人は部屋から外れる", () => {
    const { io, room } = started();
    room.disconnect("tokenB");
    io.advance(60_000);
    expect(io.last("tokenA", "phase").phase).toBe("finished");
    expect(room.isPlaying).toBe(false);
    const lobby = io.last("tokenA", "lobby");
    expect(lobby.phase).toBe("lobby");
    expect(lobby.members.map((m) => m.id)).toEqual(["p1"]);
    // もう一度始められる
    room.receive("tokenA", { type: "start" });
    expect(room.isPlaying).toBe(true);
  });

  test("試合の記録は、決着してロビーに戻った後も取れる", () => {
    const { io, room } = setup();
    room.connect("tokenA");
    expect(room.record).toBeNull();
    room.receive("tokenA", { type: "start" });
    expect(room.record?.seed).toBe(7);
    io.advance(60_000);
    expect(room.isPlaying).toBe(false);
    expect(room.record?.seed).toBe(7);
    expect(room.record?.cycles.length).toBeGreaterThan(0);
  });
});

describe("状態の保存と再開", () => {
  const long = () => config({ maxCycles: 6, graceMs: 200 });

  test("サイクルの始まりごとに保存され、作り直された部屋はそこから続く", () => {
    const first = setup({ config: long() });
    first.room.connect("tokenA");
    first.room.connect("tokenB");
    first.room.receive("tokenA", { type: "start" });
    const start = first.io.positionOf("tokenA", "p1");
    if (!start) throw new Error("位置がありません");
    const to = { x: start.x === 0 ? 2 : 6, y: start.y };
    first.io.advance(4000);
    first.room.receive("tokenA", { type: "choice", cycle: 0, choice: walk(to) });
    first.io.advance(14_000);
    expect(first.io.saved.map((s) => s.room?.cycle)).toEqual([0, 1]);

    // 部屋が作り直された（保存した内容だけが残っている）
    const snapshot = first.io.saved.at(-1);
    const second = setup({ config: long(), ...(snapshot ? { snapshot } : {}) });
    expect(second.room.isPlaying).toBe(true);
    second.room.connect("tokenA");
    const phase = second.io.last("tokenA", "phase");
    expect(phase).toMatchObject({ phase: "watch", cycle: 1 });
    expect(phase.view.players.find((p) => p.id === "p1")?.pos).toEqual(to);
    expect(second.io.last("tokenA", "welcome").seats).toHaveLength(4);

    // そのまま最後まで進む
    second.io.advance(100_000);
    expect(second.io.last("tokenA", "phase").phase).toBe("finished");
    expect(second.io.saved.at(-1)).toMatchObject({ phase: "lobby", room: null });
  });

  test("ロビーの途中で作り直された部屋は、空の部屋からやり直す", () => {
    const first = setup();
    first.room.connect("tokenA");
    first.room.receive("tokenA", { type: "start" });
    first.io.advance(60_000);
    const snapshot = first.io.saved.at(-1);
    const second = setup(snapshot ? { snapshot } : {});
    expect(second.room.isPlaying).toBe(false);
    second.room.connect("tokenB");
    expect(second.io.last("tokenB", "lobby")).toMatchObject({ you: "p1", hostId: "p1" });
  });
});
