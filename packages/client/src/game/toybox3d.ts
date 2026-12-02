import {
  BoxGeometry,
  type BufferGeometry,
  Color,
  CylinderGeometry,
  Euler,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshLambertMaterial,
  PlaneGeometry,
  Quaternion,
  SphereGeometry,
  Vector3,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

/**
 * 箱の中（中央の盤）の、まわりの景色。
 * 盤は、お片付け箱の底に置いてある。左・右・奥に木の壁が立ち、
 * 盤と壁のあいだは、放り込まれたおもちゃ（ブロック、ボール、積み木）で埋まっている。
 * ルールは一切知らない。遊ぶ所（盤）には、何も置かない。
 */

/** 見た目の寸法と色。ルールの数値ではない */
const LOOK = {
  /** 盤の端から、左右の壁・奥の壁までの間（マス）。手前は、見える所までおもちゃを置く */
  gapSide: 5.5,
  gapBack: 3.6,
  front: 3.4,
  /** 壁の高さ（画面の上の端より上まで届かせる）と、手前へ伸ばす長さ */
  wallHeight: 16,
  wallFront: 30,
  /** 箱の壁（ダンボールの一色。模様は付けない）と、底の色 */
  wall: "#c49a66",
  floor: "#4a2c1a",
  /** おもちゃを置く間隔と、置く位置の散らし幅 */
  step: 0.86,
  jitter: 0.2,
  /** 盤のすぐ外は空けておく（盤の縁が見分けられるように） */
  clearance: 0.8,
  /**
   * 山の高さ（盤のいちばん下の段の、上の面から測る）:
   * 盤のそばの高さ、左右の壁ぎわの高さ、奥の壁ぎわの高さ（上の HUD の後ろに、壁が見えるように低め）、
   * 手前の上限、でこぼこの幅、盤から離れるにつれて高くなる曲がり具合
   */
  lowTop: -0.35,
  highSide: 4.6,
  highBack: 1.9,
  frontTop: -0.1,
  bumps: 0.5,
  curve: 1.5,
  /** 山の上から、何個ぶんを積むか（下は見えないので、置かない） */
  layers: 3,
  /** おもちゃの色を、箱の色へ寄せる割合（盤より沈ませて、遊ぶ所を浮き立たせる） */
  sink: 0.4,
  sinkTo: "#5a3822",
  /** 傾きの幅（ラジアン） */
  tilt: 0.3,
  /** 大きなおもちゃ（ボール、太鼓）の数 */
  bigToys: 9,
} as const;

/** おもちゃの色（盤のブロックと同じ原色に、いくつか足したもの） */
const TOY_COLORS = [
  "#3aa35a",
  "#ffd23f",
  "#e8483f",
  "#2f6fd0",
  "#fdf6e3",
  "#f08a24",
  "#e07fb0",
  "#35b3c9",
] as const;

export interface ToyBoxShape {
  /** 盤の広さ（マス） */
  width: number;
  depth: number;
  /** 箱の底の高さ（盤のいちばん下） */
  floorY: number;
  /** 盤のいちばん下の段の、上の面の高さ */
  boardTop: number;
}

function hash(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) >>> 0;
  n = ((n ^ (n >> 13)) * 1274126177) >>> 0;
  return (n ^ (n >> 16)) >>> 0;
}

/** 0 以上 1 未満の、決まった乱数（同じ引数なら、いつも同じ値。画面が毎回同じになる） */
function rand(a: number, b: number, salt: number): number {
  return (hash(a * 31 + salt * 977, b * 17 + salt * 131) % 10000) / 10000;
}

/** 山に積むおもちゃの形。height は、積んだときに占める高さ */
interface ToyShape {
  geometry: BufferGeometry;
  height: number;
  /** 選ばれやすさ */
  weight: number;
}

