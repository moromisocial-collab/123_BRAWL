import { describe, expect, test } from "vitest";
import {
  boxDistance,
  cellAt,
  createOuter,
  createRng,
  createRound,
  eventsFor,
  type FloorKind,
  outerSteps,
  playerView,
  standingFloors,
  throwInDamage,
} from "../src/index.ts";
import {
  attack,
  COMMON_REWARDS,
  char,
  enter,
  eventsOf,
  f,
  flat,
  go,
  mapFrom,
  OUTER,
  outerFrom,
  pick,
  playerOf,
  rulesWith,
  run,
  stateWith,
  stay,
  v,
} from "./helpers.ts";

/** 箱の中（中央）は 5×5 の平地 */
const map = flat(5, 5);
const heavy = char("heavy", { weight: 5 });
/** お片付けが起きない設定（床の出来事と動きだけを確かめる） */
const rules = rulesWith([char("a"), char("b"), heavy], map, { startLevel: 1 });
/** 毎サイクル、予告が1枚ずつ増える設定（1枚、2枚、…） */
const tidying = rulesWith(
  [char("a"), char("b")],
  map,
  { startLevel: 1 },
  { outer: { tidy: { first: 1, growth: 1, lastCycle: 0 } } },
);

const kindsOf = (rows: string[]) => outerFrom(rows).floors.map((floor) => floor.kind);

describe("外周の生成", () => {
  const config = { ...OUTER, width: 15, depth: 9, boxWidth: 3, boxDepth: 3 };
  const count = (kinds: FloorKind[], kind: FloorKind) => kinds.filter((k) => k === kind).length;

  test("同じシードなら同じ外周になる", () => {
    expect(createOuter(config, createRng(8))).toEqual(createOuter(config, createRng(8)));
    expect(createOuter(config, createRng(8))).not.toEqual(createOuter(config, createRng(9)));
  });

  test("場の真ん中にお片付け箱があり、そのまわりに床が並ぶ", () => {
    const outer = createOuter(config, createRng(3));
    expect(outer.box).toEqual({ x: 6, y: 3, width: 3, depth: 3 });
    expect(outer.floors).toHaveLength(135);
    expect(standingFloors(outer)).toHaveLength(126);
    expect(outer.clearedAt).toBeNull();
    // 箱のマスには、床がない
    expect(outer.floors[4 * 15 + 7]).toEqual({
      kind: "empty",
      tier: null,
      taken: true,
      tidy: "gone",
    });
  });

  test("床の種類を、割合どおりに割り振る（豪華な箱がなければ、126枚で モンスター57・箱50・回復19）", () => {
    const plain = { ...config, jackpots: 0 };
    const outer = createOuter(plain, createRng(3));
    const kinds = standingFloors(outer).map(
      (ref) => outer.floors[ref.y * 15 + ref.x]?.kind ?? "empty",
    );
    expect([count(kinds, "mob"), count(kinds, "box"), count(kinds, "heal")]).toEqual([57, 50, 19]);
    expect(outer.floors.every((floor) => (floor.kind === "mob") === (floor.tier !== null))).toBe(
      true,
    );
  });

  test("豪華な箱は決めた数だけ、箱から遠い側の半分に置く", () => {
    for (let seed = 1; seed <= 20; seed++) {
      const outer = createOuter(config, createRng(seed));
      const refs = standingFloors(outer);
      const of = (kind: FloorKind) =>
        refs.filter((ref) => outer.floors[ref.y * 15 + ref.x]?.kind === kind);
      expect(of("jackpot")).toHaveLength(2);
      // いちばん遠い床は、箱までの距離9。遠い側の半分は、距離5以上
      for (const ref of of("jackpot")) {
        expect(boxDistance(outer.box, ref)).toBeGreaterThanOrEqual(5);
      }
    }
  });

  test("箱から遠い床ほど、強い雑魚が出る", () => {
    const sorted = {
      ...config,
      floorWeights: { mob: 1, box: 0, heal: 0 },
      jackpots: 0,
      mobWeights: {
        near: { weak: 1, mid: 0, strong: 0 },
        far: { weak: 0, mid: 0, strong: 1 },
      },
    };
    const outer = createOuter(sorted, createRng(5));
    const tierAt = (x: number, y: number) => outer.floors[y * 15 + x]?.tier;
    // 箱のすぐ隣は弱い雑魚だけ、いちばん遠い角は強い雑魚だけ
    expect(tierAt(5, 4)).toBe("weak");
    expect(tierAt(7, 2)).toBe("weak");
    expect(tierAt(0, 0)).toBe("strong");
    expect(tierAt(14, 8)).toBe("strong");
  });

  test("広さが0なら、外周はない", () => {
    const outer = createOuter(OUTER, createRng(1));
    expect(outer.floors).toEqual([]);
    expect(outer.clearedAt).toBe(0);
  });

  test("ラウンドは、全員が外周にいて、まだどの床にも入っていない状態で始まる", () => {
    const withOuter = rulesWith(
      [char("a"), char("b"), heavy],
      map,
      { startLevel: 1 },
      { outer: { width: 7, depth: 5, boxWidth: 1, boxDepth: 1 } },
    );
    const setup = {
      players: [
        { id: "p1", characterId: "a", weaponId: "a" },
        { id: "p2", characterId: "b", weaponId: "b" },
        { id: "p3", characterId: "heavy", weaponId: "heavy" },
      ],
    };
    const state = createRound(setup, withOuter, createRng(4));
    expect(state).toEqual(createRound(setup, withOuter, createRng(4)));
    expect(state.players.every((p) => p.place === "outer" && p.floor === null)).toBe(true);
    expect(state.players.every((p) => p.level === 1 && p.xp === 0 && p.offer === null)).toBe(true);
    expect(state.outer.width).toBe(7);
    expect(standingFloors(state.outer)).toHaveLength(34);
  });
});

