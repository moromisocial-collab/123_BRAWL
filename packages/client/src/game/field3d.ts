import type { BoxRect, FloorKind, FloorRef, MobTier, PlayerId } from "@brawl/core";
import {
  BoxGeometry,
  type BufferGeometry,
  CanvasTexture,
  Color,
  CylinderGeometry,
  DirectionalLight,
  Group,
  HemisphereLight,
  Mesh,
  MeshBasicMaterial,
  MeshLambertMaterial,
  type Object3D,
  PCFSoftShadowMap,
  PerspectiveCamera,
  PlaneGeometry,
  PointLight,
  Raycaster,
  RepeatWrapping,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { tileFrame } from "../art/textures.ts";
import {
  createPieceView,
  type Piece,
  type PieceView,
  spriteStretchFor,
  updatePieceView,
} from "./pieces3d.ts";
import { buildToy } from "./toys3d.ts";

/**
 * 外周（散らかったおもちゃの場）の、立体の表示。
 * 場所は、散らかった子供部屋の床。床のブロックは、ぽっち付きのおもちゃのブロックで、上に物が乗っている。
 * 真ん中に、ふたの開いた「お片付け箱」がある。片付けられる床は、ブロックごと持ち上がって、箱の中へ放り込まれる。
 * ラウンドの最初は部屋が暗く、ブロックの並びだけが見える。電気がつくと、乗っている物が見える。
 * ルールは一切知らない。渡された床と印を描き、クリックされた床を知らせるだけ。
 */

/** 床1枚ぶんの見せ方 */
export interface FieldFloor {
  x: number;
  y: number;
  kind: FloorKind;
  tier: MobTier | null;
  /** 乗っていた物が、もう取られたか */
  taken: boolean;
  /** お片付けを予告されているか */
  warned: boolean;
}

/** 選べる動きなどの印 */
export interface FieldMarks {
  /** 入れる床（光らせる） */
  open: ReadonlySet<string>;
  /** 入ると、このサイクルの終わりに放り込まれる床 */
  risky: ReadonlySet<string>;
  /** 選んだ床 */
  selected: string | null;
  /** 最初の1手か（どの床も選べるので、光らせずに、指を乗せた床だけ持ち上げる） */
  quiet: boolean;
  /** 箱へ飛び込めるか、飛び込むことを選んだか */
  boxOpen: boolean;
  boxSelected: boolean;
}

/**
 * ブロックの色。**色が、床の種類。** 赤は目への刺激が強いので、豪華な箱だけに使う。
 * 青 = モンスター / 黄 = 箱 / 緑 = 回復 / 赤 = 豪華な箱。物が取られた後は、色を抜いた無地のブロック
 */
export const FLOOR_COLORS: Readonly<Record<FloorKind, string>> = {
  mob: "#2f6fd0",
  box: "#ffd23f",
  heal: "#3aa35a",
  jackpot: "#e8483f",
  empty: "#d8d2e6",
};

/** 見た目の寸法と色。ルールの数値ではない */
const LOOK = {
  /** カメラの見下ろし角（中央の盤より深くして、手前のブロックが奥を隠しにくくする）と画角 */
  pitchDeg: 54,
  fovDeg: 30,
  /** ブロックの幅（1マスに対する割合）と高さ、ぽっちの高さ・半径 */
  brick: 0.9,
  block: 0.4,
  stud: 0.06,
  studRadius: 0.14,
  /** 子供部屋の床（木目）と、予告された床に混ぜる白の量 */
  wood: "#c89a5e",
  woodLine: "#b08046",
  warnedFade: 0.42,
  /**
   * 暗い部屋: 常夜灯だけがついている明るさ。
   * ブロックの色、背景の色、部屋の明かりの残り（明るいときを1とする）、常夜灯の色と強さ・高さ
   */
  darkBlock: "#8a84b8",
  night: "#060409",
  room: "#b98b52",
  darkLight: 0.012,
  nightLight: 0xffa24a,
  nightGlow: 0.13,
  nightLamp: 24,
  nightLampHeight: 6.5,
  /** 暗い部屋での、フローリングとお片付け箱の色の濃さ（明るいときを1とする）。ブロックより沈ませて、並びを目立たせる */
  sceneryDark: 0.34,
  /** 電気がつくまでの時間（ちかちかしてから、明るくなる） */
  lightsMs: 520,
  /** お片付け箱: 壁の高さと厚み、外と内の色 */
  wallHeight: 1.25,
  wallThick: 0.14,
  boxOut: "#c98a4b",
  boxIn: "#7a4a2a",
  /** 印の色: 入れる床、選んだ床、放り込まれる床 */
  open: 0xffffff,
  selected: 0xffc247,
  risky: 0xff9aa8,
  /** 片付けられる床が、箱へ放り込まれるまでの時間・跳ね上がる高さ・床ごとの時間差 */
  tidyMs: 760,
  tidyLift: 3.2,
  tidyStaggerMs: 70,
  /** 予告された床の揺れ（傾きと、浮き沈み） */
  wobble: 0.09,
  bob: 0.05,
  /** 指を乗せた床を持ち上げる高さ */
  hoverLift: 0.14,
} as const;

interface Block {
  ref: FloorRef;
  group: Group;
  /** 上に重ねる印（選べる床の縁取り） */
  frame: Mesh<PlaneGeometry, MeshBasicMaterial>;
  /** 作ったときの見せ方（変わったら作り直す） */
  look: string;
  top: number;
  warned: boolean;
  phase: number;
}

interface Tween {
  group: Group;
  from: Vector3;
  to: Vector3;
  startedAt: number;
  durationMs: number;
  /** 終わったら隠すか（箱へ飛び込んだ駒） */
  hideAfter: boolean;
}

interface Flight {
  block: Block;
  from: Vector3;
  startAt: number;
}

const keyOf = (ref: FloorRef): string => `${ref.x},${ref.y}`;

/** 子供部屋の床の、木目の模様 */
function woodTexture(): CanvasTexture {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = LOOK.wood;
    ctx.fillRect(0, 0, size, size);
    ctx.fillStyle = LOOK.woodLine;
    // 板の境目（横）と、ずらした継ぎ目（縦）
    for (let row = 0; row < 4; row++) {
      ctx.fillRect(0, row * 32, size, 2);
      ctx.fillRect(((row * 53) % 96) + 16, row * 32, 2, 32);
    }
  }
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export class Field3D {
  onFloorClick: ((ref: FloorRef) => void) | null = null;
  onBoxClick: (() => void) | null = null;
  /** 毎フレーム呼ばれる（DOM の印を動かすため） */
  onFrame: (() => void) | null = null;

  private readonly container: HTMLElement;
  private readonly width: number;
  private readonly depth: number;
  private readonly box: BoxRect;
  private readonly renderer: WebGLRenderer;
  private readonly scene = new Scene();
  private readonly camera = new PerspectiveCamera(LOOK.fovDeg, 1, 0.1, 200);
  private readonly raycaster = new Raycaster();
  private readonly resizeObserver: ResizeObserver;
  private readonly spriteStretch = spriteStretchFor(LOOK.pitchDeg);
  private readonly scratch = new Vector3();
  private readonly blocks = new Map<string, Block>();
  private readonly pieces = new Map<PlayerId, PieceView>();
  private readonly materials = new Map<string, MeshLambertMaterial>();
  private readonly boxWalls: Mesh[] = [];
  private readonly boxFrame: Mesh<PlaneGeometry, MeshBasicMaterial>;
  private readonly frameMap = tileFrame();
  private readonly brick: BufferGeometry;
  private readonly lights: { light: HemisphereLight | DirectionalLight; full: number }[] = [];
  /** 常夜灯（暗い間だけつく。橙色の、弱い明かり） */
  private readonly nightLights: { light: HemisphereLight | PointLight; full: number }[] = [];
  private readonly background = new Color(LOOK.room);
  /** フローリングとお片付け箱の材質（暗い部屋では、色を沈ませる） */
  private readonly scenery: { material: MeshLambertMaterial; base: Color }[] = [];
  private tweens: Tween[] = [];
  private flights: Flight[] = [];
  private marks: FieldMarks = {
    open: new Set(),
    risky: new Set(),
    selected: null,
    quiet: false,
    boxOpen: false,
    boxSelected: false,
  };
  private hovered: string | null = null;
  private frame = 0;
  /** 部屋が暗いか。暗い間は、ブロックの並びだけを見せる */
  private dark = false;
  /** 電気がつき始めた時刻（ついていく途中だけ） */
  private litAt: number | null = null;

  constructor(container: HTMLElement, shape: { width: number; depth: number; box: BoxRect }) {
    this.container = container;
    this.width = shape.width;
    this.depth = shape.depth;
    this.box = shape.box;

    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFSoftShadowMap;
    container.append(this.renderer.domElement);

    this.scene.background = this.background;
    const sky = new HemisphereLight(0xfff4e0, 0x6a5a48, 1.5);
    // 部屋の明かりは、左奥の上から当てる（中央の盤と同じ向き）
    const sun = new DirectionalLight(0xfff0dc, 2.3);
    sun.position.set(-6, 10, -6);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const reach = Math.max(this.width, this.depth) / 2 + 3;
    sun.shadow.camera.left = -reach;
    sun.shadow.camera.right = reach;
    sun.shadow.camera.top = reach;
    sun.shadow.camera.bottom = -reach;
    sun.shadow.camera.near = 1;
    sun.shadow.camera.far = 50;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    const fill = new DirectionalLight(0xffe0c0, 1.0);
    fill.position.set(1.5, 4, 9);
    this.scene.add(sky, sun, sun.target, fill);
    this.lights.push(
      { light: sky, full: sky.intensity },
      { light: sun, full: sun.intensity },
      { light: fill, full: fill.intensity },
    );
    // 常夜灯: 天井の真ん中に、橙色の小さな明かり。真ん中が少し明るく、端へ行くほど暗い
    const glow = new HemisphereLight(LOOK.nightLight, 0x000000, 0);
    const lamp = new PointLight(LOOK.nightLight, 0, 0, 2);
    lamp.position.set(0, LOOK.nightLampHeight, 0);
    this.scene.add(glow, lamp);
    this.nightLights.push(
      { light: glow, full: LOOK.nightGlow },
      { light: lamp, full: LOOK.nightLamp },
    );

    // 子供部屋の床（木目）。ブロックが片付けられた所は、この床が見える
    const wood = woodTexture();
    wood.repeat.set(14, 14);
    const planks = new MeshLambertMaterial({ map: wood });
    this.scenery.push({ material: planks, base: planks.color.clone() });
    const ground = new Mesh(new PlaneGeometry(70, 70), planks);
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    this.scene.add(ground);

    // ぽっち4つ付きのブロック（どの床も、同じ形）
    const body = new BoxGeometry(LOOK.brick, LOOK.block, LOOK.brick).translate(
      0,
      LOOK.block / 2,
      0,
    );
    const stud = new CylinderGeometry(LOOK.studRadius, LOOK.studRadius, LOOK.stud, 14);
    const studs = [-0.22, 0.22].flatMap((dx) =>
      [-0.22, 0.22].map((dz) => stud.clone().translate(dx, LOOK.block + LOOK.stud / 2, dz)),
    );
    this.brick = mergeGeometries([body.toNonIndexed(), ...studs.map((s) => s.toNonIndexed())]);

    this.boxFrame = this.buildBox();

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();

    const canvas = this.renderer.domElement;
    canvas.addEventListener("pointermove", (e) => {
      const hit = this.pick(e);
      const key = hit === "box" ? "box" : hit ? keyOf(hit) : null;
      this.hovered = key;
      const clickable =
        key === "box" ? this.marks.boxOpen : key !== null && this.marks.open.has(key);
      canvas.style.cursor = clickable ? "pointer" : "default";
    });
    canvas.addEventListener("pointerleave", () => {
      this.hovered = null;
    });
    canvas.addEventListener("click", (e) => {
      const hit = this.pick(e);
      if (hit === "box") this.onBoxClick?.();
      else if (hit) this.onFloorClick?.(hit);
    });

    const loop = (now: number) => {
      this.frame = requestAnimationFrame(loop);
      // 箱の中にいる間など、外周の画面を隠しているときは描かない
      if (this.container.offsetParent === null) return;
      this.animate(now);
      this.renderer.render(this.scene, this.camera);
      this.onFrame?.();
    };
    this.frame = requestAnimationFrame(loop);
  }

  dispose(): void {
    cancelAnimationFrame(this.frame);
    this.resizeObserver.disconnect();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ───────── 明かり ─────────

  /** 部屋を暗くする・明るくする（すぐに切り替える） */
  setDark(dark: boolean): void {
    if (this.dark === dark && this.litAt === null) return;
    this.dark = dark;
    this.litAt = null;
    this.applyLight(dark ? 0 : 1);
  }

  /** 電気をつける: ちかちかしてから、明るくなる。このあと setFloors で、乗っている物を渡す */
  lightsOn(): void {
    if (!this.dark) return;
    this.dark = false;
    this.litAt = performance.now();
  }

  /** 明るさを決める。0 = 暗い部屋、1 = 電気がついた部屋 */
  private applyLight(level: number): void {
    const share = LOOK.darkLight + (1 - LOOK.darkLight) * level;
    for (const { light, full } of this.lights) light.intensity = full * share;
    for (const { light, full } of this.nightLights) light.intensity = full * (1 - level);
    const shade = LOOK.sceneryDark + (1 - LOOK.sceneryDark) * level;
    for (const { material, base } of this.scenery) material.color.copy(base).multiplyScalar(shade);
    this.background.set(LOOK.night).lerp(new Color(LOOK.room), level);
  }

  // ───────── 床 ─────────

  /** 残っている床を渡す。なくなった床は、すぐに消す（放り込まれている最中のものは、そのまま飛ばす） */
  setFloors(floors: readonly FieldFloor[]): void {
    const seen = new Set<string>();
    for (const floor of floors) {
      const key = keyOf(floor);
      seen.add(key);
      const kind = floor.taken ? "empty" : floor.kind;
      const look = this.dark
        ? `dark:${floor.warned}`
        : `${kind}:${floor.taken ? "" : (floor.tier ?? "")}:${floor.warned}`;
      const existing = this.blocks.get(key);
      if (existing?.look === look) continue;
      if (existing) this.scene.remove(existing.group);
      this.blocks.set(key, this.buildBlock(floor, look));
    }
    for (const [key, block] of this.blocks) {
      if (seen.has(key) || this.flights.some((flight) => flight.block === block)) continue;
      this.scene.remove(block.group);
      this.blocks.delete(key);
    }
    this.applyMarks();
  }

  setMarks(marks: FieldMarks): void {
    this.marks = marks;
    this.applyMarks();
  }

  /** 予告された床を、揺らし始める */
  warn(refs: readonly FloorRef[]): void {
    for (const ref of refs) {
      const block = this.blocks.get(keyOf(ref));
      if (block) block.warned = true;
    }
  }

  /** 床を片付ける: ブロックが持ち上がって、弧を描いて、お片付け箱の中へ放り込まれる */
  tidy(refs: readonly FloorRef[]): void {
    const now = performance.now();
    refs.forEach((ref, index) => {
      const block = this.blocks.get(keyOf(ref));
      if (!block || this.flights.some((flight) => flight.block === block)) return;
      block.frame.visible = false;
      this.flights.push({
        block,
        from: block.group.position.clone(),
        startAt: now + index * LOOK.tidyStaggerMs,
      });
    });
  }

  // ───────── 駒 ─────────

  setPieces(pieces: readonly Piece[]): void {
    pieces.forEach((piece, index) => {
      const view = createPieceView(piece, this.spriteStretch, index);
      view.group.visible = false;
      this.scene.add(view.group);
      this.pieces.set(piece.id, view);
    });
  }

  /** すぐにその床へ置く。ref が null なら隠す */
  place(id: PlayerId, ref: FloorRef | null): void {
    const piece = this.pieces.get(id);
    if (!piece) return;
    this.tweens = this.tweens.filter((t) => t.group !== piece.group);
    piece.group.visible = ref !== null;
    if (ref) piece.group.position.copy(this.standPoint(ref));
  }

  /** いまの位置から、指定の床へ跳ねながら進ませる（隠れていたら、その床に現れる） */
  moveTo(id: PlayerId, ref: FloorRef, durationMs: number): void {
    const piece = this.pieces.get(id);
    if (!piece) return;
    if (!piece.group.visible) {
      this.place(id, ref);
      return;
    }
    this.startTween(piece.group, this.standPoint(ref), durationMs, false);
  }

  /** お片付け箱へ飛び込ませる（跳んで、箱の中へ消える） */
  intoBox(id: PlayerId, durationMs: number): void {
    const piece = this.pieces.get(id);
    if (!piece?.group.visible) return;
    this.startTween(piece.group, this.boxCenter(0.2), durationMs, true);
  }

  private startTween(group: Group, to: Vector3, durationMs: number, hideAfter: boolean): void {
    const running = this.tweens.find((t) => t.group === group);
    const from = running ? running.to.clone() : group.position.clone();
    this.tweens = this.tweens.filter((t) => t.group !== group);
    this.tweens.push({
      group,
      from,
      to,
      startedAt: performance.now(),
      durationMs: Math.max(1, durationMs),
      hideAfter,
    });
  }

  // ───────── 画面の上の位置 ─────────

  /** 床の上の画面座標（コンテナの左上が原点）。床がなければ null */
  floorPoint(ref: FloorRef): { x: number; y: number } | null {
    const block = this.blocks.get(keyOf(ref));
    if (!block) return null;
    return this.project(this.scratch.set(this.worldX(ref.x), block.top + 0.5, this.worldZ(ref.y)));
  }

  /** お片付け箱の上の画面座標 */
  boxPoint(): { x: number; y: number } {
    return this.project(this.boxCenter(LOOK.wallHeight + 0.5));
  }

  private project(point: Vector3): { x: number; y: number } {
    const p = point.clone().project(this.camera);
    return {
      x: ((p.x + 1) / 2) * this.container.clientWidth,
      y: ((1 - p.y) / 2) * this.container.clientHeight,
    };
  }

  // ───────── 組み立て ─────────

  private worldX(x: number): number {
    return x - (this.width - 1) / 2;
  }

  private worldZ(y: number): number {
    return y - (this.depth - 1) / 2;
  }

  private boxCenter(height: number): Vector3 {
    return new Vector3(
      this.worldX(this.box.x + (this.box.width - 1) / 2),
      height,
      this.worldZ(this.box.y + (this.box.depth - 1) / 2),
    );
  }

  private standPoint(ref: FloorRef): Vector3 {
    // 駒は、ぽっちの上に乗る
    return new Vector3(this.worldX(ref.x), LOOK.block + LOOK.stud, this.worldZ(ref.y));
  }

  private paint(color: string): MeshLambertMaterial {
    let material = this.materials.get(color);
    if (!material) {
      material = new MeshLambertMaterial({ color });
      this.materials.set(color, material);
    }
    return material;
  }

  private buildBlock(floor: FieldFloor, look: string): Block {
    const group = new Group();
    const kind: FloorKind = floor.taken ? "empty" : floor.kind;
    // 予告された床は、色を白っぽくする（もうすぐ片付けられる）
    const tint = (hex: string): string =>
      floor.warned
        ? `#${new Color(hex).lerp(new Color("#ffffff"), LOOK.warnedFade).getHexString()}`
        : hex;
    const add = (mesh: Mesh, y: number, x = 0, z = 0): Mesh => {
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      group.add(mesh);
      return mesh;
    };
    const part = (geometry: BufferGeometry, color: string): Mesh =>
      new Mesh(geometry, this.paint(tint(color)));

    // 暗い部屋では、どのブロックも同じ色で、上の物は見えない
    const body = part(this.brick, this.dark ? LOOK.darkBlock : FLOOR_COLORS[kind]);
    body.userData.ref = { x: floor.x, y: floor.y };
    add(body, 0);
    const top = LOOK.block + LOOK.stud;

    // 暗い部屋では、何も乗せない。物のなくなった床にも、何も乗せない
    if (!this.dark && kind !== "empty") {
      const toy = buildToy(kind, floor.tier, (color) => this.paint(tint(color)));
      toy.position.y = top;
      group.add(toy);
    }

    const frame = new Mesh(
      new PlaneGeometry(0.98, 0.98),
      new MeshBasicMaterial({ map: this.frameMap, transparent: true, depthWrite: false }),
    );
    frame.rotation.x = -Math.PI / 2;
    frame.position.y = top + 0.015;
    frame.renderOrder = 1;
    frame.visible = false;
    group.add(frame);

    group.position.set(this.worldX(floor.x), 0, this.worldZ(floor.y));
    this.scene.add(group);
    return {
      ref: { x: floor.x, y: floor.y },
      group,
      frame,
      look,
      top,
      warned: floor.warned,
      phase: (floor.x * 7 + floor.y * 13) % 10,
    };
  }

  /** お片付け箱: ふたの開いた箱。4枚の壁と、暗い底。戻り値は、飛び込めるときに光らせる縁 */
  private buildBox(): Mesh<PlaneGeometry, MeshBasicMaterial> {
    const w = this.box.width;
    const d = this.box.depth;
    const center = this.boxCenter(0);
    // 箱の材質は、ほかと使い回さない（暗い部屋で、箱だけ色を沈ませるため）
    const out = new MeshLambertMaterial({ color: LOOK.boxOut });
    const inside = new MeshLambertMaterial({ color: LOOK.boxIn });
    for (const material of [out, inside]) {
      this.scenery.push({ material, base: material.color.clone() });
    }
    const t = LOOK.wallThick;
    const h = LOOK.wallHeight;
    const walls: [number, number, number, number][] = [
      // 幅、奥行き、x のずれ、z のずれ
      [w, t, 0, -(d - t) / 2],
      [w, t, 0, (d - t) / 2],
      [t, d, -(w - t) / 2, 0],
      [t, d, (w - t) / 2, 0],
    ];
    for (const [ww, dd, dx, dz] of walls) {
      const mesh = new Mesh(new BoxGeometry(ww, h, dd), out);
      mesh.position.set(center.x + dx, h / 2, center.z + dz);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.userData.box = true;
      this.boxWalls.push(mesh);
      this.scene.add(mesh);
    }
    const floor = new Mesh(new PlaneGeometry(w - t * 2, d - t * 2), inside);
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(center.x, 0.03, center.z);
    floor.receiveShadow = true;
    floor.userData.box = true;
    this.boxWalls.push(floor);
    this.scene.add(floor);

    const frame = new Mesh(
      new PlaneGeometry(w + 0.2, d + 0.2),
      new MeshBasicMaterial({ map: this.frameMap, transparent: true, depthWrite: false }),
    );
    frame.rotation.x = -Math.PI / 2;
    frame.position.set(center.x, h + 0.02, center.z);
    frame.renderOrder = 1;
    frame.visible = false;
    this.scene.add(frame);
    return frame;
  }

  private applyMarks(): void {
    const { open, risky, selected, quiet, boxOpen, boxSelected } = this.marks;
    for (const [key, block] of this.blocks) {
      const chosen = key === selected;
      const show = chosen || (open.has(key) && !quiet);
      block.frame.visible = show && !this.flights.some((flight) => flight.block === block);
      block.frame.material.color.setHex(
        chosen ? LOOK.selected : risky.has(key) ? LOOK.risky : LOOK.open,
      );
      block.frame.userData.pulse = !chosen;
    }
    this.boxFrame.visible = boxOpen || boxSelected;
    this.boxFrame.material.color.setHex(boxSelected ? LOOK.selected : LOOK.open);
    this.boxFrame.userData.pulse = !boxSelected;
  }

  // ───────── 画面 ─────────

  private resize(): void {
    const width = Math.max(1, this.container.clientWidth);
    const height = Math.max(1, this.container.clientHeight);
    const pitch = (LOOK.pitchDeg * Math.PI) / 180;
    const halfFov = (LOOK.fovDeg * Math.PI) / 360;
    // 場の全体が入る距離を、縦と横の両方から求めて遠いほうを使う
    const needWidth = this.width + 1.2;
    const needHeight = this.depth * Math.sin(pitch) + 2.4 * Math.cos(pitch) + 0.6;
    const distance = Math.max(
      needHeight / 2 / Math.tan(halfFov),
      needWidth / 2 / (Math.tan(halfFov) * (width / height)),
    );
    const target = new Vector3(0, 0.5, 0.1);
    this.camera.position.set(
      target.x,
      target.y + Math.sin(pitch) * distance,
      target.z + Math.cos(pitch) * distance,
    );
    this.camera.lookAt(target);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  }

  private pick(event: PointerEvent | MouseEvent): FloorRef | "box" | null {
    const rect = this.renderer.domElement.getBoundingClientRect();
    const point = new Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    this.raycaster.setFromCamera(point, this.camera);
    const targets: Object3D[] = [...this.boxWalls];
    for (const block of this.blocks.values()) {
      if (this.flights.some((flight) => flight.block === block)) continue;
      const body = block.group.children[0];
      if (body) targets.push(body);
    }
    const hit = this.raycaster.intersectObjects(targets, false)[0];
    if (!hit) return null;
    if (hit.object.userData.box) return "box";
    return (hit.object.userData.ref as FloorRef | undefined) ?? null;
  }

  private animate(now: number): void {
    const seconds = now / 1000;

    // 電気がつく: 2回ちかちかしてから、明るくなる
    if (this.litAt !== null) {
      const t = (now - this.litAt) / LOOK.lightsMs;
      if (t >= 1) {
        this.litAt = null;
        this.applyLight(1);
      } else {
        this.applyLight(t < 0.2 ? 0.7 : t < 0.35 ? 0.05 : t < 0.5 ? 0.85 : t < 0.6 ? 0.2 : 1);
      }
    }

    // 駒の移動: まっすぐ進みながら、跳ねる
    for (const tween of this.tweens) {
      const t = Math.min(1, (now - tween.startedAt) / tween.durationMs);
      const eased = t * t * (3 - 2 * t);
      tween.group.position.lerpVectors(tween.from, tween.to, eased);
      tween.group.position.y += Math.sin(Math.PI * t) * (tween.hideAfter ? 1.4 : 0.3);
      if (t >= 1 && tween.hideAfter) tween.group.visible = false;
    }
    this.tweens = this.tweens.filter((t) => now - t.startedAt < t.durationMs);

    // お片付け: ブロックが持ち上がり、弧を描いて、箱の中へ落ちる
    const into = this.boxCenter(0.3);
    for (const flight of this.flights) {
      const t = (now - flight.startAt) / LOOK.tidyMs;
      if (t <= 0) continue;
      const clamped = Math.min(1, t);
      const eased = clamped * clamped * (3 - 2 * clamped);
      const group = flight.block.group;
      group.position.lerpVectors(flight.from, into, eased);
      group.position.y += Math.sin(Math.PI * clamped) * LOOK.tidyLift;
      group.rotation.z = clamped * 2.6;
      group.rotation.x = clamped * 1.4;
      group.scale.setScalar(1 - clamped * 0.45);
      if (t >= 1) {
        this.scene.remove(group);
        this.blocks.delete(keyOf(flight.block.ref));
      }
    }
    this.flights = this.flights.filter((flight) => (now - flight.startAt) / LOOK.tidyMs < 1);

    // 予告された床は、かたかた揺れる。指を乗せた床（入れる床）は、少し持ち上がる
    for (const [key, block] of this.blocks) {
      if (this.flights.some((flight) => flight.block === block)) continue;
      const lift = key === this.hovered && this.marks.open.has(key) ? LOOK.hoverLift : 0;
      if (block.warned) {
        block.group.rotation.z = Math.sin(seconds * 15 + block.phase) * LOOK.wobble;
        block.group.position.y = lift + Math.abs(Math.sin(seconds * 9 + block.phase)) * LOOK.bob;
      } else {
        block.group.rotation.z = 0;
        block.group.position.y = lift;
      }
      if (block.frame.visible) {
        block.frame.material.opacity = block.frame.userData.pulse
          ? 0.72 + Math.sin(seconds * 4.2) * 0.28
          : 1;
      }
    }
    if (this.boxFrame.visible) {
      this.boxFrame.material.opacity = this.boxFrame.userData.pulse
        ? 0.72 + Math.sin(seconds * 4.2) * 0.28
        : 1;
    }

    for (const piece of this.pieces.values()) {
      if (!piece.group.visible) continue;
      updatePieceView(piece, this.camera, this.scratch, seconds, LOOK.pitchDeg, this.spriteStretch);
    }
  }
}