function toyShapes(): ToyShape[] {
  const stud = new CylinderGeometry(0.14, 0.14, 0.07, 12);
  const brick = (long: number): BufferGeometry => {
    const body = new BoxGeometry(0.9 * long, 0.6, 0.9).toNonIndexed();
    const studs: BufferGeometry[] = [];
    for (let i = 0; i < long * 2; i++) {
      const dx = (i - (long * 2 - 1) / 2) * 0.45;
      for (const dz of [-0.225, 0.225]) {
        studs.push(stud.clone().translate(dx, 0.335, dz).toNonIndexed());
      }
    }
    return mergeGeometries([body, ...studs]);
  };
  return [
    { geometry: brick(1), height: 0.6, weight: 5 },
    { geometry: brick(2), height: 0.6, weight: 3 },
    // 積み木（四角・円柱・三角）
    { geometry: new BoxGeometry(0.72, 0.72, 0.72), height: 0.72, weight: 2 },
    { geometry: new CylinderGeometry(0.36, 0.36, 0.8, 18), height: 0.7, weight: 2 },
    { geometry: new CylinderGeometry(0.5, 0.5, 0.8, 3), height: 0.6, weight: 1 },
    // ボール
    { geometry: new SphereGeometry(0.4, 18, 12), height: 0.7, weight: 2 },
  ];
}

/**
 * 盤のまわりの景色（箱の底・壁・おもちゃの山）を作る。
 * 原点は、盤の真ん中（盤の表示と同じ）。奥が -z、手前が +z
 */
