import { FIGURES } from "./figures.ts";
import { FOX_PALETTE, FOX_PARTS } from "./generated/fox.ts";
import { WEAPON_ART } from "./generated/weapons.ts";
import { cropRows, darken, enlarge, fromRows, type Point, place, type SpriteDef } from "./paint.ts";

/**
 * キャラの絵を、部品から組み立てる（画面には触らない。ここでは、置く位置と角度を決めるだけ）。
 *
 * 部品は、それぞれが独立したドット絵で、支点と回転角を持つ。**絵は打ち直さず、絵のまま回して重ねる。**
 * - 体（立ち絵）
 * - 腕: 上の腕と下の腕。肩とひじが支点。同じ絵を、手前の腕と奥の腕の両方に使う。
 *   奥の腕は、体に隠れて見えないときも、必ず重ねておく（構えが変われば、体のかげから出てくる）
 * - 持つもの（武器など）: 握りの点が支点
 *
 * 重ねる順は、奥から「奥の腕 → 体 → 手前の腕」。持つものは、その間の好きなところへ差し込める。
 * 持つものごとに「構え」を決める: 片手で持つ / 両手で持つ / わきに抱える など。
 *
 * 持つものの決まり:
 * - 足もと（台座の高さ = 地面）より下へは出さない。出るときは、地面に付くところまで起こす
 * - 片手で降ろして持つものは、重さで先が下がる。握り（支点）と重心が近いほど水平に持てて、
 *   遠いほど大きく下がる。長い刃のものは、先が地面に付くまで垂れる
 *
 * 構えの決め方は2通り:
 * - 腕が先（刃物・長柄）: 腕の形を決めて、手に持つものを付ける。傾きは、重さや、もう片方の手の届き方で決まる
 * - 向きが先（銃・弓・突き）: 持つものの位置と向きを決めて、両腕を握りに届くように曲げて合わせる
 *
 * 姿は2つ: 持っている姿と、振った姿。どちらも「構え」で表す（振った姿は、POSES にある構え）。
 * 着ける物（グローブ）は、手に持つのではなく、下の腕の向きに付いて回る。両手に着ける
 */

/** 体と腕 */
export interface RigDef {
  body: SpriteDef;
  /** 体の、手前の腕を付ける位置 */
  shoulder: Point;
  /** 奥の腕の肩が、手前の肩からどれだけずれるか */
  farShoulder: Point;
  /** 腕（下へたらした向きで描く）。肩・ひじ・手の点 */
  arm: SpriteDef;
  armShoulder: Point;
  armElbow: Point;
  armHand: Point;
}

/** 腕1本の形。swing = 肩で前へ振り上げる角度（0 = 下へたらす、90 = まっすぐ前）、bend = ひじを前へ曲げる角度 */
export interface ArmPose {
  swing: number;
  bend: number;
}

/**
 * 持つものを差し込む位置（重ねる順）。
 * front = 手前の腕より手前 / hand = 手前の腕と体の間 / back = 体と奥の腕の間 / behind = 奥の腕よりうしろ
 */
export type Slot = "front" | "hand" | "back" | "behind";

/** 向きを先に決める構えで、持つものを置く位置 */
export interface FixDef {
  /** 持つものの、どの点を体に合わせるか。butt = 肩に当てる点（銃床の端）/ grip = 握り */
  by: "butt" | "grip";
  /** その点を置く位置。手前の肩からのずれ（体の高さを1とする。x は前、y は下） */
  at: Point;
}

