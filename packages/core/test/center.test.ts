import { describe, expect, test } from "vitest";
import {
  type CenterMob,
  cellAt,
  createRng,
  createRound,
  eventsFor,
  type MobTier,
  manhattan,
  playerView,
  type RoundState,
  type Vec,
} from "../src/index.ts";
import {
  attack,
  COMMON_REWARDS,
  char,
  enter,
  eventsOf,
  f,
  flat,
  mapFrom,
  move,
  outerFrom,
  playerOf,
  rulesWith,
  run,
  skill,
  stateWith,
  useSkill,
  v,
  withSkills,
} from "./helpers.ts";

/** 箱の中（中央）は 5×5 の平地。いちばん手前の列は y = 4 */
const map = flat(5, 5);
const heavy = char("heavy", { weight: 5 });
const rules = rulesWith([char("a"), char("b"), heavy], map);

const mob = (id: string, pos: Vec, tier: MobTier = "weak"): CenterMob => {
  const hp = rules.content.mobs[tier].hp;
  return { id, pos, tier, hp, maxHp: hp };
};

/** 箱の中に、物・雑魚・降ってくるブロックを置く */
function withThings(
  state: RoundState,
  things: Partial<Pick<RoundState, "items" | "mobs" | "drops">>,
): RoundState {
  return { ...state, ...things };
}

/** 2人を、離れた所に置いた状態（a は左奥、b は右手前） */
const apart = (rule = rules) =>
  stateWith(rule, [
    { id: "a", pos: v(0, 0) },
    { id: "b", pos: v(4, 4) },
  ]);