describe("箱までの距離と、失う体力", () => {
  test("距離は、箱までのマスの数（上下左右で数える。箱の隣が1）", () => {
    const box = { x: 6, y: 3, width: 3, depth: 3 };
    expect(boxDistance(box, f(5, 4))).toBe(1);
    expect(boxDistance(box, f(7, 2))).toBe(1);
    expect(boxDistance(box, f(5, 2))).toBe(2);
    expect(boxDistance(box, f(0, 4))).toBe(6);
    expect(boxDistance(box, f(0, 0))).toBe(9);
    expect(boxDistance(box, f(14, 8))).toBe(9);
    expect(boxDistance(box, f(7, 4))).toBe(0);
  });

  test("箱の隣からは0。そこから2マス遠ざかるごとに1", () => {
    const loss = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => throwInDamage(OUTER, d));
    expect(loss).toEqual([0, 1, 1, 2, 2, 3, 3, 4, 4]);
  });
});

describe("外周で選べる動き", () => {
  test("最初の1手は、残っている床のどれでも選べる", () => {
    const state = stateWith(
      rules,
      [
        { id: "a", waiting: true },
        { id: "b", waiting: true },
      ],
      outerFrom(["wj#", "bxh"]),
    );
    expect(outerSteps(state, playerOf(state, "a"))).toEqual([
      go(0, 0),
      go(1, 0),
      go(0, 1),
      go(2, 1),
    ]);
  });

  test("その後は、上下左右の隣の床・とどまる・箱へ飛び込む。片付けられた所と箱のマスには入れない", () => {
    const outer = outerFrom(["wmb", "h#b", "x.j"]);
    const at = (x: number, y: number) => {
      const state = stateWith(rules, [{ id: "a", floor: f(x, y) }, { id: "b" }], outer);
      return outerSteps(state, playerOf(state, "a"));
    };
    // 順は、奥・右・手前・左
    expect(at(0, 0)).toEqual([go(1, 0), go(0, 1), stay, enter]);
    expect(at(1, 0)).toEqual([go(2, 0), go(0, 0), stay, enter]);
    // (0,1) の手前は、片付けられている
    expect(at(0, 1)).toEqual([go(0, 0), stay, enter]);
    expect(at(1, 2)).toEqual([go(2, 2), stay, enter]);
  });

  test("引き返せる", () => {
    const state = stateWith(rules, [{ id: "a", floor: f(0, 0) }, { id: "b" }], outerFrom(["..#"]));
    const there = run(state, { a: go(1, 0) }, rules).state;
    expect(playerOf(there, "a").floor).toEqual(f(1, 0));
    const back = run(there, { a: go(0, 0) }, rules).state;
    expect(playerOf(back, "a").floor).toEqual(f(0, 0));
  });

  test("選べない床を選ぶか、何も選ばなければ、とどまる", () => {
    const state = stateWith(rules, [{ id: "a", floor: f(0, 0) }, { id: "b" }], outerFrom(["w.w#"]));
    const far = run(state, { a: go(2, 0) }, rules);
    expect(playerOf(far.state, "a").floor).toEqual(f(0, 0));
    // 箱の中にいる b は、何も選ばないので構えになる。外周では何も起きない
    expect(far.events.map((e) => e.type)).toEqual(["guard"]);
    const none = run(state, {}, rules);
    expect(playerOf(none.state, "a").floor).toEqual(f(0, 0));
    expect(run(state, { a: stay }, rules).events.map((e) => e.type)).toEqual(["guard"]);
  });
});

