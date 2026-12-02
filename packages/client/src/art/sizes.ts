import { Paint } from "./paint.ts";
import { PALETTE } from "./palette.ts";
import { type HeldDef, HOLDS, type HoldDef, heldFor, POSES, type RigDef } from "./rig.ts";

/**
 * 武器の大きさの見本（たたき台）。絵を作る前に、長さ・持ち方の全体像を見比べるためのもの。
 * 絵ではなく、長さだけを表す棒（寸法の棒）を、キャラに持たせて並べる。
 *
 * 傾きは決めない。片手で降ろして持つものは、握りと重心の距離から、垂れ方が自動で決まる（rig.ts）。
 * 数値はすべて仮。もろみそ先生が役割と大きさを決めたら、ここを書き換える。
 * 決まった数値は、絵を生成するときの大きさの指定にも使う。
 */
export interface SizeEntry {
  id: string;
  /** 全体の長さ（体の高さを1とする） */
  length: number;
  /** 刃・穂先・斧頭の長さ（全体の長さに対する割合）。銃は、銃身の長さ */
  head: number;
  /** 先の形。blade = 刃 / point = 穂先 / axe = 斧頭（片側へ張り出す）/ gun = 銃（握りが、銃身と直角に下へ出る） */
  shape: "blade" | "point" | "axe" | "gun";
  /** 握る位置（柄の端が0、先が1）。銃は、うしろの端が0、銃口が1 */
  grip: number;
  /** 2つめの握り（両手で持つものだけ） */
  grip2: number | null;
  hold: keyof typeof HOLDS;
  /** 両手に1つずつ持つか */
  dual: boolean;
}

export const SIZE_SHEET: readonly SizeEntry[] = [
  {
    id: "dagger",
    length: 0.28,
    head: 0.62,
    shape: "blade",
    grip: 0.12,
    grip2: null,
    hold: "oneHand",
    dual: false,
  },
  {
    id: "sword",
    length: 0.55,
    head: 0.76,
    shape: "blade",
    grip: 0.1,
    grip2: null,
    hold: "oneHand",
    dual: false,
  },
  {
    id: "greatsword",
    length: 1.05,
    head: 0.8,
    shape: "blade",
    grip: 0.05,
    grip2: 0.15,
    hold: "bothHands",
    dual: false,
  },
  {
    id: "handAxe",
    length: 0.4,
    head: 0.32,
    shape: "axe",
    grip: 0.14,
    grip2: null,
    hold: "oneHand",
    dual: true,
  },
  {
    id: "greatAxe",
    length: 0.95,
    head: 0.3,
    shape: "axe",
    grip: 0.08,
    grip2: null,
    hold: "shoulder",
    dual: false,
  },
  {
    id: "javelin",
    length: 0.85,
    head: 0.16,
    shape: "point",
    grip: 0.45,
    grip2: null,
    hold: "oneHand",
    dual: false,
  },
  {
    id: "spear",
    length: 1.6,
    head: 0.12,
    shape: "point",
    grip: 0.03,
    grip2: 0.3,
    hold: "twoHand",
    dual: false,
  },
  // 銃（2026-12-01。「今の構えで行けるか」を確かめるために足した。長さと握りの位置は、たたき台）
  {
    id: "revolver",
    length: 0.2,
    head: 0.55,
    shape: "gun",
    grip: 0.15,
    grip2: null,
    hold: "point",
    dual: false,
  },
  {
    id: "assaultRifle",
    length: 0.7,
    head: 0.3,
    shape: "gun",
    grip: 0.3,
    grip2: 0.5,
    hold: "shoulderAim",
    dual: false,
  },
  {
    id: "sniperRifle",
    length: 1.15,
    head: 0.5,
    shape: "gun",
    grip: 0.18,
    grip2: 0.3,
    hold: "shoulderAim",
    dual: false,
  },
  {
    id: "machineGun",
    length: 0.95,
    head: 0.4,
    shape: "gun",
    grip: 0.25,
    grip2: 0.47,
    hold: "hipAim",
    dual: false,
  },
];

/** 重心を求めるときの、刃・穂先・斧頭（金属）の重さ。柄の、同じ長さあたりの重さを1とする */
const HEAD_WEIGHT = 3;

/** 寸法の棒の、柄の太さと、先の幅（体の高さに対する割合） */
const SHAFT = 0.035;
const HEAD_WIDE = { blade: 0.08, point: 0.07, axe: 0.2 };

/** 銃の寸法の棒の、本体の太さと、握りの長さ（体の高さに対する割合） */
const GUN_THICK = 0.055;
const GUN_HANDLE = 0.07;

/**
 * 銃の寸法の棒。銃口を上にして描く（前へ向けると、握りが下へ出る）。
 * 銀色が銃身、砂色が本体と銃床、桃色が握るところ
 */
