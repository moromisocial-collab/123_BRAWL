import { describe, expect, test } from "vitest";
import { Room, type RoomIO, type ServerMessage } from "../src/index.ts";
import { config, content, FakeClock, idle, walk } from "./fixtures.ts";

class FakeIO extends FakeClock implements RoomIO {
  sent: { to: string; message: ServerMessage }[] = [];

  send(to: string, message: ServerMessage): void {
    this.sent.push({ to, message });
  }

  phases(to: string) {
    return this.sent.flatMap((s) => (s.to === to && s.message.type === "phase" ? [s.message] : []));
  }

  positionOf(id: string) {
    return this.phases("human")
      .at(-1)
      ?.view.players.find((p) => p.id === id)?.pos;
  }
}

function setup() {
  const io = new FakeIO();
  const room = new Room({
    io,
    rules: { content, config: config({ maxCycles: 2 }) },
    seed: 3,
    seats: [
      { id: "human", characterId: "a", weaponId: "a", name: "あなた", brain: null },
      { id: "bot", characterId: "b", weaponId: "b", name: "ボット", brain: idle },
    ],
  });
  return { io, room };
}

/** 開始位置から1歩で行ける、横のマス */
function stepFrom(io: FakeIO) {
  const start = io.positionOf("human");
  if (!start) throw new Error("位置がありません");
  return { start, to: { x: start.x === 0 ? 1 : 7, y: start.y } };
}

describe("進行役の時計", () => {
  test("8拍子（見る4 → 選ぶ7 → ドン1 + 動く4）で段階が進む", () => {
    const { io, room } = setup();
    room.start();
    io.advance(16_000);
    const phases = io.phases("human");
    expect(phases.map((p) => [p.phase, p.startsAt, p.endsAt])).toEqual([
      ["watch", 0, 4000],
      ["choose", 4000, 11_000],
      ["action", 11_000, 16_000],
      ["watch", 16_000, 20_000],
    ]);
    expect(phases.map((p) => p.cycle)).toEqual([0, 0, 0, 1]);
  });

  test("最初に設定と席の一覧を配る。ボットの席には何も送らない", () => {
    const { io, room } = setup();
    room.start();
    expect(io.sent[0]).toMatchObject({
      to: "human",
      message: { type: "welcome", you: "human", seed: 3 },
    });
    io.advance(20_000);
    expect(io.sent.every((s) => s.to === "human")).toBe(true);
  });

  test("サイクル数の上限で決着し、時計が止まる", () => {
    const { io, room } = setup();
    room.start();
    io.advance(60_000);
    const phases = io.phases("human");
    expect(phases.at(-1)?.phase).toBe("finished");
    expect(phases.at(-1)?.view.result?.reason).toBe("timeLimit");
    expect(phases.filter((p) => p.phase === "watch")).toHaveLength(2);
    expect(room.record.cycles).toHaveLength(2);
  });
});

describe("選択の受け取り", () => {
  test("選ぶ段階の間は何度でも選び直せて、最後の選択が採用される", () => {
    const { io, room } = setup();
    room.start();
    const { start } = stepFrom(io);
    const step = start.x === 0 ? 1 : -1;
    const choose = (dx: number) =>
      room.receive("human", {
        type: "choice",
        cycle: 0,
        choice: walk({ x: start.x + dx * step, y: start.y }),
      });
    io.advance(4000);
    choose(1);
    io.advance(3000);
    choose(2);
    io.advance(4000);
    expect(io.phases("human").at(-1)?.phase).toBe("action");
    expect(io.positionOf("human")).toEqual({ x: start.x + 2 * step, y: start.y });
  });

  test("「見る」拍の間に届いた選択は受け取らない", () => {
    const { io, room } = setup();
    room.start();
    const { start, to } = stepFrom(io);
    io.advance(1000);
    room.receive("human", { type: "choice", cycle: 0, choice: walk(to) });
    io.advance(10_500);
    expect(io.phases("human").at(-1)?.phase).toBe("action");
    expect(io.positionOf("human")).toEqual(start);
  });

  test("サイクルが合わない選択、他人の席の選択、形のおかしい選択は無視する", () => {
    const { io, room } = setup();
    room.start();
    const { start, to } = stepFrom(io);
    io.advance(4000);
    const choice = walk(to);
    room.receive("human", { type: "choice", cycle: 9, choice });
    room.receive("bot", { type: "choice", cycle: 0, choice });
    room.receive("stranger", { type: "choice", cycle: 0, choice });
    room.receive("human", "こんにちは");
    room.receive("human", { type: "choice", cycle: 0, choice: null });
    io.advance(7000);
    expect(io.phases("human").at(-1)?.phase).toBe("action");
    expect(io.positionOf("human")).toEqual(start);
    expect(io.positionOf("bot")).not.toEqual(to);
  });

  test("止めると、それ以上は進まない", () => {
    const { io, room } = setup();
    room.start();
    io.advance(3500);
    room.stop();
    const count = io.sent.length;
    io.advance(60_000);
    expect(io.sent).toHaveLength(count);
  });
});

describe("外周のある試合", () => {
  function outerSetup() {
    const io = new FakeIO();
    const room = new Room({
      io,
      rules: { content, config: config({ maxCycles: 8, outer: true }) },
      seed: 5,
      seats: [
        { id: "human", characterId: "a", weaponId: "a", name: "あなた", brain: null },
        { id: "other", characterId: "b", weaponId: "b", name: "もうひとり", brain: null },
        { id: "bot", characterId: "c", weaponId: "c", name: "ボット", brain: idle },
      ],
    });
    return { io, room };
  }

  test("外周から始まり、最初の1手を送ると、その床へ入る", () => {
    const { io, room } = outerSetup();
    room.start();
    io.advance(4000);
    const view = io.phases("human").at(-1)?.view;
    expect(view?.place).toBe("outer");
    const move = view?.outer.moves[0];
    if (move?.choice.kind !== "go") throw new Error("選べる床がありません");
    room.receive("human", { type: "choice", cycle: 0, choice: move.choice });
    io.advance(7000);
    const after = io.phases("human").at(-1);
    expect(after?.phase).toBe("action");
    expect(after?.view.me.floor).toEqual({ x: move.choice.x, y: move.choice.y });
  });

  test("外周で起きたことは、本人にだけ配る", () => {
    const { io, room } = outerSetup();
    room.start();
    io.advance(11_000);
    const mine = io.phases("human").at(-1)?.events ?? [];
    const theirs = io.phases("other").at(-1)?.events ?? [];
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((e) => !("player" in e) || e.player === "human")).toBe(true);
    expect(theirs.every((e) => !("player" in e) || e.player === "other")).toBe(true);
  });

  test("床がすべて片付けられて全員が箱の中に入り、最後まで進む", () => {
    const { io, room } = outerSetup();
    room.start();
    // 4サイクル目の終わりに、残りの床がすべて片付けられる。全員が箱の中にいる
    io.advance(4 * 16_000);
    const view = io.phases("human").at(-1)?.view;
    expect(view?.outer.floors).toEqual([]);
    expect(view?.place).toBe("center");
    expect(view?.players.every((p) => p.place === "center")).toBe(true);
    io.advance(8 * 16_000);
    expect(room.finished).toBe(true);
    expect(io.phases("human").at(-1)?.view.result?.reason).toBe("timeLimit");
  });
});