describe("降ってくるブロック", () => {
  /** 毎サイクル、床が1枚ずつ予告される設定 */
  const tidying = rulesWith(
    [char("a"), char("b")],
    map,
    {},
    { outer: { tidy: { first: 1, growth: 0, lastCycle: 0 } } },
  );

  test("床が予告されると、落ちるマスが決まる（影が出る）。次のサイクルの終わりに、ブロックと中身が降ってくる", () => {
    // b は、まだ外周にいる（全員が箱の中に入ると、もう降ってこない）
    const start = stateWith(
      tidying,
      [
        { id: "a", pos: v(0, 4) },
        { id: "b", floor: f(0, 0) },
      ],
      outerFrom(["w#"]),
    );
    const first = run(start, {}, tidying);
    expect(eventsOf(first.events, "floorsWarned")[0]?.floors).toEqual([f(0, 0)]);
    const [shadow] = first.state.drops;
    if (!shadow) throw new Error("影がありません");
    expect(shadow.from).toEqual(f(0, 0));
    expect(eventsOf(first.events, "dropsWarned")).toEqual([
      { type: "dropsWarned", drops: [shadow], stage: 3 },
    ]);
    expect(eventsOf(first.events, "blocksLanded")).toEqual([]);
    expect(playerView(first.state, "a", tidying).drops).toEqual([shadow]);

    const second = run(first.state, {}, tidying);
    const landed = eventsOf(second.events, "blocksLanded")[0]?.blocks ?? [];
    expect(landed).toHaveLength(1);
    expect(landed[0]).toMatchObject({ pos: shadow.pos, from: f(0, 0), height: 1, obstacle: false });
    // 落ちたマスが1段高くなり、床に残っていた雑魚が、そこに置かれる
    expect(cellAt(second.state.map, shadow.pos).height).toBe(1);
    expect(second.state.mobs).toEqual([
      { id: "mob:0,0", pos: shadow.pos, tier: "weak", hp: 4, maxHp: 4 },
    ]);
    expect(landed[0]?.mob).toEqual(second.state.mobs[0]);
    expect(second.state.drops).toEqual([]);
    // 元の状態のマップは書き換えない
    expect(start.map.cells.every((cell) => cell.height === 0)).toBe(true);
  });

  test("床に残っていた物（箱・回復・豪華な箱）は、落ちたマスに置かれる。誰かが取った床は、ブロックだけが降ってくる", () => {
    const outer = outerFrom(["BHJW!#"]);
    const taken = outer.floors[3];
    if (taken) taken.taken = true;
    const start = withThings(
      stateWith(
        rules,
        [
          { id: "a", pos: v(0, 4) },
          { id: "b", pos: v(4, 4) },
        ],
        outer,
      ),
      {
        drops: [
          { pos: v(0, 0), from: f(0, 0) },
          { pos: v(1, 0), from: f(1, 0) },
          { pos: v(2, 0), from: f(2, 0) },
          { pos: v(3, 0), from: f(3, 0) },
          { pos: v(4, 0), from: f(4, 0) },
        ],
      },
    );
    // 予告された床を片付けるために、お片付けのある設定で進める
    const tidy = rulesWith(
      [char("a"), char("b")],
      map,
      {},
      { outer: { tidy: { first: 0, growth: 0, lastCycle: 9 } } },
    );
    const { state, events } = run(start, {}, tidy);
    expect(state.items).toEqual([
      { pos: v(0, 0), kind: "box" },
      { pos: v(1, 0), kind: "heal" },
      { pos: v(2, 0), kind: "jackpot" },
    ]);
    expect(state.mobs).toEqual([]);
    const blocks = eventsOf(events, "blocksLanded")[0]?.blocks ?? [];
    expect(blocks.map((block) => block.item)).toEqual(["box", "heal", "jackpot", null, null]);
    for (let x = 0; x < 5; x++) expect(cellAt(state.map, v(x, 0)).height).toBe(1);
  });

  test("落ちるマスは、いちばん手前の列を除く、乗れるマス。物や雑魚のあるマスにも、同じマスに2つも落ちない", () => {
    const walled = mapFrom(["000", "000", "000"], ["#..", "...", "..."]);
    // 外周の床が、いちどに9枚予告される（落ちるマスより多い）
    const many = rulesWith(
      [char("a"), char("b")],
      walled,
      {},
      { outer: { tidy: { first: 9, growth: 0, lastCycle: 0 } } },
    );
    for (let seed = 1; seed <= 20; seed++) {
      const start = withThings(
        stateWith(
          many,
          [
            { id: "a", pos: v(0, 2) },
            { id: "b", floor: f(0, 0) },
          ],
          outerFrom([".........."]),
        ),
        { items: [{ pos: v(1, 0), kind: "heal" }], mobs: [mob("m", v(2, 0))] },
      );
      const { state } = run(start, {}, many, seed);
      // 奥の列は、かべ・物・雑魚でふさがっているので、落ちるのは真ん中の列の3マスだけ
      const cells = state.drops.map((drop) => `${drop.pos.x},${drop.pos.y}`).sort();
      expect(cells).toEqual(["0,1", "1,1", "2,1"]);
    }
  });

  test("高さの上限のマスに落ちると、乗れないマスになる。一緒に降ってきた中身は、なくなる", () => {
    const tower = mapFrom(["300", "000", "000"]);
    const tidy = rulesWith(
      [char("a"), char("b")],
      tower,
      {},
      { outer: { tidy: { first: 0, growth: 0, lastCycle: 9 } } },
    );
    const start = withThings(
      stateWith(
        tidy,
        [
          { id: "a", pos: v(0, 2) },
          { id: "b", pos: v(2, 2) },
        ],
        outerFrom(["B.#"]),
      ),
      { drops: [{ pos: v(0, 0), from: f(0, 0) }] },
    );
    const { state, events } = run(start, {}, tidy);
    expect(cellAt(state.map, v(0, 0))).toEqual({ height: 3, obstacle: true });
    expect(state.items).toEqual([]);
    expect(eventsOf(events, "blocksLanded")[0]?.blocks).toEqual([
      { pos: v(0, 0), from: f(0, 0), height: 3, obstacle: true, item: null, mob: null },
    ]);
  });

  test("人のいるマスに落ちると、体力を失い、もともといたマスの高さ以下の隣のマスへ押し出される", () => {
    // 真ん中（高さ0）のまわりは、右だけが同じ高さ。ほかは高い
    const pit = mapFrom(["111", "100", "111"]);
    const pitRules = rulesWith([char("a"), char("b")], pit);
    const start = withThings(
      stateWith(pitRules, [
        { id: "a", pos: v(1, 1) },
        { id: "b", pos: v(0, 2) },
      ]),
      { drops: [{ pos: v(1, 1), from: f(0, 0) }] },
    );
    const { state, events } = run(start, {}, pitRules);
    expect(playerOf(state, "a").pos).toEqual(v(2, 1));
    expect(playerOf(state, "a").hp).toBe(18);
    expect(cellAt(state.map, v(1, 1)).height).toBe(1);
    expect(eventsOf(events, "crushed")).toEqual([
      {
        type: "crushed",
        player: "a",
        from: v(1, 1),
        to: v(2, 1),
        amount: 2,
        hpAfter: 18,
        stage: 3,
      },
    ]);
  });

  test("押し出される先がなければ、その場に残って、ブロックの上に乗る", () => {
    const pit = mapFrom(["111", "101", "111"]);
    const pitRules = rulesWith([char("a"), char("b")], pit);
    const start = withThings(
      stateWith(pitRules, [
        { id: "a", pos: v(1, 1) },
        { id: "b", pos: v(0, 2) },
      ]),
      { drops: [{ pos: v(1, 1), from: f(0, 0) }] },
    );
    const { state, events } = run(start, {}, pitRules);
    expect(playerOf(state, "a").pos).toEqual(v(1, 1));
    expect(playerOf(state, "a").hp).toBe(18);
    expect(cellAt(state.map, v(1, 1))).toEqual({ height: 1, obstacle: false });
    expect(eventsOf(events, "crushed")[0]).toMatchObject({ from: v(1, 1), to: v(1, 1) });
  });

  test("押し出される先が2つ以上あれば、シードで決まる。人・雑魚のいるマスと、別のブロックが落ちるマスへは押し出されない", () => {
    const pushed = (seed: number) => {
      const start = withThings(
        stateWith(rules, [
          { id: "a", pos: v(2, 2) },
          { id: "b", pos: v(2, 1) },
        ]),
        {
          mobs: [mob("m", v(1, 2))],
          drops: [
            { pos: v(2, 2), from: f(0, 0) },
            { pos: v(3, 2), from: f(0, 0) },
          ],
        },
      );
      return playerOf(run(start, {}, rules, seed).state, "a").pos;
    };
    // 上は b、左は雑魚、右は別のブロック。空いているのは下だけ
    for (let seed = 1; seed <= 10; seed++) expect(pushed(seed)).toEqual(v(2, 3));

    const free = (seed: number) => {
      const start = withThings(apart(), { drops: [{ pos: v(0, 0), from: f(0, 0) }] });
      return playerOf(run(start, {}, rules, seed).state, "a").pos;
    };
    const seen = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const pos = free(seed);
      expect(manhattan(pos, v(0, 0))).toBe(1);
      expect(free(seed)).toEqual(pos);
      seen.add(`${pos.x},${pos.y}`);
    }
    expect(seen.size).toBe(2);
  });

  test("ブロックで体力が尽きれば、脱落する", () => {
    const start = withThings(
      stateWith(rules, [
        { id: "a", pos: v(0, 0), hp: 2 },
        { id: "b", pos: v(4, 4) },
      ]),
      { drops: [{ pos: v(0, 0), from: f(0, 0) }] },
    );
    const { state, events } = run(start, {}, rules);
    expect(playerOf(state, "a").alive).toBe(false);
    expect(eventsOf(events, "eliminated")).toEqual([
      { type: "eliminated", player: "a", by: [], stage: 3 },
    ]);
    expect(state.result?.ranking).toEqual([["b"], ["a"]]);
  });

  test("残っている全員が箱の中に入ったら、外周からのブロックは、もう降ってこない（予告済みのぶんは降ってくる）", () => {
    const tidy = rulesWith(
      [char("a"), char("b")],
      map,
      {},
      { outer: { tidy: { first: 1, growth: 0, lastCycle: 0 } } },
    );
    const start = (bInOuter: boolean) =>
      withThings(
        stateWith(
          tidy,
          [
            { id: "a", pos: v(0, 4) },
            bInOuter ? { id: "b", floor: f(1, 0) } : { id: "b", pos: v(4, 4) },
          ],
          outerFrom(["W..."]),
        ),
        { drops: [{ pos: v(2, 2), from: f(0, 0) }] },
      );
    const landedIn = (events: Parameters<typeof eventsOf>[0]) =>
      eventsOf(events, "blocksLanded").flatMap((event) => event.blocks);

    // b が外周に残っている間は、次の床が予告されるたびに、影が出る
    const staying = run(start(true), {}, tidy);
    expect(landedIn(staying.events)).toHaveLength(1);
    expect(staying.state.drops).toHaveLength(1);

    // b が飛び込んで全員が箱の中に入ると、予告済みのブロックは降ってくるが、新しい影は出ない
    const jumping = run(start(true), { b: enter }, tidy);
    expect(playerOf(jumping.state, "b").place).toBe("center");
    expect(landedIn(jumping.events)).toHaveLength(1);
    expect(jumping.state.mobs).toHaveLength(1);
    expect(jumping.state.drops).toEqual([]);
    expect(eventsOf(jumping.events, "dropsWarned")).toEqual([]);

    // はじめから全員が箱の中にいれば、外周の床が残っていても、もう降ってこない
    const inside = run(start(false), {}, tidy);
    expect(landedIn(inside.events)).toHaveLength(1);
    expect(inside.state.drops).toEqual([]);
    const after = run(inside.state, {}, tidy);
    expect(landedIn(after.events)).toEqual([]);
    expect(after.state.drops).toEqual([]);

    // 脱落した人は、数えない
    const fallen = start(true);
    const b = playerOf(fallen, "b");
    b.alive = false;
    expect(run(fallen, {}, tidy).state.drops).toEqual([]);
  });

  test("箱へ入る人は、ブロックが落ちた後に現れる。雑魚のいるマスへは落ちない", () => {
    const tiny = flat(2, 2);
    const tinyRules = rulesWith([char("a"), char("b")], tiny, { startLevel: 1 });
    for (let seed = 1; seed <= 10; seed++) {
      const start = withThings(
        stateWith(
          tinyRules,
          [
            { id: "a", floor: f(0, 0) },
            { id: "b", pos: v(0, 1) },
          ],
          outerFrom([".#"]),
        ),
        { mobs: [mob("m", v(1, 1))], items: [{ pos: v(1, 0), kind: "box" }] },
      );
      const { state } = run(start, { a: enter }, tinyRules, seed);
      // 空いているのは (0,0) と、物のある (1,0)。物のないマスを先に使う
      expect(playerOf(state, "a").pos).toEqual(v(0, 0));
    }
  });

  test("最初から箱の中に置く豪華な箱は、開始位置と乗れないマスを避けて置かれる", () => {
    const field = {
      ...mapFrom(["000", "000", "000"], ["#..", "...", "..."]),
      startSpots: [v(0, 2), v(2, 2)],
    };
    const rich = rulesWith([char("a"), char("b")], field, {}, { center: { jackpots: 3 } });
    const setup = { players: ["a", "b"].map((id) => ({ id, characterId: id, weaponId: id })) };
    const state = createRound(setup, rich, createRng(3));
    expect(state.items).toHaveLength(3);
    for (const item of state.items) {
      expect(item.kind).toBe("jackpot");
      expect(cellAt(state.map, item.pos).obstacle).toBe(false);
      expect(field.startSpots).not.toContainEqual(item.pos);
    }
    expect(createRound(setup, rich, createRng(3)).items).toEqual(state.items);
  });
});