export function buildToyBox(shape: ToyBoxShape): Group {
  const group = new Group();
  const halfW = shape.width / 2;
  const halfD = shape.depth / 2;
  const left = -halfW - LOOK.gapSide;
  const right = halfW + LOOK.gapSide;
  const back = -halfD - LOOK.gapBack;

  // 箱の底（おもちゃのすき間から、少しだけ見える）
  const floor = new Mesh(
    new PlaneGeometry(right - left + 2, LOOK.wallFront - back + 2),
    new MeshLambertMaterial({ color: LOOK.floor }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(0, shape.floorY, (back + LOOK.wallFront) / 2);
  floor.receiveShadow = true;
  group.add(floor);

  // 壁（左・右・奥）。手前は、のぞき込む側なので作らない。影は落とさない（盤が暗くならないように）
  const wall = (width: number, x: number, z: number, turn: boolean): void => {
    const mesh = new Mesh(
      new PlaneGeometry(width, LOOK.wallHeight),
      new MeshLambertMaterial({ color: LOOK.wall }),
    );
    mesh.position.set(x, shape.floorY + LOOK.wallHeight / 2, z);
    if (turn) mesh.rotation.y = x < 0 ? Math.PI / 2 : -Math.PI / 2;
    mesh.receiveShadow = true;
    group.add(mesh);
  };
  wall(right - left, 0, back, false);
  const sideLength = LOOK.wallFront - back;
  wall(sideLength, left, (back + LOOK.wallFront) / 2, true);
  wall(sideLength, right, (back + LOOK.wallFront) / 2, true);

  // おもちゃの山
  const shapes = toyShapes();
  const totalWeight = shapes.reduce((sum, entry) => sum + entry.weight, 0);
  const placed: { matrix: Matrix4; color: Color }[][] = shapes.map(() => []);
  const sinkTo = new Color(LOOK.sinkTo);
  const position = new Vector3();
  const rotation = new Quaternion();
  const scale = new Vector3(1, 1, 1);
  const euler = new Euler();

  /** 山の高さ（でこぼこを足す前）。盤のそばは低く、壁ぎわほど高い */
  const heapTop = (x: number, z: number): number => {
    const dx = Math.max(0, Math.abs(x) - halfW);
    const dz = Math.max(0, Math.abs(z) - halfD);
    const span = (gap: number, d: number): number =>
      Math.min(1, Math.max(0, (d - LOOK.clearance) / (gap - LOOK.clearance))) ** LOOK.curve;
    const side = LOOK.lowTop + (LOOK.highSide - LOOK.lowTop) * span(LOOK.gapSide, dx);
    const rear = z < 0 ? LOOK.lowTop + (LOOK.highBack - LOOK.lowTop) * span(LOOK.gapBack, dz) : 0;
    let top = Math.max(side, rear, LOOK.lowTop);
    // 手前は、盤を隠さないように低いまま。左右の山も、手前へ来るほど低くする
    if (z > halfD) {
      if (dx < LOOK.clearance) top = Math.min(top, LOOK.frontTop);
      else top -= ((z - halfD) / LOOK.front) * 0.35 * (top - LOOK.lowTop);
    }
    return shape.boardTop + top;
  };

  const frontEdge = halfD + LOOK.front;
  const columns = Math.ceil((right - left) / LOOK.step);
  const rows = Math.ceil((frontEdge - back) / LOOK.step);
  for (let row = 0; row <= rows; row++) {
    for (let column = 0; column <= columns; column++) {
      const x = left + 0.45 + column * LOOK.step + (rand(column, row, 1) - 0.5) * 2 * LOOK.jitter;
      const z = back + 0.45 + row * LOOK.step + (rand(column, row, 2) - 0.5) * 2 * LOOK.jitter;
      if (x > right - 0.4 || z > frontEdge) continue;
      // 盤からの遠さ（盤の上と、すぐ外には置かない）
      const dx = Math.max(0, Math.abs(x) - halfW);
      const dz = Math.max(0, Math.abs(z) - halfD);
      const away = Math.max(dx, dz);
      if (away < LOOK.clearance) continue;

      // 盤に近い所ほど、でこぼこを小さくする（盤の縁より上へ、はみ出さないように）
      const near = Math.min(1, (away - LOOK.clearance) / 2);
      const top = heapTop(x, z) + (rand(column, row, 3) - 0.5) * 2 * LOOK.bumps * near;

      // 山の上から、決まった数だけ積む
      let y = top;
      for (let layer = 0; layer < LOOK.layers && y > shape.floorY; layer++) {
        let pick = rand(column, row, 10 + layer) * totalWeight;
        let index = 0;
        while (index < shapes.length - 1 && pick >= (shapes[index]?.weight ?? 0)) {
          pick -= shapes[index]?.weight ?? 0;
          index++;
        }
        const toy = shapes[index];
        if (!toy) continue;
        y -= toy.height / 2;
        // いちばん上は、よく傾ける（放り込まれた感じ）。下の層は、あまり傾けない
        const tilt = LOOK.tilt * (layer === 0 ? 1 : 0.4);
        euler.set(
          (rand(column, row, 20 + layer) - 0.5) * 2 * tilt,
          rand(column, row, 30 + layer) * Math.PI * 2,
          (rand(column, row, 40 + layer) - 0.5) * 2 * tilt,
        );
        rotation.setFromEuler(euler);
        position.set(x, y, z);
        const tint = TOY_COLORS[Math.floor(rand(column, row, 50 + layer) * TOY_COLORS.length)];
        const color = new Color(tint ?? TOY_COLORS[0]).lerp(sinkTo, LOOK.sink);
        placed[index]?.push({
          matrix: new Matrix4().compose(position, rotation, scale),
          color,
        });
        y -= toy.height / 2;
      }
    }
  }

  shapes.forEach((toy, index) => {
    const list = placed[index] ?? [];
    if (list.length === 0) return;
    const mesh = new InstancedMesh(toy.geometry, new MeshLambertMaterial(), list.length);
    list.forEach((entry, at) => {
      mesh.setMatrixAt(at, entry.matrix);
      mesh.setColorAt(at, entry.color);
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  });

  // 大きなおもちゃ（ボールと太鼓）を、壁ぎわの山の上に、いくつか転がしておく
  const ball = new SphereGeometry(1, 24, 16);
  const drum = new CylinderGeometry(1, 1, 1.1, 24);
  for (let i = 0; i < LOOK.bigToys; i++) {
    // 奥は、上の HUD の後ろになるので置かない。左右の山だけに置く
    const side = i % 2 === 0 ? -1 : 1;
    const size = 0.8 + rand(i, 7, 60) * 0.55;
    const x = side * (halfW + LOOK.gapSide * (0.5 + rand(i, 7, 61) * 0.4));
    const z = -halfD + rand(i, 7, 62) * (shape.depth - 1);
    const y = heapTop(x, z);
    const tint = TOY_COLORS[Math.floor(rand(i, 7, 63) * TOY_COLORS.length)] ?? TOY_COLORS[0];
    const material = new MeshLambertMaterial({
      color: new Color(tint).lerp(sinkTo, LOOK.sink * 0.6),
    });
    const mesh = new Mesh(i % 4 === 3 ? drum : ball, material);
    mesh.scale.setScalar(size);
    mesh.position.set(x, y + size * 0.4, z);
    mesh.rotation.set(rand(i, 7, 64) * 0.5, rand(i, 7, 65) * 3, rand(i, 7, 66) * 0.5);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    group.add(mesh);
  }

  return group;
}