function gunGauge(entry: SizeEntry, rig: RigDef): HeldDef {
  const unit = rig.body.height;
  const long = Math.max(6, Math.round(entry.length * unit));
  const barrel = Math.max(2, Math.round(SHAFT * unit));
  const thick = Math.max(barrel + 1, Math.round(GUN_THICK * unit));
  const handle = Math.max(3, Math.round(GUN_HANDLE * unit));
  const barrelLong = Math.max(2, Math.round(entry.head * long));
  const along = (ratio: number) => (long - 1) * (1 - ratio);
  const p = new Paint(thick + handle, long);
  p.rect(0, 0, barrel, barrelLong, PALETTE.steel);
  p.rect(0, barrelLong, thick, long - barrelLong, PALETTE.sand);
  // 握りは、銃身と直角に出る
  p.rect(thick, Math.round(along(entry.grip)) - 1, handle, 3, PALETTE.pink);
  if (entry.grip2 !== null) {
    const y = Math.round(along(entry.grip2));
    p.rect(0, y - 1, y < barrelLong ? barrel : thick, 3, PALETTE.pink);
  }
  return {
    sprite: p.done(),
    grip: { x: thick + (handle - 1) / 2, y: along(entry.grip) },
    // 前を支える手は、下から添える
    grip2: entry.grip2 === null ? null : { x: thick - 1, y: along(entry.grip2) },
    heavy: { x: (thick - 1) / 2, y: along(0.5) },
    butt: { x: (thick - 1) / 2, y: long - 1 },
    slot: "hand",
    hold: HOLDS[entry.hold],
    dual: entry.dual,
  };
}

/** 寸法の棒を、そのキャラの体の大きさに合わせて作る */
export function gaugeFor(entry: SizeEntry, rig: RigDef): HeldDef {
  if (entry.shape === "gun") return gunGauge(entry, rig);
  const unit = rig.body.height;
  const long = Math.max(4, Math.round(entry.length * unit));
  const shaft = Math.max(2, Math.round(SHAFT * unit));
  const wide = Math.max(shaft + 2, Math.round(HEAD_WIDE[entry.shape] * unit));
  const headLong = Math.max(2, Math.round(entry.head * long));
  // 斧頭は前（右）へ張り出す。刃と穂先は、柄を真ん中にして左右へ広げる
  const width = entry.shape === "axe" ? shaft + wide : wide;
  const shaftX = entry.shape === "axe" ? 0 : Math.floor((wide - shaft) / 2);
  const p = new Paint(width, long);
  p.rect(shaftX, 0, shaft, long, PALETTE.sand);
  if (entry.shape === "blade") {
    p.rect(0, 0, wide, headLong, PALETTE.steel);
    p.rect(wide - 2, 0, 2, headLong, PALETTE.steelShade);
    // つば
    p.rect(0, headLong, wide, 2, PALETTE.gold);
  } else if (entry.shape === "point") {
    p.poly(
      [
        [Math.floor(wide / 2), 0],
        [wide - 1, headLong - 2],
        [Math.floor(wide / 2), headLong],
        [0, headLong - 2],
      ],
      PALETTE.steel,
    );
  } else {
    p.rect(shaft, 2, wide, headLong, PALETTE.steel);
    p.rect(shaft + wide - 2, 2, 2, headLong, PALETTE.steelShade);
  }
  const at = (ratio: number) => ({ x: shaftX + (shaft - 1) / 2, y: (long - 1) * (1 - ratio) });
  // 握るところに、目印の帯を付ける
  for (const ratio of [entry.grip, entry.grip2]) {
    if (ratio === null) continue;
    p.rect(shaftX, Math.round(at(ratio).y) - 1, shaft, 3, PALETTE.pink);
  }
  // 重心: 金属のほう（先）へ寄る。柄の端を0、先を1として求める
  const headMid = 1 - entry.head / 2;
  const shaftMid = (1 - entry.head) / 2;
  const headMass = HEAD_WEIGHT * entry.head;
  const shaftMass = 1 - entry.head;
  const balance = (headMid * headMass + shaftMid * shaftMass) / (headMass + shaftMass);
  return {
    sprite: p.done(),
    grip: at(entry.grip),
    grip2: entry.grip2 === null ? null : at(entry.grip2),
    heavy: at(balance),
    slot: "hand",
    hold: HOLDS[entry.hold],
    dual: entry.dual,
  };
}

// ───────── 決まった8つの武器（持っている姿と、振った姿） ─────────

/** 1つの姿。姿で形が変わるもの（弓、鞭）は、姿ごとに別の棒を持つ */
export interface PoseEntry {
  /** その姿のときの長さ（体の高さを1とする） */
  length: number;
  /** その姿の、寸法の棒。絵があるもの（御札）は、絵をそのまま使う */
  gauge: (rig: RigDef) => HeldDef | null;
  hold: HoldDef;
}

/** 決まった武器の、2つの姿（2026-12-02 のたたき台。長さと構えは仮） */
export interface LoadoutEntry {
  id: string;
  holding: PoseEntry;
  swung: PoseEntry;
}

const cells = (rig: RigDef, ratio: number, least = 2): number =>
  Math.max(least, Math.round(ratio * rig.body.height));