describe("最初の1手", () => {
  const waiting = (rows: string[]) =>
    stateWith(
      rules,
      [
        { id: "a", waiting: true },
        { id: "b", waiting: true },
      ],
      outerFrom(rows),
    );

  test("選んだ床へ入り、その床の出来事が起きる", () => {
    const { state, events } = run(waiting(["wwh#"]), { a: go(0, 0), b: go(2, 0) }, rules);
    const a = playerOf(state, "a");
    expect(a.floor).toEqual(f(0, 0));
    expect(a.hp).toBe(19);
    expect(a.xp).toBe(2);
    expect(eventsOf(events, "floorEntered")[0]).toMatchObject({
      player: "a",
      from: null,
      to: f(0, 0),
    });
  });

  test("同じ床を選ぶと、鉢合わせになる", () => {
    const { state, events } = run(waiting(["wwh#"]), { a: go(1, 0), b: go(1, 0) }, rules);
    expect(playerOf(state, "a").hp).toBe(17);
    expect(playerOf(state, "b").hp).toBe(17);
    expect(eventsOf(events, "clashed")).toHaveLength(2);
  });

  test("何も選ばなければ、ランダムな床へ入る（シードで決まる）", () => {
    const first = run(waiting(["wwwwwwww#"]), {}, rules, 3);
    const again = run(waiting(["wwwwwwww#"]), {}, rules, 3);
    expect(playerOf(first.state, "a").floor).not.toBeNull();
    expect(first.state).toEqual(again.state);
  });

  test("まだどの床にも入っていない人は、箱へ飛び込めない（ランダムな床へ入る）", () => {
    const { state } = run(waiting(["ww#"]), { a: enter, b: go(0, 0) }, rules);
    expect(playerOf(state, "a").place).toBe("outer");
    expect(playerOf(state, "a").floor).not.toBeNull();
  });
});