describe("箱が埋まっていく", () => {
  /** 5×5 の盤。内側が 1×1 より小さくならない所まで埋まる（外側から2つのコの字） */
  const filling = (center = flat(5, 5), fill = { minWidth: 1, minDepth: 1 }) =>
    rulesWith([char("a"), char("b")], center, {}, { center: { fill } });
  const keys = (cells: { pos: Vec }[]) => cells.map((c) => `${c.pos.x},${c.pos.y}`).sort();
  /** いちばん外側のコの字: 奥の列と、左右の列（手前の列まで） */
  const OUTER_RING = [
    ...[0, 1, 2, 3, 4].map((x) => `${x},0`),
    ...[1, 2, 3, 4].flatMap((y) => [`0,${y}`, `4,${y}`]),
  ].sort();
  const inside = (rule = filling()) =>
    stateWith(rule, [
      { id: "a", pos: v(2, 2) },
      { id: "b", pos: v(2, 4) },
    ]);
  const cycles = (start: RoundState, rule: ReturnType<typeof filling>, count: number) => {
    let state = start;
    for (let i = 0; i < count; i++) state = run(state, {}, rule).state;
    return state;
  };

  test("全員が箱の中にいると、いちばん外側のコの字に影が出て、1サイクルに1段ずつ、そろって積もる", () => {
    const rule = filling();
    const first = run(inside(rule), {}, rule);
    expect(keys(first.state.drops)).toEqual(OUTER_RING);
    expect(first.state.drops.every((drop) => drop.from === null)).toBe(true);
    expect(eventsOf(first.events, "dropsWarned")[0]?.drops).toHaveLength(13);
    expect(eventsOf(first.events, "blocksLanded")).toEqual([]);

    const second = run(first.state, {}, rule);
    expect(keys(eventsOf(second.events, "blocksLanded")[0]?.blocks ?? [])).toEqual(OUTER_RING);
    for (const key of OUTER_RING) {
      const [x, y] = key.split(",").map(Number);
      expect(cellAt(second.state.map, v(x ?? 0, y ?? 0))).toEqual({ height: 1, obstacle: false });
    }
    // 内側は、そのまま
    expect(cellAt(second.state.map, v(2, 2)).height).toBe(0);
    expect(keys(second.state.drops)).toEqual(OUTER_RING);
  });

  test("上限の高さに届いたマスは、乗れないマスになる。コの字が埋まったら、1つ内側のコの字へ進む", () => {
    const rule = filling();
    // 1サイクル目に影、2〜4サイクル目に3段ぶん積もる
    const state = cycles(inside(rule), rule, 4);
    for (const key of OUTER_RING) {
      const [x, y] = key.split(",").map(Number);
      expect(cellAt(state.map, v(x ?? 0, y ?? 0))).toEqual({ height: 3, obstacle: true });
    }
    expect(keys(state.drops)).toEqual(
      ["1,1", "2,1", "3,1", "1,2", "3,2", "1,3", "3,3", "1,4", "3,4"].sort(),
    );
  });

  test("内側が、設定の広さより小さくなる所までは進まない", () => {
    // 5×5 の盤で、内側は横3×奥行き4まで（いちばん外側のコの字だけが埋まる）
    const rule = filling(flat(5, 5), { minWidth: 3, minDepth: 4 });
    const state = cycles(inside(rule), rule, 4);
    expect(cellAt(state.map, v(0, 0)).obstacle).toBe(true);
    expect(state.drops).toEqual([]);
    expect(cycles(state, rule, 2).map).toEqual(state.map);

    // 横が足りないとき・奥行きが足りないときは、はじめから埋まらない
    for (const fill of [
      { minWidth: 4, minDepth: 1 },
      { minWidth: 1, minDepth: 5 },
    ]) {
      const none = filling(flat(5, 5), fill);
      expect(run(inside(none), {}, none).state.drops).toEqual([]);
    }
  });

  test("はじめから高いマスは、足りないぶんだけ積もる。乗れないマスには、降ってこない", () => {
    const bumpy = mapFrom(
      ["32000", "00000", "00000", "00000", "00000"],
      ["....#", ".....", ".....", ".....", "....."],
    );
    const rule = filling(bumpy);
    const first = run(inside(rule), {}, rule);
    expect(keys(first.state.drops)).not.toContain("4,0");
    const second = run(first.state, {}, rule);
    // 3段のマスと2段のマスは、1つ積もるだけで、乗れないマスになる
    expect(cellAt(second.state.map, v(0, 0))).toEqual({ height: 3, obstacle: true });
    expect(cellAt(second.state.map, v(1, 0))).toEqual({ height: 3, obstacle: true });
    expect(cellAt(second.state.map, v(2, 0))).toEqual({ height: 1, obstacle: false });
    expect(keys(second.state.drops)).not.toContain("0,0");
    expect(keys(second.state.drops)).not.toContain("1,0");
  });

  test("コの字にいた人は、体力を失って、内側へ押し出される", () => {
    const rule = filling();
    const start = stateWith(rule, [
      { id: "a", pos: v(0, 2) },
      { id: "b", pos: v(2, 4) },
    ]);
    const { state, events } = cycles2(start, rule);
    expect(playerOf(state, "a").pos).toEqual(v(1, 2));
    expect(playerOf(state, "a").hp).toBe(18);
    expect(eventsOf(events, "crushed")[0]).toMatchObject({ from: v(0, 2), to: v(1, 2), amount: 2 });
  });

  test("隣に押し出す先がなければ、いちばん近い空きマスへ押し出される（コの字の角でも、取り残されない）", () => {
    const rule = filling();
    // 角 (0,0) の隣は、どちらもコの字。いちばん近い空きマスは、ななめ内側の (1,1)
    const corner = stateWith(rule, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(2, 4) },
    ]);
    const { state, events } = cycles2(corner, rule);
    expect(playerOf(state, "a").pos).toEqual(v(1, 1));
    expect(playerOf(state, "a").hp).toBe(18);
    expect(eventsOf(events, "crushed")[0]).toMatchObject({ from: v(0, 0), to: v(1, 1) });

    // 内側の隣が乗れないマスのとき: 同じ近さ（2マス先）の空きマスが3つあり、シードで決まる
    const blocked = filling(
      mapFrom(
        ["00000", "00000", "00000", "00000", "00000"],
        [".....", ".....", ".#...", ".....", "....."],
      ),
    );
    const seen = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) {
      const start = stateWith(blocked, [
        { id: "a", pos: v(0, 2) },
        { id: "b", pos: v(2, 4) },
      ]);
      const warned = run(start, {}, blocked, seed).state;
      const pos = playerOf(run(warned, {}, blocked, seed).state, "a").pos;
      expect(playerOf(run(warned, {}, blocked, seed).state, "a").pos).toEqual(pos);
      seen.add(`${pos.x},${pos.y}`);
    }
    expect([...seen].sort()).toEqual(["1,1", "1,3", "2,2"]);
  });

  test("空きマスが1つもなければ、その場でブロックに乗る。その人が立っている間は、乗れないマスにならない", () => {
    // 3×3 の盤。内側の2マスは、b と雑魚でふさがっている
    const rule = filling(flat(3, 3));
    const start = withThings(
      stateWith(rule, [
        { id: "a", pos: v(0, 1), hp: 20 },
        { id: "b", pos: v(1, 1) },
      ]),
      { mobs: [mob("m", v(1, 2))] },
    );
    const state = cycles(start, rule, 5);
    expect(playerOf(state, "a").pos).toEqual(v(0, 1));
    // 4回当たっている（2〜5サイクル目）
    expect(playerOf(state, "a").hp).toBe(12);
    expect(cellAt(state.map, v(0, 1))).toEqual({ height: 3, obstacle: false });
    // コの字が埋まりきらないので、内側へは進まない
    expect(keys(state.drops)).toEqual(["0,1"]);
  });

  test("物と雑魚は、ブロックに乗ったまま持ち上がり、乗れないマスになったときに、なくなる", () => {
    const rule = filling();
    const start = withThings(inside(rule), {
      items: [{ pos: v(0, 0), kind: "box" }],
      mobs: [mob("m", v(4, 0))],
    });
    const rising = cycles(start, rule, 3);
    expect(cellAt(rising.map, v(0, 0)).height).toBe(2);
    expect(rising.items).toHaveLength(1);
    expect(rising.mobs).toHaveLength(1);
    const capped = run(rising, {}, rule);
    expect(capped.state.items).toEqual([]);
    expect(capped.state.mobs).toEqual([]);
    const corner = eventsOf(capped.events, "blocksLanded")[0]?.blocks.find(
      (block) => block.pos.x === 0 && block.pos.y === 0,
    );
    expect(corner).toMatchObject({ height: 3, obstacle: true, item: null, mob: null });
  });

  test("外周に人が残っている間は、箱は埋まらない。最後の人が入ったサイクルの終わりに、最初の影が出る", () => {
    const rule = filling();
    const start = stateWith(
      rule,
      [
        { id: "a", pos: v(2, 2) },
        { id: "b", floor: f(0, 0) },
      ],
      outerFrom(["..#"]),
    );
    const waiting = run(start, {}, rule);
    expect(waiting.state.drops).toEqual([]);
    const entered = run(waiting.state, { b: enter }, rule);
    expect(playerOf(entered.state, "b").place).toBe("center");
    expect(keys(entered.state.drops)).toEqual(OUTER_RING);
    // 入った人の画面にも、次に届く状態に影が入っている（次のサイクルに、影から逃げられる）
    expect(playerView(entered.state, "b", rule).drops).toHaveLength(13);
    expect(
      eventsFor(waiting.state, entered.events, "a").some((event) => event.type === "dropsWarned"),
    ).toBe(true);
  });

  test("同じ状態と同じシードなら、同じ結果になる", () => {
    const rule = filling();
    const start = stateWith(rule, [
      { id: "a", pos: v(0, 0) },
      { id: "b", pos: v(4, 4) },
    ]);
    const once = cycles(start, rule, 3);
    expect(cycles(start, rule, 3)).toEqual(once);
  });

  /** 影が出るサイクルと、積もるサイクルの2つを進めて、2つ目の結果を返す */
  function cycles2(start: RoundState, rule: ReturnType<typeof filling>) {
    return run(run(start, {}, rule).state, {}, rule);
  }
});