/** 構え */
export interface HoldDef {
  /** 手前の腕 */
  near: ArmPose;
  /** 奥の腕（reach のときは、ここに書いた形ではなく、握りへ届く形になる） */
  far: ArmPose;
  /** どちらの手で持つか */
  main: "near" | "far";
  /**
   * 奥の腕を、伸ばして2つめの握りへ届かせるか。
   * true なら、持つものの傾きは「奥の手が、ちょうど2つめの握りに届く角度」に決まる（tilt は、届かないときだけ使う）
   */
  reach: boolean;
  /**
   * 奥の腕も伸ばして、2つめの握りに添えるか（伸ばした両手で持つ）。
   * reach と違い、持つものの傾きは変えない（重さで決まった傾きのまま、奥の手を添える）
   */
  support?: boolean;
  /** 持つものを付ける場所。hand = 手 / tuck = わき（ひじの内側に抱える） */
  attach: "hand" | "tuck";
  /**
   * 持つものの傾き。0 = 立てたまま。-90 = 前へ水平。それより小さいと、先が下がる。
   * "droop" = 重さにまかせる（握りと重心の距離で、下がり方が決まる）
   */
  tilt: number | "droop";
  /**
   * 向きを先に決める構え（銃のように、狙いを付けるもの）。
   * 持つものを、tilt の向きのまま、体の決まった位置に置く。そのあと、両腕を握りに届くように曲げて合わせる
   * （near・far に書いた形は、握りがないほうの腕にだけ使う）
   */
  fix?: FixDef;
}

/** 手に持つもの */
export interface HeldDef {
  sprite: SpriteDef;
  /** 握る位置。ここが支点 */
  grip: Point;
  /** 2つめの握り（もう片方の手）。両手で持つものだけ */
  grip2: Point | null;
  /** 重心（金属の多いほうへ寄る）。重さにまかせて持つときの、下がり方を決める */
  heavy: Point;
  /** 肩に当てる点（銃床の端）。銃だけ */
  butt?: Point;
  slot: Slot;
  hold: HoldDef;
  /** 同じものを、もう片方の手にも持つか（二刀） */
  dual?: boolean;
  /**
   * 着ける物か（グローブなど）。両手に着けて、下の腕の向きに付いて回る。
   * 絵は、腕を下へたらした向きで描く。grip は手首の点で、ここを手の位置に合わせる
   */
  worn?: boolean;
}

/** 重ねる1枚。sprite の pivot（支点）を、絵の中の at に置き、angle 度だけ回す */
export interface Layer {
  sprite: SpriteDef;
  pivot: Point;
  at: Point;
  /** 下向きのものが、前（右）へ振り上がる向きを正とする */
  angle: number;
}

/** 組み立てた姿。layers は奥から順。座標は、体の絵の左上を (0,0) とする */
export interface Figure {
  layers: Layer[];
  /** 体の幅と高さ（駒にするとき、体を基準に大きさと位置を決める） */
  bodyWidth: number;
  bodyHeight: number;
}

const REST: ArmPose = { swing: 0, bend: 0 };

/** 二刀のときの、奥の腕の形 */
const OFF_HAND: ArmPose = { swing: 30, bend: 0 };

/** 何も持たないとき: 両腕をたらす */
const IDLE: HoldDef = {
  near: REST,
  far: REST,
  main: "near",
  reach: false,
  attach: "hand",
  tilt: 0,
};