describe("床の出来事", () => {
  /** a は左端、b は右端にいる。お片付け箱は右の外 */
  const start = (row: string, hp?: number) =>
    stateWith(
      rules,
      [
        { id: "a", floor: f(0, 0), ...(hp === undefined ? {} : { hp }) },
        { id: "b", floor: f(4, 0) },
      ],
      outerFrom([`.${row}..#`]),
    );

  test("雑魚と戦うと、体力を失い、経験値を得る", () => {
    const { state, events } = run(start("ww"), { a: go(1, 0) }, rules);
    const a = playerOf(state, "a");
    expect(a.floor).toEqual(f(1, 0));
    expect(a.hp).toBe(19);
    expect(a.xp).toBe(2);
    expect(a.level).toBe(1);
    expect(state.outer.floors[1]?.taken).toBe(true);
    expect(events.filter((e) => "player" in e && e.player === "a").map((e) => e.type)).toEqual([
      "floorEntered",
      "mobFought",
      "xpGained",
    ]);
  });

  test("経験値が貯まるとレベルが上がり、最大体力が伸びる。余った経験値は持ち越す", () => {
    const { state, events } = run(start("ss"), { a: go(1, 0) }, rules);
    const a = playerOf(state, "a");
    // 強い雑魚: 体力-5、経験値+7。レベル2まで4、余り3
    expect(a.level).toBe(2);
    expect(a.xp).toBe(3);
    expect(a.maxHp).toBe(22);
    expect(a.hp).toBe(17);
    expect(eventsOf(events, "leveledUp")).toEqual([
      { type: "leveledUp", player: "a", level: 2, hpAfter: 17, maxHpAfter: 22, stage: 3 },
    ]);
  });

  test("外周では、体力は1未満にならない", () => {
    const { state } = run(start("ss", 3), { a: go(1, 0) }, rules);
    expect(playerOf(state, "a").hp).toBe(1 + 2);
  });

  test("回復は最大体力まで", () => {
    const { state, events } = run(start("hh", 17), { a: go(1, 0) }, rules);
    expect(playerOf(state, "a").hp).toBe(20);
    expect(eventsOf(events, "rewarded")[0]?.source).toBe("heal");
  });

  test("豪華な箱を開けると、良い物（レア用の報酬）が先に並んで、3つ提示される", () => {
    const first = run(start("jj"), { a: go(1, 0) }, rules);
    const offer = playerOf(first.state, "a").offer ?? [];
    expect(offer).toHaveLength(3);
    expect(offer[0]).toEqual({ kind: "maxHp", amount: 6 });
    for (const option of offer.slice(1)) expect(COMMON_REWARDS).toContainEqual(option);
    // 選ぶのは、次のサイクル
    const second = run(first.state, { a: pick(0) }, rules);
    expect(playerOf(second.state, "a").maxHp).toBe(26);
    expect(playerOf(second.state, "a").hp).toBe(26);
  });

  test("効果が残り続けるもの（最大体力）は、取った順にビルドへ並ぶ。回復は並ばない", () => {
    const opened = run(start("jj"), { a: go(1, 0) }, rules);
    const rare = run(opened.state, { a: pick(0) }, rules);
    expect(playerOf(rare.state, "a").build).toEqual([{ kind: "maxHp", amount: 6 }]);
    expect(playerView(rare.state, "a", rules).me.build).toEqual([{ kind: "maxHp", amount: 6 }]);
    const heal = run(start("hh", 17), { a: go(1, 0) }, rules);
    expect(playerOf(heal.state, "a").build).toEqual([]);
  });

  test("箱を開けると3つ提示され、次のサイクルに1つ選ぶ（そのサイクルは動かない）", () => {
    const first = run(start("bb"), { a: go(1, 0) }, rules);
    const offer = playerOf(first.state, "a").offer;
    expect(offer).toHaveLength(3);
    expect(eventsOf(first.events, "offered")[0]?.options).toEqual(offer);
    expect(playerView(first.state, "a", rules).outer.offer).toEqual(offer);
    expect(playerView(first.state, "a", rules).outer.moves).toEqual([]);

    const index = offer?.findIndex((option) => option.kind === "maxHp") ?? -1;
    const second = run(first.state, { a: pick(index) }, rules);
    const a = playerOf(second.state, "a");
    expect(a.floor).toEqual(f(1, 0));
    expect(a.offer).toBeNull();
    expect(a.maxHp).toBe(22);
    expect(eventsOf(second.events, "rewarded")[0]?.source).toBe("card");
  });

  test("提示されたものを選ばなければ、見送りになる", () => {
    const first = run(start("bb"), { a: go(1, 0) }, rules);
    const second = run(first.state, {}, rules);
    expect(playerOf(second.state, "a").offer).toBeNull();
    expect(eventsOf(second.events, "passed")).toEqual([{ type: "passed", player: "a", stage: 2 }]);
  });

  test("出来事は1回きり。誰かが取った床には何も残らない", () => {
    const first = run(start("ww"), { a: go(1, 0) }, rules);
    const back = run(first.state, { a: go(0, 0) }, rules);
    const again = run(back.state, { a: go(1, 0) }, rules);
    expect(playerOf(again.state, "a").hp).toBe(19);
    expect(eventsOf(again.events, "mobFought")).toEqual([]);
  });
});

describe("鉢合わせ", () => {
  const meet = (hpA: number, hpB: number) =>
    stateWith(
      rules,
      [
        { id: "a", floor: f(0, 0), hp: hpA },
        { id: "b", floor: f(2, 0), hp: hpB },
      ],
      outerFrom([".h.#"]),
    );

  test("同じ床に同時に入ると、互いに体力を失い、残り体力が多いほうが出来事を得る", () => {
    const { state, events } = run(meet(10, 8), { a: go(1, 0), b: go(1, 0) }, rules);
    // どちらも3を失い、a（残り7）が回復を得る
    expect(playerOf(state, "a").hp).toBe(13);
    expect(playerOf(state, "b").hp).toBe(5);
    expect(eventsOf(events, "clashed")).toEqual([
      { type: "clashed", player: "a", with: ["b"], amount: 3, hpAfter: 7, won: true, stage: 1 },
      { type: "clashed", player: "b", with: ["a"], amount: 3, hpAfter: 5, won: false, stage: 1 },
    ]);
  });

  test("残り体力が同じなら、誰も得られない（出来事はなくなる）", () => {
    const { state, events } = run(meet(10, 10), { a: go(1, 0), b: go(1, 0) }, rules);
    expect(playerOf(state, "a").hp).toBe(7);
    expect(playerOf(state, "b").hp).toBe(7);
    expect(eventsOf(events, "rewarded")).toEqual([]);
    expect(state.outer.floors[1]?.taken).toBe(true);
  });

  test("先に誰かがいる床へ後から入っても、鉢合わせにはならない", () => {
    const first = run(meet(10, 10), { a: go(1, 0) }, rules);
    const second = run(first.state, { b: go(1, 0) }, rules);
    expect(eventsOf(second.events, "clashed")).toEqual([]);
    expect(playerOf(second.state, "b").hp).toBe(10);
  });
});