describe("拾う", () => {
  test("移動で乗るだけで拾える。通り過ぎただけのマスの物は拾わない", () => {
    const start = withThings(apart(), {
      items: [
        { pos: v(1, 0), kind: "box" },
        { pos: v(2, 0), kind: "heal" },
      ],
    });
    start.players[0] = { ...playerOf(start, "a"), hp: 10 };
    const { state, events } = run(start, { a: move(2, 0) }, rules);
    expect(playerOf(state, "a").pos).toEqual(v(2, 0));
    expect(state.items).toEqual([{ pos: v(1, 0), kind: "box" }]);
    expect(eventsOf(events, "pickedUp")).toEqual([
      { type: "pickedUp", player: "a", pos: v(2, 0), kind: "heal", stage: 2 },
    ]);
    // 回復は、外周の回復の床と同じ量
    expect(playerOf(state, "a").hp).toBe(16);
    expect(eventsOf(events, "healed")).toEqual([
      { type: "healed", player: "a", amount: 6, hpAfter: 16, stage: 2 },
    ]);
  });

  test("箱からは、報酬が1つランダムで出る（選ばない）。豪華な箱からは、良い物が出る", () => {
    const box = withThings(apart(), { items: [{ pos: v(1, 0), kind: "box" }] });
    const opened = run(box, { a: move(1, 0) }, rules, 4);
    const [got] = eventsOf(opened.events, "rewarded");
    expect(got?.source).toBe("card");
    expect(COMMON_REWARDS).toContainEqual(got?.reward);
    expect(playerOf(opened.state, "a").offer).toBeNull();
    expect(run(box, { a: move(1, 0) }, rules, 4).events).toEqual(opened.events);

    const jackpot = withThings(apart(), { items: [{ pos: v(1, 0), kind: "jackpot" }] });
    const rich = run(jackpot, { a: move(1, 0) }, rules);
    expect(eventsOf(rich.events, "rewarded")[0]?.reward).toEqual({ kind: "maxHp", amount: 6 });
    expect(playerOf(rich.state, "a").maxHp).toBe(26);
    expect(playerOf(rich.state, "a").build).toEqual([{ kind: "maxHp", amount: 6 }]);
  });

  test("同じマスへ同時に入ろうとしたときは、重いほうが入って拾う", () => {
    const start = withThings(
      stateWith(rules, [
        { id: "a", pos: v(0, 0), hp: 10 },
        { id: "heavy", pos: v(2, 0), hp: 10 },
      ]),
      { items: [{ pos: v(1, 0), kind: "heal" }] },
    );
    const { state, events } = run(start, { a: move(1, 0), heavy: move(1, 0) }, rules);
    expect(eventsOf(events, "pickedUp").map((event) => event.player)).toEqual(["heavy"]);
    expect(playerOf(state, "heavy").hp).toBe(16);
    expect(playerOf(state, "a").hp).toBe(10);
  });

  test("押されて止まったマスの物も拾う", () => {
    const pusher = withSkills("a", {
      normal: skill({ power: 1, area: "around", effects: [{ kind: "push", distance: 1 }] }),
    });
    const pushRules = rulesWith([pusher, char("b")], map);
    const start = withThings(
      stateWith(pushRules, [
        { id: "a", pos: v(0, 0) },
        { id: "b", pos: v(1, 0), hp: 10 },
      ]),
      { items: [{ pos: v(2, 0), kind: "heal" }] },
    );
    const { state, events } = run(
      start,
      { a: { kind: "attack", target: null }, b: attack(4, 4) },
      pushRules,
    );
    expect(playerOf(state, "b").pos).toEqual(v(2, 0));
    expect(eventsOf(events, "pickedUp")).toEqual([
      { type: "pickedUp", player: "b", pos: v(2, 0), kind: "heal", stage: 3 },
    ]);
    // 1を失ってから、6回復する
    expect(playerOf(state, "b").hp).toBe(15);
  });
});