/** 盾の寸法の板: 正面から見た形。真ん中の桃色が握るところ */
function shieldGauge(rig: RigDef, tall: number): HeldDef {
  const h = cells(rig, tall);
  const w = cells(rig, tall * 0.7);
  const p = new Paint(w, h);
  p.rect(0, 0, w, h, PALETTE.steelShade);
  p.rect(2, 2, w - 4, h - 4, PALETTE.steel);
  const center = { x: (w - 1) / 2, y: (h - 1) / 2 };
  p.rect(Math.round(center.x) - 1, Math.round(center.y) - 1, 3, 3, PALETTE.pink);
  return {
    sprite: p.done(),
    grip: center,
    grip2: null,
    heavy: center,
    slot: "front",
    hold: HOLDS.raise,
  };
}

/**
 * 弓の寸法の棒。弓を立てて描く（弦は、うしろ = 左）。
 * pull は、弦を引く深さ（体の高さに対する割合）。0 なら、引いていない弓
 */
function bowGauge(rig: RigDef, long: number, pull: number): HeldDef {
  const h = cells(rig, long);
  const back = cells(rig, pull, 0);
  const curve = cells(rig, 0.05);
  const stave = cells(rig, SHAFT);
  // 弦の頂点（引く手の位置）が左端。弓の握りが右端
  const w = Math.max(back, curve) + stave + 1;
  const right = w - stave;
  const mid = (h - 1) / 2;
  const p = new Paint(w, h);
  // 弓: 握りから、両端がうしろへ反る
  p.line(right, Math.round(mid), right - curve, 0, PALETTE.sand, stave);
  p.line(right, Math.round(mid), right - curve, h - 1, PALETTE.sand, stave);
  // 弦: 引いていなければ、両端をまっすぐ結ぶ。引いていれば、頂点まで折れる
  const apexX = back > 0 ? right - back : right - curve;
  p.line(right - curve, 0, apexX, Math.round(mid), PALETTE.steelShade);
  p.line(right - curve, h - 1, apexX, Math.round(mid), PALETTE.steelShade);
  p.rect(right, Math.round(mid) - 2, stave, 5, PALETTE.pink);
  const grip = { x: right + (stave - 1) / 2, y: mid };
  if (back > 0) p.rect(apexX - 1, Math.round(mid) - 1, 3, 3, PALETTE.pink);
  return {
    sprite: p.done(),
    grip,
    grip2: back > 0 ? { x: apexX, y: mid } : null,
    heavy: grip,
    slot: "hand",
    hold: POSES.bowCarry,
  };
}

// 絵があるもの（御札・槍・大斧・グローブ・鞭・手裏剣）は、絵をそのまま持たせる。大盾と弓は、まだ棒
const talisman = (): HeldDef | null => heldFor("weapon.talisman");
const spear = (): HeldDef | null => heldFor("weapon.spear");
const axe = (): HeldDef | null => heldFor("weapon.axe");
const glove = (): HeldDef | null => heldFor("weapon.glove");
const coil = (): HeldDef | null => heldFor("weapon.whip");
const whip = (): HeldDef | null => heldFor("weapon.whip.swung");
const shuriken = (): HeldDef | null => heldFor("weapon.shuriken");

export const LOADOUT_SHEET: readonly LoadoutEntry[] = [
  {
    id: "shield",
    holding: { length: 0.6, gauge: (rig) => shieldGauge(rig, 0.6), hold: POSES.shieldCarry },
    swung: { length: 0.6, gauge: (rig) => shieldGauge(rig, 0.6), hold: POSES.push },
  },
  {
    id: "axe",
    holding: { length: 0.95, gauge: axe, hold: HOLDS.shoulder },
    swung: { length: 0.95, gauge: axe, hold: POSES.chop },
  },
  {
    id: "spear",
    holding: { length: 1.6, gauge: spear, hold: HOLDS.twoHand },
    swung: { length: 1.6, gauge: spear, hold: POSES.thrust },
  },
  {
    id: "talisman",
    holding: { length: 0.25, gauge: talisman, hold: HOLDS.farRaise },
    swung: { length: 0.25, gauge: talisman, hold: POSES.farThrow },
  },
  {
    id: "bow",
    holding: { length: 0.9, gauge: (rig) => bowGauge(rig, 0.9, 0), hold: POSES.bowCarry },
    swung: { length: 0.9, gauge: (rig) => bowGauge(rig, 0.9, 0.24), hold: POSES.bowDraw },
  },
  {
    id: "glove",
    holding: { length: 0.2, gauge: glove, hold: POSES.guard },
    swung: { length: 0.2, gauge: glove, hold: POSES.punch },
  },
  {
    id: "whip",
    holding: { length: 0.3, gauge: coil, hold: POSES.carry },
    swung: { length: 1.5, gauge: whip, hold: POSES.lash },
  },
  {
    id: "shuriken",
    holding: { length: 0.15, gauge: shuriken, hold: POSES.ready },
    swung: { length: 0.15, gauge: shuriken, hold: POSES.fling },
  },
];