describe("お片付け", () => {
  /** 5枚の床が横に並び、お片付け箱は右の外。a は左端（箱までの距離5）にいる */
  const row = () =>
    stateWith(
      tidying,
      [
        { id: "a", floor: f(0, 0) },
        { id: "b", pos: v(0, 0) },
      ],
      outerFrom(["wwwww#"]),
    );

  test("毎サイクルの終わりに、ランダムな床が予告される。予告された床は、次のサイクルの終わりに片付けられる", () => {
    const first = run(row(), {}, tidying);
    const warned = eventsOf(first.events, "floorsWarned")[0]?.floors ?? [];
    expect(warned).toHaveLength(1);
    expect(eventsOf(first.events, "floorsTidied")).toEqual([]);
    const [w] = warned;
    if (!w) throw new Error("予告がありません");
    expect(first.state.outer.floors[w.x]?.tidy).toBe("warned");

    // a を、予告された床の外へ逃がしておく
    const safe = w.x === 0 ? go(1, 0) : stay;
    const second = run(first.state, { a: safe }, tidying);
    expect(eventsOf(second.events, "floorsTidied")).toEqual([
      { type: "floorsTidied", floors: [w], stage: 3 },
    ]);
    expect(second.state.outer.floors[w.x]?.tidy).toBe("gone");
    // 予告は、1サイクルごとに1枚ずつ増える
    expect(eventsOf(second.events, "floorsWarned")[0]?.floors).toHaveLength(2);
    expect(playerOf(second.state, "a").place).toBe("outer");
  });

  test("同じシードなら、同じ順に片付けられる", () => {
    const order = (seed: number) => {
      let state = row();
      const seen: string[] = [];
      for (let i = 0; i < 3; i++) {
        const next = run(state, { a: enter }, tidying, seed);
        seen.push(JSON.stringify(eventsOf(next.events, "floorsWarned")));
        state = next.state;
      }
      return seen;
    };
    expect(order(5)).toEqual(order(5));
  });

  test("予告された床に残っていると、一緒に箱へ放り込まれる。遠いほど体力を失い、提示されていたものも失う", () => {
    const state = stateWith(
      tidying,
      [
        { id: "a", floor: f(0, 0), offer: [{ kind: "xp", amount: 3 }] },
        { id: "b", pos: v(0, 0) },
      ],
      outerFrom(["!www.#"]),
    );
    const { state: after, events } = run(state, {}, tidying);
    const a = playerOf(after, "a");
    expect(a.place).toBe("center");
    expect(a.floor).toBeNull();
    expect(a.offer).toBeNull();
    // 箱までの距離5: (5 - 1) ÷ 2 = 2
    expect(a.hp).toBe(18);
    expect(eventsOf(events, "thrownIn")).toEqual([
      {
        type: "thrownIn",
        player: "a",
        from: f(0, 0),
        distance: 5,
        tidied: true,
        amount: 2,
        hpAfter: 18,
        stage: 3,
      },
    ]);
    expect(eventsOf(events, "centerEntered")).toHaveLength(1);
  });

  test("予告された床から出れば、放り込まれない。片付けられた所には、もう入れない", () => {
    const state = stateWith(
      tidying,
      [
        { id: "a", floor: f(0, 0) },
        { id: "b", pos: v(0, 0) },
      ],
      outerFrom(["!www.#"]),
    );
    const { state: after } = run(state, { a: go(1, 0) }, tidying);
    const a = playerOf(after, "a");
    expect(a.place).toBe("outer");
    expect(a.floor).toEqual(f(1, 0));
    expect(outerSteps(after, a).some((s) => s.kind === "go" && s.x === 0)).toBe(false);
  });

  test("予告された床へ入ると、出来事は起きるが、そのサイクルの終わりに放り込まれる", () => {
    const state = stateWith(
      tidying,
      [
        { id: "a", floor: f(0, 0) },
        { id: "b", pos: v(0, 0) },
      ],
      outerFrom([".Www.#"]),
    );
    const { state: after, events } = run(state, { a: go(1, 0) }, tidying);
    expect(playerOf(after, "a").place).toBe("center");
    expect(playerOf(after, "a").xp).toBe(2);
    expect(eventsOf(events, "thrownIn")[0]).toMatchObject({
      from: f(1, 0),
      distance: 4,
      amount: 2,
    });
  });

  test("最後のサイクルが決まっていれば、その1つ前に残りがすべて予告され、最後にすべて片付けられる", () => {
    const ending = rulesWith(
      [char("a"), char("b")],
      map,
      { startLevel: 1 },
      { outer: { tidy: { first: 0, growth: 0, lastCycle: 2 } } },
    );
    const state = stateWith(
      ending,
      [
        { id: "a", floor: f(3, 0) },
        { id: "b", waiting: true },
      ],
      outerFrom(["wwww#"]),
    );
    expect(playerView(state, "a", ending).outer.clearsIn).toBe(2);
    const first = run(state, { b: go(0, 0) }, ending);
    expect(eventsOf(first.events, "floorsWarned")[0]?.floors).toHaveLength(4);
    expect(playerView(first.state, "a", ending).outer.clearsIn).toBe(1);
    expect(
      playerView(first.state, "a", ending).outer.moves.every(
        (m) => m.warned || m.choice.kind === "enter",
      ),
    ).toBe(true);

    const second = run(first.state, {}, ending);
    expect(standingFloors(second.state.outer)).toEqual([]);
    expect(second.state.outer.clearedAt).toBe(2);
    expect(second.state.players.every((p) => p.place === "center")).toBe(true);
    // a は箱の隣（距離1）なので体力を失わない。b は距離4で、(4 - 1) ÷ 2 を切り上げて2。雑魚でも1を失っている
    expect(playerOf(second.state, "a").hp).toBe(20);
    expect(playerOf(second.state, "b").hp).toBe(17);
    expect(playerView(second.state, "a", ending).outer.clearsIn).toBeNull();
  });
});

