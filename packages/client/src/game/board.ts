import type { CenterItem, CenterMapDef, CenterMob, PlayerId, Vec } from "@brawl/core";
import {
  BoxGeometry,
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  type Group,
  HalfFloatType,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  NearestFilter,
  type Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  Points,
  PointsMaterial,
  Raycaster,
  Scene,
  SphereGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
  WebGLRenderTarget,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { levelColor, TERRAIN, tileFrame } from "../art/textures.ts";
import {
  createPieceView,
  PIECE,
  type Piece,
  type PieceView,
  spriteStretchFor,
  updatePieceView,
} from "./pieces3d.ts";
import { buildToyBox } from "./toybox3d.ts";
import { buildToy, toyHeight } from "./toys3d.ts";

export type { Piece } from "./pieces3d.ts";

/** 升目の色分けの種類。後に書いたものが上に重なる */
/** trace = 直前の結果の跡（動く前にいたマス、攻撃されたマス） */
export type HighlightKind = "trace" | "move" | "target" | "effect" | "selected";

export interface Highlight {
  kind: HighlightKind;
  cells: readonly Vec[];
}

/** 見た目の寸法と色。ルールの数値ではない */
const LOOK = {
  /** 1段の高さ */
  level: 0.66,
  /** 盤（いちばん下の段）の、下へ伸ばす厚み */
  base: 0.55,
  /** 積んだブロックの幅（1マスに対する割合）と、ぽっちの高さ・半径 */
  brick: 0.96,
  stud: 0.07,
  studRadius: 0.15,
  /** カメラの見下ろし角（水平から何度下を向くか）と画角 */
  pitchDeg: 42,
  fovDeg: 30,
  obstacleHeight: 0.8,
  highlight: {
    trace: 0xd9c7ff,
    move: 0x4db8ff,
    target: 0xff5d6c,
    effect: 0xffc247,
    selected: 0xffffff,
  },
  /** 画面の上下の端をぼかす強さ（ピクセル）と、ぼかさない帯の半分の高さ（画面比） */
  blurPixels: 5,
  /** ぼかさない帯の半分の高さ（盤面に使える高さに対する比）と、ぼけきるまでの幅（画面比） */
  focusBand: 0.42,
  blurRamp: 0.2,
  /** 画面の上と下に重ねる HUD のために空けておく高さ（ピクセル） */
  hudTop: 136,
  hudBottom: 72,
  /**
   * 画面の左右の端に置く、四隅の札のために空けておく幅（ピクセル）。
   * 札の幅（style.css の .keycard と同じ: 画面の幅に対する割合と、下限・上限）に、余白を足したもの
   */
  hudSide: { share: 0.145, min: 140, max: 204, margin: 34 },
  /** 箱の中の、おもちゃのすき間の色（背景）と、明かりの届く広さ（盤のまわりのおもちゃの山まで） */
  backdrop: "#3a2416",
  lightReach: 15,
  /** カーソル: 大きさ（1マスに対する割合）、決められるマスの色と、決められないマスの色・濃さ */
  cursor: 1.2,
  cursorOk: 0xffffff,
  cursorNo: 0xffb0b8,
  cursorNoOpacity: 0.55,
  dust: 22,
  /** 結果の跡の濃さ */
  traceOpacity: 0.45,
  /** 降ってくるブロック: 落ち始める高さ、ブロックごとの時間差（落ちる時間に対する割合） */
  dropFrom: 9,
  /** 降ってくるマスの影: 色、大きさ（1マスに対する割合）の幅。ゆっくり大きくなったり小さくなったりする */
  shadowColor: "24,14,46",
  shadowMin: 0.95,
  shadowMax: 1.3,
  /** 箱の中の雑魚を、外周より大きく見せる倍率 */
  mobScale: 1.5,
  /** 物・雑魚が消えるまでの時間 */
  vanishMs: 260,
} as const;

/** 1マスぶんの地形（積んだブロック、ぽっち、色分けの枠） */
interface Column {
  cell: Vec;
  height: number;
  obstacle: boolean;
  /** このマスの部品（落とす・作り直すときに、まとめて扱う） */
  parts: Object3D[];
  overlay: Mesh<PlaneGeometry, MeshBasicMaterial> | null;
}

/** 落ちてくる途中の部品 */
/** 降ってくる動きの時間。delayMs だけ待ってから、durationMs かけて落ちる */
export interface FallTiming {
  durationMs: number;
  delayMs: number;
}

interface Fall {
  object: Object3D;
  baseY: number;
  startAt: number;
  durationMs: number;
}

/** 盤の上に置いてある物（箱・回復・豪華な箱・雑魚） */
interface Thing {
  group: Group;
  cell: Vec;
  /** 頭上までの高さ（印を出す位置）と、見せる倍率 */
  tall: number;
  scale: number;
  /** 消え始めた時刻（消えていなければ null） */
  vanishAt: number | null;
}

const keyOf = (cell: Vec): string => `${cell.x},${cell.y}`;

/** 降ってくるブロックの影: 濃い丸。ふちだけ、少しぼかす */
function dropShadow(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, `rgba(${LOOK.shadowColor},0.92)`);
    gradient.addColorStop(0.74, `rgba(${LOOK.shadowColor},0.88)`);
    gradient.addColorStop(0.9, `rgba(${LOOK.shadowColor},0.4)`);
    gradient.addColorStop(1, `rgba(${LOOK.shadowColor},0)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  }
  return new CanvasTexture(canvas);
}

/** カーソル: マスの四隅のかぎ括弧。どの色のブロックの上でも見えるよう、白の下に藍色を敷く */
function cursorFrame(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const corners = (color: string, inset: number, thick: number, long: number): void => {
      ctx.fillStyle = color;
      for (const x of [inset, size - inset - long]) {
        for (const y of [inset, size - inset - thick]) ctx.fillRect(x, y, long, thick);
      }
      for (const x of [inset, size - inset - thick]) {
        for (const y of [inset, size - inset - long]) ctx.fillRect(x, y, thick, long);
      }
    };
    corners("#2b2550", 0, 11, 25);
    corners("#ffffff", 2, 7, 21);
  }
  const texture = new CanvasTexture(canvas);
  texture.magFilter = NearestFilter;
  return texture;
}

/** 画面の上下の端だけをぼかす（ミニチュア風のぴんぼけ） */
const TiltShiftShader = {
  uniforms: {
    tDiffuse: { value: null },
    direction: { value: new Vector2(1, 0) },
    band: { value: LOOK.focusBand },
    ramp: { value: LOOK.blurRamp },
    focus: { value: 0.5 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 direction;
    uniform float band;
    uniform float ramp;
    uniform float focus;
    varying vec2 vUv;
    void main() {
      float amount = smoothstep(band, band + ramp, abs(vUv.y - focus));
      vec2 off = direction * amount;
      vec4 sum = texture2D(tDiffuse, vUv) * 0.227027;
      sum += texture2D(tDiffuse, vUv + off * 1.3846) * 0.316216;
      sum += texture2D(tDiffuse, vUv - off * 1.3846) * 0.316216;
      sum += texture2D(tDiffuse, vUv + off * 3.2308) * 0.070270;
      sum += texture2D(tDiffuse, vUv - off * 3.2308) * 0.070270;
      gl_FragColor = sum;
    }
  `,
};

interface Tween {
  group: Group;
  from: Vector3;
  to: Vector3;
  startedAt: number;
  durationMs: number;
}

function hash(x: number, y: number): number {
  let n = (x * 374761393 + y * 668265263) >>> 0;
  n = ((n ^ (n >> 13)) * 1274126177) >>> 0;
  return (n ^ (n >> 16)) >>> 0;
}

/**
 * 中央マップの表示。
 * ルールは一切知らない。渡された位置と色分けを描き、クリックされたマスを知らせるだけ。
 */
export class Board {
  onCellClick: ((cell: Vec) => void) | null = null;
  onCellHover: ((cell: Vec | null) => void) | null = null;
  /** 毎フレーム呼ばれる（DOM のラベルを動かすため） */
  onFrame: (() => void) | null = null;
  /** 右クリックされた（取り消しに使う） */
  onSecondary: (() => void) | null = null;

  private readonly container: HTMLElement;
  /** 盤の広さ */
  private readonly width: number;
  private readonly depth: number;
  /** 積み上がる高さの上限（カメラの引きを、最初から合わせておく） */
  private readonly maxHeight: number;
  private readonly renderer: WebGLRenderer;
  private readonly composer: EffectComposer;
  private readonly blurH: ShaderPass;
  private readonly blurV: ShaderPass;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(LOOK.fovDeg, 1, 0.1, 200);
  private readonly raycaster = new Raycaster();
  private readonly pickable: Mesh[] = [];
  private readonly overlays = new Map<string, Mesh<PlaneGeometry, MeshBasicMaterial>>();
  private readonly pieces = new Map<PlayerId, PieceView>();
  private readonly resizeObserver: ResizeObserver;
  private readonly dust: Points<BufferGeometry, PointsMaterial>;
  private readonly spriteStretch = spriteStretchFor(LOOK.pitchDeg);
  private readonly scratch = new Vector3();
  private tweens: Tween[] = [];
  /** マスごとの地形。降ってきたブロックで、高さが変わっていく */
  private readonly columns = new Map<string, Column>();
  private readonly materials = new Map<string, MeshLambertMaterial>();
  private readonly shapes: {
    plate: BufferGeometry;
    brick: BufferGeometry;
    studs: BufferGeometry;
    pinBody: BufferGeometry;
    pinBand: BufferGeometry;
    pinHead: BufferGeometry;
  };
  private readonly frameMap = tileFrame();
  private readonly shadowMap = dropShadow();
  /** 次のサイクルの終わりにブロックが降ってくるマスの影 */
  private readonly shadows = new Map<string, Mesh<PlaneGeometry, MeshBasicMaterial>>();
  /** 盤の上の物（鍵は、雑魚なら id、物なら「item:x,y」） */
  private readonly things = new Map<string, Thing>();
  private falls: Fall[] = [];
  /** ブロックが下に積もって、持ち上がる（または埋まって消える）のを待っている物 */
  private lifts: { thing: Thing; at: number; bury: boolean }[] = [];
  /** カーソル（W・A・S・D で動かす、決める前の狙い） */
  private readonly cursor: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private cursorCell: Vec | null = null;
  private frame = 0;
  private hovered: string | null = null;

  constructor(container: HTMLElement, map: CenterMapDef, maxHeight: number) {
    this.container = container;
    this.width = map.width;
    this.depth = map.depth;
    this.maxHeight = Math.max(maxHeight, ...map.cells.map((cell) => cell.height));

    const stud = new CylinderGeometry(LOOK.studRadius, LOOK.studRadius, LOOK.stud, 14);
    this.shapes = {
      // いちばん下の段は、盤の厚みのぶんだけ下へ伸ばす
      plate: new BoxGeometry(1, LOOK.level + LOOK.base, 1),
      // 積んだブロックは、少しだけ小さくして、1個ずつに見せる
      brick: new BoxGeometry(LOOK.brick, LOOK.level, LOOK.brick),
      studs: mergeGeometries(
        [-0.25, 0.25].flatMap((dx) =>
          [-0.25, 0.25].map((dz) => stud.clone().translate(dx, LOOK.stud / 2, dz)),
        ),
      ),
      pinBody: new CylinderGeometry(0.2, 0.34, LOOK.obstacleHeight, 16),
      pinBand: new CylinderGeometry(0.275, 0.3, 0.12, 16),
      pinHead: new SphereGeometry(0.24, 16, 10),
    };

    this.renderer = new WebGLRenderer({ antialias: false, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    container.append(this.renderer.domElement);

    // 明かりは、外周の明るい部屋と同じ色（暖かい白）
    this.scene.background = new Color(LOOK.backdrop);
    this.scene.add(new HemisphereLight(0xfff4e0, 0x6a5a48, 1.5));
    // 奥の高い所から手前へ影が落ちるよう、光は左奥の上から当てる
    const sun = new DirectionalLight(0xfff0dc, 2.3);
    sun.position.set(-6, 10, -6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.left = -LOOK.lightReach;
    sun.shadow.camera.right = LOOK.lightReach;
    sun.shadow.camera.top = LOOK.lightReach;
    sun.shadow.camera.bottom = -LOOK.lightReach;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 50;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);
    // 手前の面が暗く沈まないよう、正面から弱い光を足す（影は落とさない）
    const fill = new DirectionalLight(0xffe0c0, 1.0);
    fill.position.set(1.5, 4, 9);
    this.scene.add(fill);

    // 盤のまわり: お片付け箱の壁と、放り込まれたおもちゃの山
    this.scene.add(
      buildToyBox({
        width: map.width,
        depth: map.depth,
        floorY: -LOOK.base,
        boardTop: LOOK.level,
      }),
    );

    this.cursor = new Mesh(
      new PlaneGeometry(LOOK.cursor, LOOK.cursor),
      new MeshBasicMaterial({ map: cursorFrame(), transparent: true, depthWrite: false }),
    );
    this.cursor.rotation.x = -Math.PI / 2;
    this.cursor.renderOrder = 3;
    this.cursor.visible = false;
    this.scene.add(this.cursor);

    for (let y = 0; y < map.depth; y++) {
      for (let x = 0; x < map.width; x++) {
        const def = map.cells[y * map.width + x];
        if (def) this.buildColumn({ x, y }, def.height, def.obstacle);
      }
    }
    this.dust = this.buildDust();

    const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, target);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.blurH = new ShaderPass(TiltShiftShader);
    this.blurV = new ShaderPass(TiltShiftShader);
    this.composer.addPass(this.blurH);
    this.composer.addPass(this.blurV);
    this.composer.addPass(new OutputPass());

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointermove", (e) => {
      const cell = this.pick(e);
      const key = cell ? `${cell.x},${cell.y}` : null;
      if (key === this.hovered) return;
      this.hovered = key;
      this.onCellHover?.(cell);
    });
    canvas.addEventListener("pointerleave", () => {
      this.hovered = null;
      this.onCellHover?.(null);
    });
    canvas.addEventListener("click", (e) => {
      const cell = this.pick(e);
      if (cell) this.onCellClick?.(cell);
    });
    canvas.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      this.onSecondary?.();
    });

    const loop = (now: number) => {
      this.frame = requestAnimationFrame(loop);
      this.animate(now);
      this.composer.render();
      this.onFrame?.();
    };
    this.frame = requestAnimationFrame(loop);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  setPieces(pieces: readonly Piece[]): void {
    pieces.forEach((piece, index) => {
      // ブロックの裏に隠れた駒は、点線の輪郭で見せる
      const view = createPieceView(piece, this.spriteStretch, index, { ghost: true });
      this.scene.add(view.group);
      this.pieces.set(piece.id, view);
    });
  }

  /** すぐにその位置へ置く */
  place(id: PlayerId, cell: Vec, visible: boolean): void {
    const piece = this.pieces.get(id);
    if (!piece) return;
    this.tweens = this.tweens.filter((t) => t.group !== piece.group);
    piece.group.position.copy(this.standPoint(cell));
    piece.group.visible = visible;
  }

  /** いまの位置から、指定のマスへ跳ねながら滑らせる */
  slide(id: PlayerId, cell: Vec, durationMs: number): void {
    const piece = this.pieces.get(id);
    if (!piece) return;
    const running = this.tweens.find((t) => t.group === piece.group);
    const from = running ? running.to.clone() : piece.group.position.clone();
    this.tweens = this.tweens.filter((t) => t.group !== piece.group);
    this.tweens.push({
      group: piece.group,
      from,
      to: this.standPoint(cell),
      startedAt: performance.now(),
      durationMs: Math.max(1, durationMs),
    });
  }

  /** 溜め状態を、台座のまわりの金の輪で見せる */
  setCharged(id: PlayerId, charged: boolean): void {
    const piece = this.pieces.get(id);
    if (piece) piece.ring.visible = charged;
  }

  hide(id: PlayerId): void {
    const piece = this.pieces.get(id);
    if (piece) piece.group.visible = false;
  }

  // ───────── 降ってくるブロックと、盤の上の物 ─────────

  /** 地形を、届いた状態にぴったり合わせる（変わったマスだけを作り直す。動きは付けない） */
  syncMap(map: CenterMapDef): void {
    for (let y = 0; y < map.depth; y++) {
      for (let x = 0; x < map.width; x++) {
        const def = map.cells[y * map.width + x];
        const column = this.columns.get(`${x},${y}`);
        if (!def || !column) continue;
        if (column.height === def.height && column.obstacle === def.obstacle) continue;
        this.buildColumn({ x, y }, def.height, def.obstacle);
      }
    }
    this.falls = this.falls.filter((fall) => fall.object.parent !== null);
  }

  /**
   * ブロックが1つ降ってきて、そのマスに積もる。height と obstacle は、積もった後の状態。
   * 新しく増えた部品だけを、上から落とす。fall.delayMs は、降り始めるまでの待ち（同時に降るブロックを少しずつずらす）
   */
  landBlock(cell: Vec, height: number, obstacle: boolean, fall: FallTiming): void {
    const before = new Set(this.columns.get(keyOf(cell))?.parts ?? []);
    const column = this.buildColumn(cell, height, obstacle, before);
    for (const part of column.parts) {
      if (before.has(part) || part === column.overlay) continue;
      this.fall(part, fall);
    }
    this.shadows.get(keyOf(cell))?.removeFromParent();
    this.shadows.delete(keyOf(cell));
    // そのマスにあった物・雑魚は、ブロックが積もった時に持ち上がる。乗れないマスになったら、消える
    const at = performance.now() + fall.delayMs + fall.durationMs;
    for (const thing of this.things.values()) {
      if (thing.vanishAt !== null || keyOf(thing.cell) !== keyOf(cell)) continue;
      if (this.falls.some((entry) => entry.object === thing.group)) continue;
      this.lifts.push({ thing, at, bury: obstacle });
    }
  }

  /** 次のサイクルの終わりにブロックが降ってくるマスに、影を出す */
  setShadows(cells: readonly Vec[]): void {
    const wanted = new Set(cells.map(keyOf));
    for (const [key, shadow] of this.shadows) {
      if (wanted.has(key)) continue;
      shadow.removeFromParent();
      this.shadows.delete(key);
    }
    for (const cell of cells) {
      if (this.shadows.has(keyOf(cell))) continue;
      const shadow = new Mesh(
        new PlaneGeometry(1, 1),
        new MeshBasicMaterial({ map: this.shadowMap, transparent: true, depthWrite: false }),
      );
      shadow.rotation.x = -Math.PI / 2;
      shadow.renderOrder = 2;
      shadow.userData.cell = cell;
      this.shadows.set(keyOf(cell), shadow);
      this.scene.add(shadow);
    }
  }

  /** 盤の上の物と雑魚を、届いた状態にぴったり合わせる */
  setThings(items: readonly CenterItem[], mobs: readonly CenterMob[]): void {
    const wanted = new Set([
      ...items.map((item) => `item:${keyOf(item.pos)}`),
      ...mobs.map((mob) => mob.id),
    ]);
    for (const [key, thing] of this.things) {
      if (wanted.has(key)) continue;
      thing.group.removeFromParent();
      this.things.delete(key);
    }
    for (const item of items) this.addItem(item, null);
    for (const mob of mobs) this.addMob(mob, null);
  }

  /** 物を置く。fall を渡すと、ブロックと一緒に上から降ってくる */
  addItem(item: CenterItem, fall: FallTiming | null): void {
    this.addThing(
      `item:${keyOf(item.pos)}`,
      item.pos,
      buildToy(item.kind, null, this.paint),
      fall,
      {
        scale: 1,
        tall: toyHeight(item.kind, null),
      },
    );
  }

  /** 雑魚を置く。fall を渡すと、ブロックと一緒に上から降ってくる */
  addMob(mob: CenterMob, fall: FallTiming | null): void {
    this.addThing(mob.id, mob.pos, buildToy("mob", mob.tier, this.paint), fall, {
      scale: LOOK.mobScale,
      tall: toyHeight("mob", mob.tier) * LOOK.mobScale,
    });
  }

  /** 物（拾われた）・雑魚（倒された）を、縮めて消す */
  removeThing(key: string): void {
    const thing = this.things.get(key);
    if (thing && thing.vanishAt === null) thing.vanishAt = performance.now();
  }

  /** 物の鍵（雑魚は id をそのまま使う） */
  itemKey(cell: Vec): string {
    return `item:${keyOf(cell)}`;
  }

  private addThing(
    key: string,
    cell: Vec,
    group: Group,
    fall: FallTiming | null,
    look: { scale: number; tall: number },
  ): void {
    const old = this.things.get(key);
    if (old) {
      // 同じ物が、もうある。位置だけ合わせる（地形が変わったときのため）
      if (old.vanishAt === null) {
        if (!this.falls.some((entry) => entry.object === old.group)) {
          old.group.position.copy(this.standPoint(cell));
        }
        return;
      }
      old.group.removeFromParent();
    }
    group.scale.setScalar(look.scale);
    group.position.copy(this.standPoint(cell));
    this.scene.add(group);
    this.things.set(key, { group, cell, tall: look.tall, scale: look.scale, vanishAt: null });
    if (fall) this.fall(group, fall);
  }

  private fall(object: Object3D, timing: FallTiming): void {
    const baseY = object.position.y;
    object.position.y = baseY + LOOK.dropFrom;
    // 降り始めるまでは見せない（空中で止まって見えないように）
    object.visible = timing.delayMs <= 0;
    this.falls.push({
      object,
      baseY,
      startAt: performance.now() + timing.delayMs,
      durationMs: Math.max(1, timing.durationMs),
    });
  }

  setHighlights(highlights: readonly Highlight[]): void {
    for (const overlay of this.overlays.values()) overlay.visible = false;
    for (const { kind, cells } of highlights) {
      for (const cell of cells) {
        const overlay = this.overlays.get(`${cell.x},${cell.y}`);
        if (!overlay) continue;
        overlay.material.color.setHex(LOOK.highlight[kind]);
        overlay.userData.kind = kind;
        overlay.visible = true;
      }
    }
  }

  /** カーソルを置く（null で消す）。ok = そこに決められるか（決められないマスの上では、薄くする） */
  setCursor(cell: Vec | null, ok: boolean): void {
    this.cursorCell = cell;
    this.cursor.visible = cell !== null;
    this.cursor.material.color.setHex(ok ? LOOK.cursorOk : LOOK.cursorNo);
    this.cursor.material.opacity = ok ? 1 : LOOK.cursorNoOpacity;
  }

  /** 盤の上の物の、頭上の画面座標。なければ null */
  thingPoint(key: string): { x: number; y: number } | null {
    const thing = this.things.get(key);
    if (!thing || thing.vanishAt !== null) return null;
    const point = thing.group.position.clone();
    point.y += thing.tall + 0.1;
    return this.project(point);
  }

  private project(point: Vector3): { x: number; y: number } {
    point.project(this.camera);
    return {
      x: ((point.x + 1) / 2) * this.container.clientWidth,
      y: ((1 - point.y) / 2) * this.container.clientHeight,
    };
  }

  /** キャラの頭上の画面座標（コンテナの左上が原点）。表示されていなければ null */
  screenPoint(id: PlayerId): { x: number; y: number } | null {
    const piece = this.pieces.get(id);
    if (!piece?.group.visible) return null;
    const point = piece.group.position.clone();
    point.y += PIECE.baseHeight + PIECE.size * this.spriteStretch + 0.12;
    return this.project(point);
  }

  // ───────── 地形 ─────────

  /** そのマスの、いちばん上の面の高さ */
  private topOf(cell: Vec): number {
    const column = this.columns.get(keyOf(cell));
    return ((column?.height ?? 0) + 1) * LOOK.level;
  }

  private worldX(x: number): number {
    return x - (this.width - 1) / 2;
  }

  private worldZ(y: number): number {
    return y - (this.depth - 1) / 2;
  }

  private standPoint(cell: Vec): Vector3 {
    // 駒は、ぽっちの上に乗る
    return new Vector3(this.worldX(cell.x), this.topOf(cell) + LOOK.stud, this.worldZ(cell.y));
  }

  private readonly paint = (color: string): MeshLambertMaterial => {
    let material = this.materials.get(color);
    if (!material) {
      material = new MeshLambertMaterial({ color });
      this.materials.set(color, material);
    }
    return material;
  };

  /**
   * 1マスぶんの地形を、おもちゃのブロックで組む。
   * 1マスが、ぽっち4つのブロック1個。高さのぶんだけ積み、段ごとに色を変える（色で高さが分かる）。
   * 乗れないマスは、高さの上限まで積もっていれば、ぽっちのない白いブロックでふたをする。
   * そうでなければ、ボウリングのピンのようなおもちゃを立てる。
   * 前の部品のうち、keep に入っている積んだブロックは、そのまま使い回す（降ってきたぶんだけを足すため）
   */
  private buildColumn(
    cell: Vec,
    height: number,
    obstacle: boolean,
    keep: ReadonlySet<Object3D> = new Set(),
  ): Column {
    const key = keyOf(cell);
    const old = this.columns.get(key);
    const reused: Object3D[] = [];
    for (const part of old?.parts ?? []) {
      const level = part.userData.level as number | undefined;
      if (keep.has(part) && level !== undefined && level <= height) reused.push(part);
      else part.removeFromParent();
    }
    const column: Column = { cell, height, obstacle, parts: reused, overlay: null };
    this.columns.set(key, column);
    const wx = this.worldX(cell.x);
    const wz = this.worldZ(cell.y);
    const top = (height + 1) * LOOK.level;
    const add = (mesh: Mesh, solid: boolean): void => {
      mesh.castShadow = solid;
      mesh.receiveShadow = true;
      mesh.userData.cell = cell;
      mesh.userData.solid = solid;
      column.parts.push(mesh);
      this.scene.add(mesh);
    };

    const have = new Set(reused.map((part) => part.userData.level as number));
    for (let level = 0; level <= height; level++) {
      if (have.has(level)) continue;
      const mesh = new Mesh(
        level === 0 ? this.shapes.plate : this.shapes.brick,
        this.paint(levelColor(level)),
      );
      const bottom = level === 0 ? -LOOK.base : level * LOOK.level;
      const tall = level === 0 ? LOOK.level + LOOK.base : LOOK.level;
      mesh.position.set(wx, bottom + tall / 2, wz);
      mesh.userData.level = level;
      add(mesh, true);
    }

    if (obstacle && height >= this.maxHeight) {
      // 積もりきったマス: ぽっちのない白いブロックでふたをする（もう乗れない）
      const cap = new Mesh(this.shapes.brick, this.paint(levelColor(height + 1)));
      cap.position.set(wx, top + LOOK.level / 2, wz);
      add(cap, true);
    } else if (obstacle) {
      // 乗れないもの: ボウリングのピンのようなおもちゃ
      const body = new Mesh(this.shapes.pinBody, this.paint(TERRAIN.obstacle));
      body.position.set(wx, top + LOOK.obstacleHeight / 2, wz);
      const band = new Mesh(this.shapes.pinBand, this.paint(TERRAIN.obstacleBand));
      band.position.set(wx, top + LOOK.obstacleHeight * 0.45, wz);
      const head = new Mesh(this.shapes.pinHead, this.paint(TERRAIN.obstacle));
      head.position.set(wx, top + LOOK.obstacleHeight + 0.14, wz);
      for (const mesh of [body, band, head]) add(mesh, true);
    } else {
      const knobs = new Mesh(this.shapes.studs, this.paint(levelColor(height)));
      knobs.position.set(wx, top, wz);
      add(knobs, false);

      const overlay = new Mesh(
        new PlaneGeometry(0.94, 0.94),
        new MeshBasicMaterial({ map: this.frameMap, transparent: true, depthWrite: false }),
      );
      overlay.rotation.x = -Math.PI / 2;
      // 色分けは、ぽっちの上に重ねる
      overlay.position.set(wx, top + LOOK.stud + 0.012, wz);
      overlay.visible = false;
      overlay.renderOrder = 1;
      // 作り直す前の色分けを引き継ぐ
      if (old?.overlay) {
        overlay.visible = old.overlay.visible;
        overlay.material.color.copy(old.overlay.material.color);
        overlay.userData.kind = old.overlay.userData.kind;
      }
      column.overlay = overlay;
      column.parts.push(overlay);
      this.scene.add(overlay);
    }

    if (column.overlay) this.overlays.set(key, column.overlay);
    else this.overlays.delete(key);
    this.pickable.length = 0;
    for (const entry of this.columns.values()) {
      for (const part of entry.parts) {
        if (part.userData.solid) this.pickable.push(part as Mesh);
      }
    }
    return column;
  }

  /** ゆっくり漂う光の粒 */
  private buildDust(): Points<BufferGeometry, PointsMaterial> {
    const positions = new Float32Array(LOOK.dust * 3);
    for (let i = 0; i < LOOK.dust; i++) {
      const n = hash(i, 77);
      positions[i * 3] = ((n % 1000) / 1000 - 0.5) * (this.width + 1);
      positions[i * 3 + 1] = (((n >> 10) % 1000) / 1000) * 3 + 1.2;
      positions[i * 3 + 2] = (((n >> 20) % 1000) / 1000 - 0.5) * (this.depth + 1);
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new BufferAttribute(positions, 3));
    const dust = new Points(
      geometry,
      new PointsMaterial({
        color: 0xfff2c8,
        size: 0.055,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      }),
    );
    this.scene.add(dust);
    return dust;
  }

  // ───────── 画面 ─────────

  private resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const aspect = width / height;
    // 上下の HUD と重ならないよう、盤面は「HUD のあいだの領域」の中央に収める
    const topPad = Math.min(LOOK.hudTop, height * 0.3);
    const bottomPad = Math.min(LOOK.hudBottom, height * 0.12);
    const usable = height - topPad - bottomPad;
    const shift = (topPad - bottomPad) / 2;
    const pitch = (LOOK.pitchDeg * Math.PI) / 180;
    const halfFov = (LOOK.fovDeg * Math.PI) / 360;

    // 盤面の全体が入る距離を、縦と横の両方から求めて遠いほうを使う（ブロックが積もりきった高さで見積もる）
    const tallest = this.maxHeight + 1;
    const needWidth = this.width + 1.6;
    const needHeight =
      this.depth * Math.sin(pitch) + (tallest * LOOK.level + 2.2) * Math.cos(pitch) + 0.8;
    // 左右の札と重ならないよう、いちばん手前の列（画面でいちばん幅が広い）が、札のあいだに収まる距離も求める
    const { share, min, max, margin } = LOOK.hudSide;
    const side = Math.min(max, Math.max(min, width * share)) + margin;
    const between = Math.max(1, width - side * 2);
    const distance = Math.max(
      needHeight / 2 / Math.tan(halfFov),
      needWidth / 2 / (Math.tan(halfFov) * (width / usable)),
      (this.width + 0.6) / 2 / (Math.tan(halfFov) * (between / usable)) +
        (this.depth / 2) * Math.cos(pitch),
    );
    const target = new Vector3(0, 0.9, 0.15);
    this.camera.position.set(
      target.x,
      target.y + Math.sin(pitch) * distance,
      target.z + Math.cos(pitch) * distance,
    );
    this.camera.lookAt(target);
    this.camera.aspect = aspect;
    this.camera.fov = (Math.atan((Math.tan(halfFov) * height) / usable) * 360) / Math.PI;
    this.camera.setViewOffset(width, height, 0, -shift, width, height);
    this.camera.updateProjectionMatrix();

    this.renderer.setSize(width, height);
    this.composer.setPixelRatio(this.renderer.getPixelRatio());
    this.composer.setSize(width, height);
    this.blurH.uniforms.direction?.value.set(LOOK.blurPixels / width, 0);
    this.blurV.uniforms.direction?.value.set(0, LOOK.blurPixels / height);
    for (const pass of [this.blurH, this.blurV]) {
      const { focus, band } = pass.uniforms;
      if (focus) focus.value = 0.5 - shift / height;
      if (band) band.value = (LOOK.focusBand * usable) / height;
    }
  }

  private pick(event: PointerEvent | MouseEvent): Vec | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const point = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(point, this.camera);
    const hit = this.raycaster.intersectObjects(this.pickable, false)[0];
    return (hit?.object.userData.cell as Vec | undefined) ?? null;
  }

  private animate(now: number): void {
    // 移動: まっすぐ進みながら、小さく跳ねる
    for (const tween of this.tweens) {
      const t = Math.min(1, (now - tween.startedAt) / tween.durationMs);
      const eased = t * t * (3 - 2 * t);
      tween.group.position.lerpVectors(tween.from, tween.to, eased);
      tween.group.position.y += Math.sin(Math.PI * t) * 0.22;
    }
    this.tweens = this.tweens.filter((t) => now - t.startedAt < t.durationMs);

    // 降ってくるブロックと物: 加速しながら落ちて、積もる
    for (const fall of this.falls) {
      const t = Math.min(1, Math.max(0, (now - fall.startAt) / fall.durationMs));
      fall.object.visible = now >= fall.startAt;
      fall.object.position.y = fall.baseY + (1 - t * t) * LOOK.dropFrom;
    }
    this.falls = this.falls.filter(
      (fall) => now < fall.startAt + fall.durationMs && fall.object.parent !== null,
    );

    // 下にブロックが積もった物・雑魚: 積もった時に持ち上がる。乗れないマスになったら、消える
    for (const lift of this.lifts) {
      if (now < lift.at || lift.thing.vanishAt !== null) continue;
      if (lift.bury) lift.thing.vanishAt = now;
      else lift.thing.group.position.copy(this.standPoint(lift.thing.cell));
    }
    this.lifts = this.lifts.filter((lift) => now < lift.at);

    // 拾われた物・倒された雑魚: 縮んで消える
    for (const [key, thing] of this.things) {
      if (thing.vanishAt === null) continue;
      const t = (now - thing.vanishAt) / LOOK.vanishMs;
      if (t >= 1) {
        thing.group.removeFromParent();
        this.things.delete(key);
      } else {
        thing.group.scale.setScalar(thing.scale * Math.max(0.001, 1 - t));
      }
    }

    const seconds = now / 1000;

    // 降ってくるマスの影: 地形の上に置き、ゆっくり大きくなったり小さくなったりさせる
    const spread =
      LOOK.shadowMin + (LOOK.shadowMax - LOOK.shadowMin) * (0.5 + Math.sin(seconds * 5) * 0.5);
    for (const shadow of this.shadows.values()) {
      const cell = shadow.userData.cell as Vec;
      shadow.position.set(
        this.worldX(cell.x),
        this.topOf(cell) + LOOK.stud + 0.02,
        this.worldZ(cell.y),
      );
      shadow.scale.setScalar(spread);
    }

    // カーソル: マスのいちばん上（ふたの付いたマスなら、ふたの上）に置き、小さく伸び縮みさせる
    const at = this.cursorCell;
    if (at) {
      const column = this.columns.get(keyOf(at));
      const capped = column?.obstacle === true && column.height >= this.maxHeight;
      this.cursor.position.set(
        this.worldX(at.x),
        this.topOf(at) + (capped ? LOOK.level : 0) + LOOK.stud + 0.03,
        this.worldZ(at.y),
      );
      this.cursor.scale.setScalar(1 + Math.sin(seconds * 7) * 0.05);
    }

    for (const piece of this.pieces.values()) {
      updatePieceView(piece, this.camera, this.scratch, seconds, LOOK.pitchDeg, this.spriteStretch);
    }

    // 色分けのマスは、ゆっくり明滅させる
    const pulse = 0.82 + Math.sin(seconds * 4.2) * 0.18;
    for (const overlay of this.overlays.values()) {
      if (!overlay.visible) continue;
      const kind = overlay.userData.kind;
      overlay.material.opacity = kind === "move" ? pulse : kind === "trace" ? LOOK.traceOpacity : 1;
    }

    // 光の粒は、ゆっくり上へ漂う
    const position = this.dust.geometry.getAttribute("position");
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i) + 0.0025 + (i % 5) * 0.0004;
      position.setY(i, y > 4.4 ? 1.2 : y);
    }
    position.needsUpdate = true;
  }
}