describe("箱の中の雑魚", () => {
  /** 横1列（5マス）。a は左端 */
  const lane = flat(5, 1);
  const laneRules = rulesWith([char("a"), char("b"), heavy], lane);
  const inLane = (mobs: CenterMob[], b: Vec = v(4, 0)) =>
    withThings(
      stateWith(laneRules, [
        { id: "a", pos: v(0, 0) },
        { id: "b", pos: b },
      ]),
      { mobs },
    );

  test("攻撃を当てると体力が減り、0にすると倒せる。倒した人が、経験値を得る", () => {
    const first = run(inLane([mob("m", v(1, 0))]), { a: attack(1, 0) }, laneRules);
    expect(eventsOf(first.events, "action")[0]).toMatchObject({ player: "a", hit: true });
    expect(eventsOf(first.events, "mobHit")).toEqual([
      { type: "mobHit", mob: "m", by: "a", amount: 3, hpAfter: 1, stage: 3 },
    ]);
    expect(first.state.mobs[0]?.hp).toBe(1);
    expect(playerView(first.state, "b", laneRules).mobs).toEqual(first.state.mobs);

    const second = run(first.state, { a: attack(1, 0) }, laneRules);
    expect(second.state.mobs).toEqual([]);
    expect(eventsOf(second.events, "mobDefeated")).toEqual([
      { type: "mobDefeated", mob: "m", by: ["a"], stage: 3 },
    ]);
    // 弱い雑魚の経験値は2（外周の雑魚と同じ）
    expect(eventsOf(second.events, "xpGained")).toEqual([
      { type: "xpGained", player: "a", amount: 2, xp: 2, stage: 3 },
    ]);
    expect(playerOf(second.state, "a").xp).toBe(2);
    // 雑魚は攻撃しない
    expect(playerOf(second.state, "a").hp).toBe(20);
  });

  test("範囲の技なら、相手と雑魚をまとめて殴れる", () => {
    const sweeper = withSkills("a", { normal: skill({ power: 3, area: "sweep" }) });
    const sweepRules = rulesWith([sweeper, char("b")], map);
    const start = withThings(
      stateWith(sweepRules, [
        { id: "a", pos: v(1, 1) },
        { id: "b", pos: v(1, 2) },
      ]),
      { mobs: [mob("m", v(0, 2)), mob("n", v(2, 2))] },
    );
    const { state, events } = run(start, { a: attack(1, 2), b: attack(4, 4) }, sweepRules);
    expect(playerOf(state, "b").hp).toBe(17);
    expect(eventsOf(events, "mobHit").map((event) => event.mob)).toEqual(["m", "n"]);
  });

  test("とどめが同じ段で重なったら、当てた全員が経験値を得る", () => {
    const start = inLane([mob("m", v(1, 0))], v(2, 0));
    const { state, events } = run(start, { a: attack(1, 0), b: attack(1, 0) }, laneRules);
    expect(state.mobs).toEqual([]);
    expect(eventsOf(events, "mobDefeated")[0]?.by).toEqual(["a", "b"]);
    expect(playerOf(state, "a").xp).toBe(2);
    expect(playerOf(state, "b").xp).toBe(2);
  });

  test("雑魚のいるマスには入れない（通り道をふさぐ）", () => {
    const { state } = run(inLane([mob("m", v(1, 0))]), { a: move(3, 0) }, laneRules);
    expect(playerOf(state, "a").pos).toEqual(v(0, 0));
    const open = run(inLane([mob("m", v(3, 0))]), { a: move(3, 0) }, laneRules);
    expect(playerOf(open.state, "a").pos).toEqual(v(2, 0));
  });

  test("直線の射線をふさぐ。手前の雑魚に当たり、その先の相手には届かない", () => {
    const shooter = withSkills("a", {
      normal: skill({ power: 3, maxRange: 4, trajectory: "straight" }),
    });
    const shootRules = rulesWith([shooter, char("b")], lane);
    const start = withThings(
      stateWith(shootRules, [
        { id: "a", pos: v(0, 0) },
        { id: "b", pos: v(3, 0) },
      ]),
      { mobs: [mob("m", v(2, 0))] },
    );
    const { state, events } = run(start, { a: attack(3, 0), b: attack(4, 0) }, shootRules);
    expect(playerOf(state, "b").hp).toBe(20);
    expect(eventsOf(events, "mobHit")).toEqual([
      { type: "mobHit", mob: "m", by: "a", amount: 3, hpAfter: 1, stage: 3 },
    ]);
  });

  test("突進は、雑魚にぶつかると止まって当たる。雑魚は押されない", () => {
    const rammer = withSkills("a", {
      skill2: skill({
        power: 4,
        maxRange: 3,
        trajectory: "straight",
        timing: "move",
        cooldown: 3,
        effects: [{ kind: "dash" }, { kind: "push", distance: 2 }],
      }),
    });
    const ramRules = rulesWith([rammer, char("b")], lane);
    const start = withThings(
      stateWith(ramRules, [
        { id: "a", pos: v(0, 0) },
        { id: "b", pos: v(4, 0) },
      ]),
      { mobs: [mob("m", v(2, 0))] },
    );
    const { state, events } = run(start, { a: useSkill("skill2", v(3, 0)) }, ramRules);
    expect(playerOf(state, "a").pos).toEqual(v(1, 0));
    expect(state.mobs).toEqual([]);
    expect(eventsOf(events, "mobHit")).toEqual([
      { type: "mobHit", mob: "m", by: "a", amount: 4, hpAfter: 0, stage: 2 },
    ]);
    expect(eventsOf(events, "action")[0]).toMatchObject({ player: "a", hit: true, stage: 2 });
  });

  test("押された相手は、雑魚のいるマスへは入らない", () => {
    const pusher = withSkills("a", {
      normal: skill({ power: 1, area: "around", effects: [{ kind: "push", distance: 2 }] }),
    });
    const pushRules = rulesWith([pusher, char("b")], lane);
    const start = withThings(
      stateWith(pushRules, [
        { id: "a", pos: v(0, 0) },
        { id: "b", pos: v(1, 0) },
      ]),
      { mobs: [mob("m", v(3, 0))] },
    );
    const { state } = run(
      start,
      { a: { kind: "attack", target: null }, b: attack(0, 0) },
      pushRules,
    );
    expect(playerOf(state, "b").pos).toEqual(v(2, 0));
    // 周囲に当たる技は、雑魚にも当たる（ここでは届かない）。雑魚は動かない
    expect(state.mobs[0]?.pos).toEqual(v(3, 0));
  });

  test("雑魚への攻撃は箱の中にいる人に、経験値は本人にだけ配る", () => {
    const start = inLane([mob("m", v(1, 0))]);
    start.mobs[0] = { ...mob("m", v(1, 0)), hp: 1 };
    const { events } = run(start, { a: attack(1, 0), b: attack(3, 0) }, laneRules);
    const seen = (id: string) => eventsFor(start, events, id).map((event) => event.type);
    expect(seen("a")).toEqual(["action", "action", "mobHit", "mobDefeated", "xpGained"]);
    expect(seen("b")).toEqual(["action", "action", "mobHit", "mobDefeated"]);
  });
});