describe("箱へ入る", () => {
  const outer = outerFrom(["....#"]);

  test("飛び込むと、箱の中のランダムな空きマスへ落ちる。入ったサイクルは、攻撃を受けない", () => {
    const state = stateWith(
      rules,
      [
        { id: "a", floor: f(3, 0) },
        { id: "b", pos: v(3, 2) },
      ],
      outer,
    );
    const { state: after, events } = run(state, { a: enter, b: attack(4, 2) }, rules);
    const a = playerOf(after, "a");
    expect(a.place).toBe("center");
    expect(a.floor).toBeNull();
    // 箱の隣から飛び込むので、体力は失わない
    expect(a.hp).toBe(20);
    expect(a.pos).not.toEqual(v(3, 2));
    expect(cellAt(after.map, a.pos).obstacle).toBe(false);
    expect(events.filter((e) => "player" in e && e.player === "a").map((e) => e.type)).toEqual([
      "jumpedIn",
      "thrownIn",
      "centerEntered",
    ]);
    expect(eventsOf(events, "thrownIn")[0]).toMatchObject({
      tidied: false,
      distance: 1,
      amount: 0,
    });
    expect(eventsOf(events, "centerEntered")[0]).toMatchObject({
      player: "a",
      pos: a.pos,
      stage: 3,
    });
    expect(after.phase).toBe("choose");
  });

  test("遠くから飛び込むほど、体力を失う。外周では、体力は1未満にならない", () => {
    const from = (x: number, hp?: number) => {
      const state = stateWith(
        rules,
        [
          { id: "a", floor: f(x, 0), ...(hp === undefined ? {} : { hp }) },
          { id: "b", pos: v(0, 0) },
        ],
        outerFrom(["........#"]),
      );
      return playerOf(run(state, { a: enter }, rules).state, "a").hp;
    };
    // 箱までの距離は 8 - x。失う体力は、(距離 - 1) ÷ 2 の切り上げ
    expect(from(7)).toBe(20);
    expect(from(6)).toBe(19);
    expect(from(4)).toBe(18);
    expect(from(0)).toBe(16);
    expect(from(0, 2)).toBe(1);
  });

  test("落ちる場所は、空いていて乗れるマス。同時に入った人は、別々のマスに落ちる", () => {
    // 乗れるマスが3つだけの箱
    const tight = mapFrom(["000"], ["..."]);
    const small = rulesWith([char("a"), char("b"), heavy], tight, { startLevel: 1 });
    for (let seed = 1; seed <= 10; seed++) {
      const state = stateWith(
        small,
        [
          { id: "a", floor: f(3, 0) },
          { id: "heavy", floor: f(3, 0) },
          { id: "b", pos: v(1, 0) },
        ],
        outer,
      );
      const { state: after } = run(state, { a: enter, heavy: enter }, small, seed);
      const cells = after.players.map((p) => `${p.pos.x},${p.pos.y}`).sort();
      expect(cells).toEqual(["0,0", "1,0", "2,0"]);
      expect(playerOf(after, "b").pos).toEqual(v(1, 0));
    }
  });

  test("同じシードなら、同じマスへ落ちる", () => {
    const state = stateWith(
      rules,
      [
        { id: "a", floor: f(3, 0) },
        { id: "b", pos: v(3, 2) },
      ],
      outer,
    );
    const pos = (seed: number) => playerOf(run(state, { a: enter }, rules, seed).state, "a").pos;
    expect(pos(7)).toEqual(pos(7));
  });

  test("外周に人が残っている間は、箱の中に1人でも決着しない。倒れた人がいれば順位に入る", () => {
    const state = stateWith(
      rules,
      [
        { id: "a", floor: f(0, 0) },
        { id: "b", pos: v(2, 2), hp: 2 },
        { id: "heavy", pos: v(2, 3) },
      ],
      outer,
    );
    const first = run(state, { a: go(1, 0), heavy: attack(2, 2) }, rules);
    expect(playerOf(first.state, "b").alive).toBe(false);
    expect(first.state.phase).toBe("choose");
    // a が箱へ入り、heavy を倒すまで続く
    const second = run(first.state, { a: enter }, rules);
    expect(second.state.phase).toBe("choose");
    const view = playerView(second.state, "a", rules);
    expect(view.place).toBe("center");
    expect(view.skills).toHaveLength(2);
  });
});