/** 構えの型（仮）。武器ごとに、どれを使うかを決める */
export const HOLDS = {
  /**
   * 片手で持つ（武器）: 腕は降ろしたまま握る。傾きは、重さにまかせる。
   * 短いものは水平に近く、長い刃のものは、先が地面に付くまで垂れる
   */
  oneHand: {
    near: { swing: 12, bend: 0 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: "droop",
  },
  /**
   * 伸ばした両手で持つ（重くて長いもの）: 両腕とも伸ばしたまま、柄を握る。
   * 傾きは、重さにまかせる。長い刃は、先が地面に付くまで垂れる
   */
  bothHands: {
    near: { swing: 24, bend: 0 },
    far: REST,
    main: "near",
    reach: false,
    support: true,
    attach: "hand",
    tilt: "droop",
  },
  /** 手前の手で、前にかざす（盾など） */
  raise: {
    near: { swing: 60, bend: 0 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: 0,
  },
  /** 奥の手を伸ばして、前にかざす（札など）。手前の腕は降ろしたまま */
  farRaise: {
    near: REST,
    far: { swing: 82, bend: 0 },
    main: "far",
    reach: false,
    attach: "hand",
    tilt: 0,
  },
  /**
   * 両手で持つ（長柄）: 手前の腕は曲げて、柄の端（刃の反対）を腰で握る。
   * 奥の腕は伸ばして、その先を握る。穂先は前へ長く突き出る
   */
  twoHand: {
    near: { swing: -55, bend: 94 },
    far: REST,
    main: "near",
    reach: true,
    attach: "hand",
    tilt: -78,
  },
  /** 片手で前へ向ける（拳銃）: 手前の腕を前へ伸ばす。重さでは垂らさず、水平に向ける */
  point: {
    near: { swing: 80, bend: 0 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: -90,
  },
  /**
   * 肩に当てて狙う（小銃）: 銃床の端を肩に当てて、銃身を水平に向ける。
   * 両腕は、握りに届くように曲げて合わせる
   */
  shoulderAim: {
    near: REST,
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: -90,
    fix: { by: "butt", at: { x: -0.02, y: 0.02 } },
  },
  /**
   * 腰で構える（機関銃）: 握りを腰の前に置いて、銃身を水平に向ける。
   * 両腕は、握りに届くように曲げて合わせる
   */
  hipAim: {
    near: REST,
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: -90,
    fix: { by: "grip", at: { x: 0.04, y: 0.24 } },
  },
  /** わきに抱える: 手前の腕を曲げて、ひじの内側にはさむ */
  tuck: {
    near: { swing: -8, bend: 80 },
    far: REST,
    main: "near",
    reach: false,
    attach: "tuck",
    tilt: -78,
  },
  /** 肩に担ぐ: 手前の腕を曲げて柄の端を胸の前で握り、頭のほうを肩のうしろへ倒す */
  shoulder: {
    near: { swing: 4, bend: 104 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: 58,
  },
} as const satisfies Record<string, HoldDef>;

/**
 * 決まった8つの武器の、2つの姿の構え（仮）。
 * 「持っている姿」のうち、HOLDS にないものと、「振った姿」をここに置く
 */
export const POSES = {
  /** 盾を、手前の腕を曲げて体の前に持つ */
  shieldCarry: {
    near: { swing: 18, bend: 72 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: 0,
  },
  /** 盾を前へ突き出す */
  push: {
    near: { swing: 92, bend: 0 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: 0,
  },
  /** 両手で前へ振り下ろす（斧）: 手前の腕を前へ出し、奥の手を添える。先は、地面に付くところで止まる */
  chop: {
    near: { swing: 52, bend: 0 },
    far: REST,
    main: "near",
    reach: false,
    support: true,
    attach: "hand",
    tilt: -128,
  },
  /** 両手で前へ突き出す（槍）: 水平に向けて、前の手が伸びきるところまで出す */
  thrust: {
    near: REST,
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: -90,
    fix: { by: "grip", at: { x: -0.08, y: 0.08 } },
  },
  /** 奥の手で前へ投げる（札）: 腕を伸ばしきって、札を前へ倒す */
  farThrow: {
    near: REST,
    far: { swing: 100, bend: 0 },
    main: "far",
    reach: false,
    attach: "hand",
    tilt: -80,
  },
  /** 弓を、奥の手で体の前に持つ（引いていない） */
  bowCarry: {
    near: REST,
    far: REST,
    main: "far",
    reach: false,
    attach: "hand",
    tilt: -14,
    fix: { by: "grip", at: { x: 0.16, y: 0.1 } },
  },
  /** 弓を前に立てて、手前の手で弦を引く */
  bowDraw: {
    near: REST,
    far: REST,
    main: "far",
    reach: false,
    attach: "hand",
    tilt: 0,
    fix: { by: "grip", at: { x: 0.33, y: 0.02 } },
  },
  /** 両手を胸の前で構える（グローブ） */
  guard: {
    near: { swing: 28, bend: 112 },
    far: { swing: 50, bend: 96 },
    main: "near",
    reach: false,
    attach: "hand",
    tilt: 0,
  },
  /** 手前の腕を、前へまっすぐ伸ばす（グローブ）。奥の腕は、構えたまま引く */
  punch: {
    near: { swing: 90, bend: 0 },
    far: { swing: 22, bend: 118 },
    main: "near",
    reach: false,
    attach: "hand",
    tilt: 0,
  },
  /** 巻いた鞭を、腰の横に下げて持つ */
  carry: {
    near: { swing: 16, bend: 22 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: 0,
  },
  /** 伸びた鞭を、前へ振り出す */
  lash: {
    near: { swing: 80, bend: 0 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: -97,
  },
  /** 手前の手で、胸の前に構える（手裏剣） */
  ready: {
    near: { swing: 14, bend: 108 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: 0,
  },
  /** 腕を前へ振りきる（手裏剣）。投げるものは、指先で前へ倒す */
  fling: {
    near: { swing: 98, bend: 0 },
    far: REST,
    main: "near",
    reach: false,
    attach: "hand",
    tilt: -90,
  },
} as const satisfies Record<string, HoldDef>;

const point = (pair: readonly [number, number]): Point => ({ x: pair[0], y: pair[1] });

/** 部品がそろっている動物（いまは、試しに作った狐だけ） */
export const RIGS: Readonly<Record<string, RigDef>> = {
  fox: {
    body: fromRows(FOX_PARTS.body, FOX_PALETTE),
    shoulder: point(FOX_PARTS.shoulder),
    farShoulder: { x: 4, y: 0 },
    arm: fromRows(FOX_PARTS.arm, FOX_PALETTE),
    armShoulder: point(FOX_PARTS.armShoulder),
    // ひじは、生成した腕の絵の真ん中あたり（仮。曲げた腕の絵を別に用意したら、そちらを使う）
    armElbow: { x: 7, y: 17 },
    armHand: point(FOX_PARTS.armHand),
  },
};

/** コードで描いた粗い武器（32×32）を、部品のキャラに持たせるときの倍率 */
const COARSE_SCALE = 2;

function coarse(
  name: string,
  points: { grip: Point; grip2: Point | null; heavy: Point },
  slot: Slot,
  hold: HoldDef,
): HeldDef | null {
  const sprite = FIGURES[name];
  if (!sprite) return null;
  const scaled = (p: Point): Point => ({ x: p.x * COARSE_SCALE, y: p.y * COARSE_SCALE });
  return {
    sprite: enlarge(sprite, COARSE_SCALE),
    grip: scaled(points.grip),
    grip2: points.grip2 ? scaled(points.grip2) : null,
    heavy: scaled(points.heavy),
    slot,
    hold,
  };
}

/** 絵の、その行にある色のあるマスの、横の真ん中 */
function midX(sprite: SpriteDef, y: number): number {
  const row = Math.max(0, Math.min(sprite.height - 1, Math.round(y)));
  let first = -1;
  let last = -1;
  for (let x = 0; x < sprite.width; x++) {
    if (!sprite.cells[row * sprite.width + x]) continue;
    if (first < 0) first = x;
    last = x;
  }
  return first < 0 ? (sprite.width - 1) / 2 : (first + last) / 2;
}

function art(name: keyof typeof WEAPON_ART): SpriteDef {
  return fromRows(WEAPON_ART[name].rows, WEAPON_ART[name].palette);
}

/**
 * 生成した、柄のある武器の絵（先を上にして立てた向き）を、持つものにする。
 * 握りと重心は、柄の端を0、先を1とした位置で決める（大きさの見本で決めた値）
 */
function generated(
  name: keyof typeof WEAPON_ART,
  at: { grip: number; grip2: number | null; heavy: number },
  slot: Slot,
  hold: HoldDef,
): HeldDef {
  const sprite = art(name);
  const on = (ratio: number): Point => {
    const y = (sprite.height - 1) * (1 - ratio);
    return { x: midX(sprite, y), y };
  };
  return {
    sprite,
    grip: on(at.grip),
    grip2: at.grip2 === null ? null : on(at.grip2),
    heavy: on(at.heavy),
    slot,
    hold,
  };
}

/** 生成した、小さい物の絵を、持つものにする。握りは、上から row 行めの、色のあるマスの真ん中 */
function small(
  name: keyof typeof WEAPON_ART,
  row: number,
  slot: Slot,
  hold: HoldDef,
  worn = false,
): HeldDef {
  const sprite = art(name);
  const grip = { x: midX(sprite, row), y: row };
  return { sprite, grip, grip2: null, heavy: grip, slot, hold, worn };
}

/**
 * 部品のキャラが持つ武器。御札・槍・大斧・鞭・グローブ・手裏剣は生成した絵。
 * 大盾は仮に、コードで描いた絵を大きくして使う。弓は、まだ絵がない
 */
const HELD: Readonly<Record<string, HeldDef | null>> = {
  // 札は、奥の手を伸ばして持つ（奥の腕のうしろに重ねて、手が札の上に来るようにする）
  "weapon.talisman": {
    sprite: fromRows(FOX_PARTS.talisman, FOX_PALETTE),
    grip: point(FOX_PARTS.talismanGrip),
    grip2: null,
    heavy: { x: 5, y: 15 },
    slot: "behind",
    hold: HOLDS.farRaise,
  },
  // 槍（長さ1.6）は両手で持つ: 柄の端と、その先
  "weapon.spear": generated("spear", { grip: 0.03, grip2: 0.3, heavy: 0.6 }, "hand", HOLDS.twoHand),
  // 大斧（長さ0.95。両刃）は肩に担ぐ。振るときは、2つめの握りに奥の手を添える
  "weapon.axe": generated("axe", { grip: 0.08, grip2: 0.38, heavy: 0.75 }, "hand", HOLDS.shoulder),
  // 鞭: 持っているときは巻いた輪（柄が上）、振ったときは伸びた鞭（柄が下。軽いので、重さでは垂らさない）
  "weapon.whip": small("coil", 4, "hand", POSES.carry),
  "weapon.whip.swung": generated(
    "whip",
    { grip: 0.05, grip2: null, heavy: 0.05 },
    "hand",
    POSES.lash,
  ),
  // グローブ: 着ける物。白いすそ（上の4行）のすぐ下を、手の位置に合わせる
  "weapon.glove": small("glove", 4, "front", POSES.guard, true),
  // 手裏剣: 真ん中を持つ。小さいので、手より手前に重ねる
  "weapon.shuriken": small("shuriken", 6, "front", POSES.ready),
  "weapon.shield": coarse(
    "weapon.shield",
    { grip: { x: 7, y: 21 }, grip2: null, heavy: { x: 7, y: 21 } },
    "front",
    HOLDS.raise,
  ),
};

export function heldFor(weaponName: string): HeldDef | null {
  return HELD[weaponName] ?? null;
}

// ───────── 角度と位置の計算 ─────────

const RAD = Math.PI / 180;

/** ベクトルを、angle 度だけ回す（下向きのものが、前へ振り上がる向きが正） */
export function turn(v: Point, angle: number): Point {
  const cos = Math.cos(angle * RAD);
  const sin = Math.sin(angle * RAD);
  return { x: v.x * cos + v.y * sin, y: -v.x * sin + v.y * cos };
}

/** ベクトルの向き（turn と同じ決まりの角度。真下が0、前が90） */
function angleOf(v: Point): number {
  return Math.atan2(v.x, v.y) / RAD;
}

const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const length = (v: Point): number => Math.hypot(v.x, v.y);

/** 腕の絵を、ひじで上と下に分けたもの（つなぎ目は少し重ねる） */
interface ArmParts {
  upper: SpriteDef;
  lower: SpriteDef;
  /** 下の腕の絵の中での、ひじの位置 */
  lowerElbow: Point;
}

const ELBOW_OVERLAP = 3;
const armCache = new Map<SpriteDef, { near: ArmParts; far: ArmParts }>();

/** 奥にあるものを暗くする量 */
const FAR_SHADE = 0.14;

const shadeCache = new WeakMap<SpriteDef, SpriteDef>();

/** 奥にあるものとして、少し暗くした絵 */
function shaded(sprite: SpriteDef): SpriteDef {
  let dark = shadeCache.get(sprite);
  if (!dark) {
    dark = darken(sprite, FAR_SHADE);
    shadeCache.set(sprite, dark);
  }
  return dark;
}

function armParts(rig: RigDef): { near: ArmParts; far: ArmParts } {
  let parts = armCache.get(rig.arm);
  if (!parts) {
    const cut = Math.max(0, rig.armElbow.y - ELBOW_OVERLAP);
    const upper = cropRows(rig.arm, 0, rig.armElbow.y + ELBOW_OVERLAP);
    const lower = cropRows(rig.arm, cut, rig.arm.height);
    const lowerElbow = { x: rig.armElbow.x, y: rig.armElbow.y - cut };
    parts = {
      near: { upper, lower, lowerElbow },
      far: { upper: shaded(upper), lower: shaded(lower), lowerElbow },
    };
    armCache.set(rig.arm, parts);
  }
  return parts;
}

/** 肩の位置と腕の形から、腕の2枚（下の腕 → 上の腕の順）と、手・わきの位置を決める */
function poseArm(rig: RigDef, parts: ArmParts, shoulder: Point, armPose: ArmPose) {
  const elbow = add(shoulder, turn(sub(rig.armElbow, rig.armShoulder), armPose.swing));
  const lowerAngle = armPose.swing + armPose.bend;
  const hand = add(elbow, turn(sub(rig.armHand, rig.armElbow), lowerAngle));
  const layers: Layer[] = [
    { sprite: parts.lower, pivot: parts.lowerElbow, at: elbow, angle: lowerAngle },
    { sprite: parts.upper, pivot: rig.armShoulder, at: shoulder, angle: armPose.swing },
  ];
  return { layers, hand, tuck: elbow };
}

/** 2つの円の交わるところ（a から ra、b から rb の距離にある点）を、2つとも返す。交わらなければ null */
function meetBoth(a: Point, ra: number, b: Point, rb: number): [Point, Point] | null {
  const between = sub(b, a);
  const gap = length(between);
  if (gap === 0 || gap > ra + rb || gap < Math.abs(ra - rb)) return null;
  const along = (ra * ra - rb * rb + gap * gap) / (2 * gap);
  const off = Math.sqrt(Math.max(0, ra * ra - along * along));
  const unit = { x: between.x / gap, y: between.y / gap };
  const mid = add(a, { x: unit.x * along, y: unit.y * along });
  return [
    add(mid, { x: -unit.y * off, y: unit.x * off }),
    add(mid, { x: unit.y * off, y: -unit.x * off }),
  ];
}

/** 2つの円の交わるところのうち、前（右）にあるほうを返す。交わらなければ null */
function meet(a: Point, ra: number, b: Point, rb: number): Point | null {
  const both = meetBoth(a, ra, b, rb);
  if (!both) return null;
  return both[0].x >= both[1].x ? both[0] : both[1];
}

/** 角度を、-180 より大きく 180 以下にそろえる */
function wrap(angle: number): number {
  const turned = ((angle % 360) + 360) % 360;
  return turned > 180 ? turned - 360 : turned;
}

/**
 * 手が target にちょうど届く、腕の形を求める（肩とひじを曲げて合わせる）。
 * ひじは、前へしか曲がらない。腕を伸ばしても届かないときは、伸ばして target へ向ける（手は届かない）
 */
function reachPose(rig: RigDef, shoulder: Point, target: Point): ArmPose {
  const upper = sub(rig.armElbow, rig.armShoulder);
  const lower = sub(rig.armHand, rig.armElbow);
  const elbows = meetBoth(shoulder, length(upper), target, length(lower));
  if (!elbows) {
    const whole = sub(rig.armHand, rig.armShoulder);
    return { swing: wrap(angleOf(sub(target, shoulder)) - angleOf(whole)), bend: 0 };
  }
  // 下の腕が、上の腕より前へ向くほう（ひじが前へ曲がるほう）を選ぶ
  const flex = (elbow: Point) => wrap(angleOf(sub(target, elbow)) - angleOf(sub(elbow, shoulder)));
  const elbow = flex(elbows[0]) >= flex(elbows[1]) ? elbows[0] : elbows[1];
  const swing = wrap(angleOf(sub(elbow, shoulder)) - angleOf(upper));
  const bend = wrap(angleOf(sub(target, elbow)) - angleOf(lower) - swing);
  return { swing, bend };
}

// ───────── 重さと地面 ─────────

/**
 * 重さにまかせて持ったときに、先が水平からどれだけ下がるか（度）。
 * 握りと重心の距離（体の高さを1とする）の2乗に比例させる: 短いものはほとんど下がらず、長いものは大きく下がる
 */
const DROOP = 500;
const DROOP_MAX = 85;

function droopTilt(held: HeldDef, bodyHeight: number): number {
  const lever = length(sub(held.heavy, held.grip)) / bodyHeight;
  return -(90 + Math.min(DROOP_MAX, DROOP * lever * lever));
}

const solidCache = new WeakMap<SpriteDef, Point[]>();

/** 絵の、色のあるマス */
function solids(sprite: SpriteDef): Point[] {
  let cells = solidCache.get(sprite);
  if (!cells) {
    cells = [];
    for (let y = 0; y < sprite.height; y++) {
      for (let x = 0; x < sprite.width; x++) {
        if (sprite.cells[y * sprite.width + x]) cells.push({ x, y });
      }
    }
    solidCache.set(sprite, cells);
  }
  return cells;
}

/** 持つものの、いちばん低いところ（絵の中の y） */
function lowest(held: HeldDef, at: Point, tilt: number): number {
  let low = Number.NEGATIVE_INFINITY;
  for (const cell of solids(held.sprite)) {
    low = Math.max(low, at.y + turn(sub(cell, held.grip), tilt).y + 0.5);
  }
  return low;
}

/**
 * 持つものが地面（足もと）より下へ出ないように、傾きを直す。
 * 出ているときは、地面に付くところまで、少しずつ起こす（立てる向きへ戻す）
 */
function settle(held: HeldDef, at: Point, tilt: number, ground: number): number {
  let angle = tilt;
  for (let step = 0; step < 180 && lowest(held, at, angle) > ground; step++) {
    angle += angle < 0 ? 1 : -1;
  }
  return angle;
}

/**
 * 向きを先に決める構えで、握りを置く位置を求める。
 * 向きは変えない。地面より下へ出るときは、出たぶんだけ持ち上げる
 */
function fixAt(rig: RigDef, held: HeldDef, fix: FixDef, tilt: number, ground: number): Point {
  const unit = rig.body.height;
  const spot = add(rig.shoulder, { x: fix.at.x * unit, y: fix.at.y * unit });
  const by = fix.by === "butt" && held.butt ? held.butt : held.grip;
  const grip = add(spot, turn(sub(held.grip, by), tilt));
  const over = lowest(held, grip, tilt) - ground;
  return over > 0 ? { x: grip.x, y: grip.y - over } : grip;
}

/**
 * 体・腕・持つものの、置く位置と角度を決める。
 * held が null なら、何も持たずに両腕をたらす。hold を渡すと、持つものの決まった構えの代わりに、その構えを使う。
 */
export function pose(rig: RigDef, held: HeldDef | null, hold?: HoldDef): Figure {
  const stance = hold ?? held?.hold ?? IDLE;
  const parts = armParts(rig);
  let near = poseArm(rig, parts.near, rig.shoulder, stance.near);
  const farShoulder = add(rig.shoulder, rig.farShoulder);
  let far = poseArm(rig, parts.far, farShoulder, held?.dual ? OFF_HAND : stance.far);
  // 足もと（台座の高さ）が地面
  const ground = rig.body.height - 0.5;
  let item: Layer | null = null;
  let second: Layer | null = null;
  /** 奥の手に着ける物（奥の腕より手前、体よりうしろに重ねる） */
  let farWorn: Layer | null = null;

  if (held?.worn) {
    // 着ける物: 両手に着けて、下の腕の向きに付いて回る
    const farPose = held.dual ? OFF_HAND : stance.far;
    item = {
      sprite: held.sprite,
      pivot: held.grip,
      at: near.hand,
      angle: stance.near.swing + stance.near.bend,
    };
    farWorn = {
      sprite: shaded(held.sprite),
      pivot: held.grip,
      at: far.hand,
      angle: farPose.swing + farPose.bend,
    };
  } else if (held && stance.fix) {
    // 向きが先: 持つものを置いてから、両腕を握りへ届かせる（握りは持つ手、2つめの握りはもう片方の手）
    const tilt = stance.tilt === "droop" ? droopTilt(held, rig.body.height) : stance.tilt;
    const grip = fixAt(rig, held, stance.fix, tilt, ground);
    const support = held.grip2 ? add(grip, turn(sub(held.grip2, held.grip), tilt)) : null;
    const nearTarget = stance.main === "far" ? support : grip;
    const farTarget = stance.main === "far" ? grip : support;
    if (nearTarget) {
      near = poseArm(rig, parts.near, rig.shoulder, reachPose(rig, rig.shoulder, nearTarget));
    }
    if (farTarget) {
      far = poseArm(rig, parts.far, farShoulder, reachPose(rig, farShoulder, farTarget));
    }
    item = { sprite: held.sprite, pivot: held.grip, at: grip, angle: tilt };
  } else if (held) {
    const arm = stance.main === "far" ? far : near;
    const anchor = stance.attach === "tuck" ? arm.tuck : arm.hand;
    let tilt = stance.tilt === "droop" ? droopTilt(held, rig.body.height) : stance.tilt;
    if (stance.reach && held.grip2) {
      // 奥の腕は伸ばしたまま。手が2つめの握りにちょうど届くように、持つものの傾きを決める
      const span = sub(held.grip2, held.grip);
      const reachOf = sub(rig.armHand, rig.armShoulder);
      const target = meet(anchor, length(span), farShoulder, length(reachOf));
      const farHand = target ?? add(anchor, turn(span, tilt));
      if (target) tilt = angleOf(sub(target, anchor)) - angleOf(span);
      const swing = angleOf(sub(farHand, farShoulder)) - angleOf(reachOf);
      far = poseArm(rig, parts.far, farShoulder, { swing, bend: 0 });
    } else {
      tilt = settle(held, anchor, tilt, ground);
      if (stance.support && held.grip2) {
        // 奥の腕も伸ばして、2つめの握りへ向ける（持つものの傾きは変えない）
        const reachOf = sub(rig.armHand, rig.armShoulder);
        const second = add(anchor, turn(sub(held.grip2, held.grip), tilt));
        const swing = angleOf(sub(second, farShoulder)) - angleOf(reachOf);
        far = poseArm(rig, parts.far, farShoulder, { swing, bend: 0 });
      }
    }
    // 奥の手で持つものは、奥にあるので少し暗くする
    const sprite = stance.main === "far" ? shaded(held.sprite) : held.sprite;
    item = { sprite, pivot: held.grip, at: anchor, angle: tilt };
    if (held.dual) {
      // 二刀: 奥の手にも同じものを持つ（奥の腕のうしろに重ねる）
      second = {
        sprite: shaded(held.sprite),
        pivot: held.grip,
        at: far.hand,
        angle: settle(held, far.hand, tilt, ground),
      };
    }
  }

  const slot = held?.slot;
  const body: Layer = { sprite: rig.body, pivot: { x: 0, y: 0 }, at: { x: 0, y: 0 }, angle: 0 };
  const layers: Layer[] = [];
  if (item && slot === "behind") layers.push(item);
  if (second) layers.push(second);
  layers.push(...far.layers);
  if (farWorn) layers.push(farWorn);
  if (item && slot === "back") layers.push(item);
  layers.push(body);
  if (item && slot === "hand") layers.push(item);
  layers.push(...near.layers);
  if (item && slot === "front") layers.push(item);
  return { layers, bodyWidth: rig.body.width, bodyHeight: rig.body.height };
}

/** 何も持たない立ち絵を、1枚のドット絵にする（どの部品も回さないので、そのまま重ねられる） */
export function portrait(rig: RigDef): SpriteDef {
  const figure = pose(rig, null);
  return place(
    figure.layers.map((layer) => ({
      sprite: layer.sprite,
      x: Math.round(layer.at.x - layer.pivot.x),
      y: Math.round(layer.at.y - layer.pivot.y),
    })),
  ).sprite;
}