describe("外周で見える情報", () => {
  const state = stateWith(
    rules,
    [
      { id: "a", floor: f(1, 1), hp: 4 },
      { id: "b", floor: f(2, 1) },
      { id: "heavy", floor: f(4, 0) },
    ],
    outerFrom(["wmjhx", ".S..#"]),
  );

  test("残っている床は、種類も予告も、すべて見える。片付けられた所と箱のマスは含めない", () => {
    const view = playerView(state, "a", rules);
    expect(view.place).toBe("outer");
    expect(view.me.floor).toEqual(f(1, 1));
    expect(
      view.outer.floors.map((floor) => `${floor.x},${floor.y}:${floor.kind}:${floor.tidy}`),
    ).toEqual([
      "0,0:mob:standing",
      "1,0:mob:standing",
      "2,0:jackpot:standing",
      "3,0:heal:standing",
      "0,1:empty:standing",
      "1,1:mob:warned",
      "2,1:empty:standing",
      "3,1:empty:standing",
    ]);
    expect(view.outer.box).toEqual({ x: 4, y: 1, width: 1, depth: 1 });
    expect(view.outer.clearsIn).toBeNull();
    expect(kindsOf(["w#"])).toEqual(["mob", "empty"]);
  });

  test("動きごとに、見込まれる体力の減りと経験値が出る（体力は1未満にならない）", () => {
    const view = playerView(state, "a", rules);
    expect(
      view.outer.moves.map((m) => [m.choice, m.floor?.kind, m.hpLoss, m.xp, m.warned]),
    ).toEqual([
      [go(1, 0), "mob", 3, 4, false],
      [go(2, 1), "empty", 0, 0, false],
      [go(0, 1), "empty", 0, 0, false],
      // いまの床は予告されている。とどまると、放り込まれる
      [stay, undefined, 0, 0, true],
      // 箱までの距離3: (3 - 1) ÷ 2 = 1
      [enter, undefined, 1, 0, false],
    ]);
    const weak = stateWith(
      rules,
      [{ id: "a", floor: f(0, 1), hp: 3 }, { id: "b" }],
      outerFrom(["s...#", "....#"]),
    );
    expect(playerView(weak, "a", rules).outer.moves[0]?.hpLoss).toBe(2);
  });

  test("視界の外にいる相手は、位置も体力も見えない", () => {
    const view = playerView(state, "a", rules);
    const b = view.players.find((p) => p.id === "b");
    const far = view.players.find((p) => p.id === "heavy");
    expect(b).toMatchObject({ place: "outer", floor: f(2, 1), hp: 20 });
    expect(far).toMatchObject({ place: "unseen", floor: null, hp: null });
  });

  test("ラウンドの最初は、部屋が暗い。床の並びは見えるが、何が乗っているかは見えない", () => {
    const fresh = stateWith(
      rules,
      [
        { id: "a", waiting: true, hp: 15 },
        { id: "b", waiting: true },
      ],
      outerFrom(["sj#"]),
    );
    const view = playerView(fresh, "a", rules);
    expect(view.place).toBe("outer");
    expect(view.me.floor).toBeNull();
    expect(view.outer.dark).toBe(true);
    expect(
      view.outer.floors.map((floor) => [floor.x, floor.kind, floor.tier, floor.taken]),
    ).toEqual([
      [0, "empty", null, false],
      [1, "empty", null, false],
    ]);
    // どの床でも選べる。入ったときの見込み（失う体力など）も、見えない
    expect(view.outer.moves.map((m) => [m.choice, m.floor?.kind, m.hpLoss, m.xp])).toEqual([
      [go(0, 0), "empty", 0, 0],
      [go(1, 0), "empty", 0, 0],
    ]);
    // 最初の動く小節で、電気がつく
    const lit = playerView(run(fresh, { a: go(0, 0), b: go(1, 0) }, rules).state, "a", rules);
    expect(lit.outer.dark).toBe(false);
    expect(view.players.find((p) => p.id === "a")).toMatchObject({ place: "unseen", hp: 15 });
    expect(view.players.find((p) => p.id === "b")).toMatchObject({ place: "unseen", hp: null });
  });

  test("外周からは、箱の中に誰がいるかだけが見える。箱の中からは、外周の人は見えない", () => {
    const mixed = stateWith(
      rules,
      [
        { id: "a", floor: f(0, 0) },
        { id: "b", pos: v(2, 2), hp: 7, charged: true },
      ],
      outerFrom(["..#"]),
    );
    const fromOuter = playerView(mixed, "a", rules).players.find((p) => p.id === "b");
    expect(fromOuter).toMatchObject({ place: "center", hp: null, pos: v(0, 0), charged: false });
    const fromCenter = playerView(mixed, "b", rules);
    expect(fromCenter.players.find((p) => p.id === "a")).toMatchObject({ place: "unseen" });
    expect(fromCenter.players.find((p) => p.id === "b")).toMatchObject({ pos: v(2, 2), hp: 7 });
    expect(fromCenter.outer.moves).toEqual([]);
  });

  test("外周で起きたことは本人にだけ、箱の中の戦闘は箱の中にいる人にだけ配る。お片付けは全員に配る", () => {
    const mixed = stateWith(
      tidying,
      [
        { id: "a", floor: f(0, 0) },
        { id: "b", pos: v(2, 2) },
      ],
      outerFrom([".www#"]),
    );
    const { events } = run(mixed, { a: go(1, 0), b: attack(2, 3) }, tidying);
    const types = (id: string) => eventsFor(mixed, events, id).map((e) => e.type);
    expect(types("a")).toEqual(["floorEntered", "mobFought", "xpGained", "floorsWarned"]);
    // 予告された床のブロックが落ちるマス（影）は、箱の中にいる人に配る
    expect(types("b")).toEqual(["action", "floorsWarned", "dropsWarned"]);

    const entering = stateWith(
      rules,
      [
        { id: "a", floor: f(1, 0) },
        { id: "b", pos: v(2, 2) },
        { id: "heavy", floor: f(0, 0) },
      ],
      outerFrom(["..#"]),
    );
    const entered = run(entering, { a: enter }, rules);
    const seen = (id: string) => eventsFor(entering, entered.events, id).map((e) => e.type);
    // 箱へ入った知らせは、全員に届く
    expect(seen("a")).toEqual(["jumpedIn", "thrownIn", "centerEntered"]);
    expect(seen("b")).toEqual(["guard", "centerEntered"]);
    expect(seen("heavy")).toEqual(["centerEntered"]);
  });
});
