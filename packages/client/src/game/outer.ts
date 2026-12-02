import { skillJa } from "@brawl/content";
import type {
  FloorRef,
  FloorState,
  GameEvent,
  MatchConfig,
  OuterChoice,
  PlayerId,
  PlayerView,
  RewardDef,
} from "@brawl/core";
import type { SeatInfo } from "@brawl/room";
import { chip, pieceEl, rewardSprite } from "../art/piece.ts";
import { spriteImage, weaponSprite } from "../art/sprites.ts";
import { ja } from "../i18n/ja.ts";
import { el } from "../screens/dom.ts";
import { Field3D } from "./field3d.ts";

/** 見た目の時間配分。ルールの数値ではない */
const LOOK = {
  /** 自分の駒が動く時間（1拍の長さに対する割合） */
  moveShare: 0.7,
  /** 進む拍のどこで、床の場面に切り替えるか（1拍の長さに対する割合） */
  sceneOpenAt: 0.72,
  /** 浮かぶ印が消えるまで（ミリ秒） */
  popMs: 1100,
};

interface Stats {
  hp: number;
  maxHp: number;
  level: number;
  xp: number;
}

type PopSide = "me" | "mid" | "them";

function sameChoice(a: OuterChoice | null, b: OuterChoice | null): boolean {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === "go" && b.kind === "go") return a.x === b.x && a.y === b.y;
  if (a.kind === "pick" && b.kind === "pick") return a.index === b.index;
  return true;
}

function sameReward(a: RewardDef, b: RewardDef): boolean {
  return a.kind === b.kind && a.amount === b.amount;
}

const keyOf = (ref: FloorRef): string => `${ref.x},${ref.y}`;

/** 床の場面に出すドット絵の名前。何もない床は null */
function floorSprite(floor: FloorState): string | null {
  if (floor.taken || floor.kind === "empty") return null;
  if (floor.kind === "mob") return `mob.${floor.tier ?? "weak"}`;
  // 豪華な箱の絵は、まだない。レアドロップ用だった絵で代用する
  if (floor.kind === "jackpot") return "floor.rare";
  return `floor.${floor.kind}`;
}

/**
 * 外周の画面。散らかったおもちゃの場（床のブロックが並び、真ん中にお片付け箱がある）を、立体で見せる。
 * - 選ぶ間: 場の全体と、選べる動きだけを見せる。ブロックの色と形が、床の種類
 * - 動く間: 入った床の場面（雑魚との戦い、箱、回復、カード）と、その結果の体力・経験値だけを見せる
 * - 提示されたものを選ぶ番: 選べる札と、いまの体力・経験値だけを見せる
 * ルールは知らない。届いた PlayerView を描き、選んだものを知らせ、届いた結果を拍に合わせて見せるだけ。
 */
export class OuterScreen {
  readonly root = el("div", "outer");
  /** 動きや札を選んだ・取り消したときに呼ばれる */
  onChoose: ((choice: OuterChoice | null) => void) | null = null;

  private readonly seats: readonly SeatInfo[];
  private readonly you: PlayerId;
  private readonly config: MatchConfig;
  private readonly colorOf: (id: PlayerId) => string;

  /** 立体の場を描く所と、その上に重ねる印（失う体力、自分の体力の帯） */
  private readonly stage3d = el("div", "field3d");
  private readonly tags = el("div", "field-tags");
  private readonly hpTag = el("span", "token-hp");
  private readonly tokenHp = el("span", "token-hp-fill");
  private readonly badge = el("div", "collapse-badge");
  /** 最初の1手の案内（好きな床を選んで始める） */
  private readonly hint = el("div", "field-hint", ja.outer.pickStart);
  /** 電気がついたときの、ひと声（「片付けなさい！」） */
  private readonly shout = el("div", "field-shout", ja.outer.tidyUp);
  private field: Field3D | null = null;
  /** 画面の上に出している「失う体力」の印（床ごと。箱は "box"） */
  private costTags = new Map<string, HTMLElement>();

  private readonly scene = el("div", "scene");
  private readonly sceneMe = el("div", "scene-side scene-me");
  private readonly sceneThem = el("div", "scene-side scene-them");
  private readonly scenePops = el("div", "scene-pops");
  private readonly sceneVitals = el("div", "vitals");

  private readonly offer = el("div", "offer");
  private readonly offerRow = el("div", "offer-row");
  private readonly offerVitals = el("div", "vitals");

  private view: PlayerView | null = null;
  /** 締め切りのときに届いた、解決した後の状態（電気がつくときに、床の上の物を見せるのに使う） */
  private nextView: PlayerView | null = null;
  private choosing = false;
  private choice: OuterChoice | null = null;
  private stats: Stats = { hp: 0, maxHp: 0, level: 1, xp: 0 };
  /** 自分の駒がいる床（まだどの床にも入っていないか、箱へ入った後は null） */
  private tokenAt: FloorRef | null = null;
  /** 直前に提示されていたもの（選んだ結果の場面で使う） */
  private lastOffer: RewardDef[] | null = null;
  private sceneOpen = false;
  private readonly popCount: Record<PopSide, number> = { me: 0, mid: 0, them: 0 };

  constructor(
    seats: readonly SeatInfo[],
    you: PlayerId,
    config: MatchConfig,
    colorOf: (id: PlayerId) => string,
  ) {
    this.seats = seats;
    this.you = you;
    this.config = config;
    this.colorOf = colorOf;

    const mySeat = seats.find((seat) => seat.id === you);
    if (mySeat) this.sceneMe.append(pieceEl(mySeat.characterId, mySeat.weaponId, colorOf(you)));
    this.hpTag.append(this.tokenHp);
    this.tags.append(this.hpTag);

    const frame = el("div", "field-frame");
    this.shout.hidden = true;
    frame.append(this.stage3d, this.tags, this.badge, this.hint, this.shout);

    const stage = el("div", "scene-stage");
    stage.append(this.sceneMe, this.sceneThem, this.scenePops);
    const box = el("div", "scene-box");
    box.append(stage, this.sceneVitals);
    this.scene.append(box);
    this.scene.hidden = true;

    this.offer.append(this.offerRow, this.offerVitals);
    this.offer.hidden = true;

    this.root.append(frame, this.scene, this.offer);
  }

  /** 届いた状態に合わせて描き直す。choosing は、いま選べるか */
  update(view: PlayerView, choosing: boolean, choice: OuterChoice | null): void {
    this.view = view;
    this.choosing = choosing;
    this.choice = choice;
    this.lastOffer = view.outer.offer;
    // 選ぶ番になったら、場面を閉じて全体マップに戻る
    if (choosing) this.closeScene();
    this.render();
  }

  /** 締め切り。選べなくして、いまの表示のまま結果の再生を待つ。next は、解決した後の状態 */
  lock(next: PlayerView): void {
    this.choosing = false;
    this.nextView = next;
    this.render();
  }

  /** 表示を、届いた状態にぴったり合わせる（再生の途中経過を捨てる） */
  snap(view: PlayerView): void {
    this.stats = { hp: view.me.hp, maxHp: view.me.maxHp, level: view.me.level, xp: view.me.xp };
    this.tokenAt = view.me.floor;
    this.build(view);
    this.field?.setDark(view.outer.dark);
    this.field?.setFloors(this.floorsOf(view));
    this.placePieces(view);
  }

  // ───────── 入力 ─────────

  /** キー入力。使ったら true。W・A・S・D（矢印）= 隣の床へ / スペース = とどまる / Enter = 箱へ飛び込む / X = 取り消し */
  handleKey(code: string): boolean {
    const view = this.view;
    if (!view || !this.choosing) return false;
    if (code === "KeyX" || code === "Backspace" || code === "Escape") {
      this.pick(null);
      return true;
    }
    if (view.outer.offer) {
      const index = ["Digit1", "Digit2", "Digit3", "Digit4"].indexOf(code);
      const numpad = ["Numpad1", "Numpad2", "Numpad3", "Numpad4"].indexOf(code);
      const picked = Math.max(index, numpad);
      if (picked < 0 || picked >= view.outer.offer.length) return false;
      this.pick({ kind: "pick", index: picked });
      return true;
    }
    if (code === "Space") {
      this.pick({ kind: "stay" });
      return true;
    }
    if (code === "Enter" || code === "NumpadEnter") {
      this.pick({ kind: "enter" });
      return true;
    }
    const arrows: Record<string, { x: number; y: number }> = {
      ArrowUp: { x: 0, y: -1 },
      ArrowDown: { x: 0, y: 1 },
      ArrowLeft: { x: -1, y: 0 },
      ArrowRight: { x: 1, y: 0 },
      KeyW: { x: 0, y: -1 },
      KeyS: { x: 0, y: 1 },
      KeyA: { x: -1, y: 0 },
      KeyD: { x: 1, y: 0 },
    };
    const arrow = arrows[code];
    const from = view.me.floor;
    if (!arrow) return false;
    // 最初の1手（まだどの床にもいない）は、クリックで選ぶ
    if (from) this.pick({ kind: "go", x: from.x + arrow.x, y: from.y + arrow.y });
    return true;
  }

  private pick(choice: OuterChoice | null): void {
    const view = this.view;
    if (!view || !this.choosing) return;
    if (choice && choice.kind !== "pick") {
      if (!view.outer.moves.some((move) => sameChoice(move.choice, choice))) return;
    }
    if (choice?.kind === "pick" && !view.outer.offer?.[choice.index]) return;
    this.choice = choice;
    this.onChoose?.(choice);
    this.render();
  }

  // ───────── 立体の場 ─────────

  /** 立体の場を、最初に1回だけ作る */
  private build(view: PlayerView): void {
    if (this.field || view.outer.width <= 0) return;
    const field = new Field3D(this.stage3d, view.outer);
    field.setPieces(
      this.seats.map((seat) => ({
        id: seat.id,
        characterId: seat.characterId,
        weaponId: seat.weaponId,
        color: this.colorOf(seat.id),
        isYou: seat.id === this.you,
      })),
    );
    field.onFloorClick = (ref) => {
      // いまいる床をクリックしたら、とどまる
      const here = this.view?.me.floor;
      this.pick(
        here && here.x === ref.x && here.y === ref.y ? { kind: "stay" } : { kind: "go", ...ref },
      );
    };
    field.onBoxClick = () => this.pick({ kind: "enter" });
    field.onFrame = () => this.placeTags();
    this.field = field;
  }

  private floorsOf(view: PlayerView) {
    return view.outer.floors.map((floor) => ({
      x: floor.x,
      y: floor.y,
      kind: floor.kind,
      tier: floor.tier,
      taken: floor.taken,
      warned: floor.tidy === "warned",
    }));
  }

  /** 駒を、届いた状態の位置に置く。見えていない相手は出さない */
  private placePieces(view: PlayerView): void {
    for (const player of view.players) {
      if (player.id === this.you) continue;
      const shown = player.alive && player.place === "outer" ? player.floor : null;
      this.field?.place(player.id, shown);
    }
    this.field?.place(this.you, this.tokenAt);
  }

  // ───────── 描画 ─────────

  private render(): void {
    const view = this.view;
    if (!view) return;
    this.build(view);
    const { outer } = view;
    const open = new Set<string>();
    const risky = new Set<string>();
    const costs = new Map<string, number>();
    let selected: string | null = null;
    const here = view.me.floor ? keyOf(view.me.floor) : null;
    const enter = outer.moves.find((m) => m.choice.kind === "enter");
    // 最初の1手は、ほとんどの床を選べる。全部を光らせると騒がしいので、控えめに見せる
    const first = view.place === "outer" && view.me.floor === null;
    for (const move of outer.moves) {
      const key =
        move.choice.kind === "go" ? keyOf(move.choice) : move.choice.kind === "stay" ? here : null;
      if (!key) continue;
      // 締め切った後も、選んだ動きは光らせたままにする
      if (sameChoice(move.choice, this.choice)) selected = key;
      if (!this.choosing) continue;
      open.add(key);
      // 予告された床へ入る・とどまると、このサイクルの終わりに放り込まれる
      if (move.warned) risky.add(key);
      if (!first && move.hpLoss > 0) costs.set(key, move.hpLoss);
    }
    const boxOpen = this.choosing && enter !== undefined;
    if (boxOpen && enter && enter.hpLoss > 0) costs.set("box", enter.hpLoss);

    const field = this.field;
    if (field) {
      field.setDark(view.outer.dark);
      field.setFloors(this.floorsOf(view));
      field.setMarks({
        open,
        risky,
        selected,
        quiet: first,
        boxOpen,
        boxSelected: enter !== undefined && this.choice?.kind === "enter",
      });
      // 選ぶ番（再生が終わった後）は、駒を、届いた状態の位置に合わせる
      if (this.choosing) this.placePieces(view);
    }
    this.hint.hidden = !(first && this.choosing);
    this.renderCosts(costs);
    this.renderBadge(view);
    this.renderVitals();
    this.renderOffer(view);
  }

  /** 選べる動きに、失う体力の見込みを印で出す（床の上と、お片付け箱の上） */
  private renderCosts(costs: ReadonlyMap<string, number>): void {
    for (const tag of this.costTags.values()) tag.remove();
    this.costTags = new Map();
    for (const [key, loss] of costs) {
      const tag = chip("icon.hp", `-${loss}`, "tile-cost");
      this.costTags.set(key, tag);
      this.tags.append(tag);
    }
    this.placeTags();
  }

  /** 画面の上の印を、立体の場の位置に合わせる（毎フレーム） */
  private placeTags(): void {
    const field = this.field;
    if (!field) return;
    for (const [key, tag] of this.costTags) {
      const [x, y] = key.split(",").map(Number);
      const point = key === "box" ? field.boxPoint() : field.floorPoint({ x: x ?? 0, y: y ?? 0 });
      tag.hidden = point === null;
      if (!point) continue;
      tag.style.left = `${point.x}px`;
      tag.style.top = `${point.y}px`;
    }
    // 自分の体力は、駒の足もとの細い帯で見せる
    const at = this.tokenAt ? field.floorPoint(this.tokenAt) : null;
    this.hpTag.hidden = at === null;
    if (at) {
      this.hpTag.style.left = `${at.x}px`;
      this.hpTag.style.top = `${at.y + 30}px`;
    }
  }

  /** 残りの床がすべて片付けられるまでのサイクル数を、印と数で見せる */
  private renderBadge(view: PlayerView): void {
    const left = view.outer.clearsIn;
    this.badge.hidden = left === null;
    if (left === null) return;
    this.badge.classList.toggle("urgent", left <= 2);
    this.badge.replaceChildren(
      spriteImage("icon.crumble"),
      el("span", "collapse-count", String(left)),
    );
  }

  /** いまの体力・経験値・レベル（場面の下と、札を選ぶ画面の下に出す） */
  private renderVitals(): void {
    const { hp, maxHp, level, xp } = this.stats;
    const need = this.config.level.xpToNext[level - 1];
    this.tokenHp.style.width = `${maxHp > 0 ? Math.max(0, Math.min(100, (hp / maxHp) * 100)) : 0}%`;
    for (const target of [this.sceneVitals, this.offerVitals]) {
      const bar = (name: string, sprite: string, ratio: number, text: string) => {
        const box = el("div", `vital ${name}`);
        const track = el("span", "vital-bar");
        const fill = el("span", "vital-fill");
        fill.style.width = `${Math.max(0, Math.min(100, ratio * 100))}%`;
        track.append(fill);
        box.append(spriteImage(sprite), track, el("span", "vital-num", text));
        return box;
      };
      const rank = el("div", "vital level");
      rank.append(spriteImage("icon.level"), el("span", "vital-num", String(level)));
      target.replaceChildren(
        bar("hp", "icon.hp", maxHp > 0 ? hp / maxHp : 0, `${hp}/${maxHp}`),
        need === undefined
          ? bar("xp", "icon.xp", 1, "")
          : bar("xp", "icon.xp", xp / need, `${xp}/${need}`),
        rank,
      );
    }
  }

  /** 報酬の札。印と量だけを描く */
  private rewardCard(reward: RewardDef, key: string | null): HTMLButtonElement {
    const card = el("button", "offer-card");
    card.type = "button";
    card.dataset.kind = reward.kind;
    if (key) card.append(el("span", "key", key));
    const art = el("span", "offer-art");
    art.append(spriteImage(rewardSprite(reward)));
    card.append(art, el("span", "offer-amount", `+${reward.amount}`));
    return card;
  }

  /** 提示されたものを選ぶ画面。選べる札と、いまの体力・経験値だけを出す */
  private renderOffer(view: PlayerView): void {
    const options = view.outer.offer;
    const show = options !== null && this.choosing;
    this.offer.hidden = !show;
    if (!options || !show) return;
    this.offerRow.replaceChildren(
      ...options.map((reward, index) => {
        const card = this.rewardCard(reward, String(index + 1));
        card.classList.toggle(
          "selected",
          this.choice?.kind === "pick" && this.choice.index === index,
        );
        card.addEventListener("click", () => this.pick({ kind: "pick", index }));
        return card;
      }),
    );
  }

  // ───────── 床の場面 ─────────

  private openScene(subjects: HTMLElement[]): void {
    this.sceneThem.replaceChildren(...subjects);
    this.scenePops.replaceChildren();
    this.popCount.me = 0;
    this.popCount.mid = 0;
    this.popCount.them = 0;
    this.scene.hidden = false;
    this.sceneOpen = true;
    this.renderVitals();
  }

  private ensureScene(): void {
    if (!this.sceneOpen) this.openScene([]);
  }

  private closeScene(): void {
    this.scene.hidden = true;
    this.sceneOpen = false;
  }

  /** 場面の右側に置く相手（雑魚、箱、回復の泉、レアドロップ） */
  private subject(sprite: string, kind: string): HTMLElement {
    const box = el("span", `subject ${kind}`);
    box.append(spriteImage(sprite));
    return box;
  }

  /** 並べた札（カードの床で提示されたもの） */
  private cardFan(options: readonly RewardDef[]): HTMLElement {
    const fan = el("span", "subject fan");
    options.forEach((reward, index) => {
      const card = this.rewardCard(reward, null);
      card.disabled = true;
      card.style.animationDelay = `${index * 70}ms`;
      fan.append(card);
    });
    return fan;
  }

  private subjectFor(floor: FloorState): HTMLElement | null {
    const sprite = floorSprite(floor);
    if (!sprite) return null;
    // カードの床は、まず伏せた札の束を見せる（中身は「出来事」の拍で開く）
    return this.subject(sprite, floor.kind);
  }

  private theirs(): HTMLElement | null {
    return this.sceneThem.querySelector<HTMLElement>(".subject");
  }

  /** 動きを1回だけ再生する（同じ動きを続けて再生できるよう、付け直す） */
  private act(node: Element | null, name: string, ms: number): void {
    if (!node) return;
    node.classList.remove(name);
    // 付け直した動きを最初から再生させる
    void (node as HTMLElement).offsetWidth;
    (node as HTMLElement).style.setProperty("--act-ms", `${Math.round(ms)}ms`);
    node.classList.add(name);
    window.setTimeout(() => node.classList.remove(name), ms + 30);
  }

  /** 浮かんで消える印（例: ハート -3）。同じ側に続けて出たら、上に積む */
  private pop(side: PopSide, sprite: string | null, text: string, kind: string): void {
    const node = chip(sprite, text, `pop pop-${side} pop-${kind}`);
    node.style.setProperty("--lift", `${this.popCount[side] * 46}px`);
    this.popCount[side] += 1;
    this.scenePops.append(node);
    window.setTimeout(() => {
      node.remove();
      this.popCount[side] = Math.max(0, this.popCount[side] - 1);
    }, LOOK.popMs);
  }

  /**
   * 動く小節の再生。起きたことを、拍（進む → 鉢合わせ → 出来事 → 成果）に合わせて場面で見せる。
   * startIn は動く拍が始まるまでのミリ秒、stageMs は1拍ぶんの長さ。
   */
  play(
    events: readonly GameEvent[],
    startIn: number,
    stageMs: number,
    after: (delayMs: number, run: () => void) => void,
  ): void {
    const mine = (event: GameEvent): boolean => "player" in event && event.player === this.you;
    const at = (event: { stage: number }, share = 0) => startIn + (event.stage + share) * stageMs;
    const seat = this.seats.find((s) => s.id === this.you);

    // 動かないサイクル（提示されたものを選ぶ番）は、最初から札の場面を出す
    const offer = this.lastOffer;
    const moved = events.some((e) => mine(e) && e.type === "floorEntered");
    const answered = events.some(
      (e) => mine(e) && (e.type === "passed" || (e.type === "rewarded" && e.source === "card")),
    );
    if (!moved && answered && offer) after(startIn, () => this.openScene([this.cardFan(offer)]));

    // ラウンドの最初: 部屋の電気がつく（「片付けなさい！」）。床に乗っている物が見えるようになる
    const next = this.nextView;
    if (this.view?.outer.dark && next) {
      after(Math.max(0, startIn - stageMs * 0.6), () => {
        this.field?.lightsOn();
        // お片付けの予告は、このあとの拍で付く
        this.field?.setFloors(this.floorsOf(next).map((floor) => ({ ...floor, warned: false })));
        this.shout.hidden = false;
        this.act(this.shout, "shout", stageMs * 1.4);
      });
      after(startIn + stageMs * 0.8, () => {
        this.shout.hidden = true;
      });
    }

    for (const event of events) {
      if (event.type === "roundEnded") continue;
      if (event.type === "floorsTidied") {
        // 予告されていた床が、ブロックごと、お片付け箱へ放り込まれる
        after(at(event), () => this.field?.tidy(event.floors));
        continue;
      }
      if (event.type === "floorsWarned") {
        // 次に片付けられる床に、予告の印が付く
        after(at(event, 0.5), () => this.field?.warn(event.floors));
        continue;
      }
      if (!mine(event)) continue;

      switch (event.type) {
        case "floorEntered": {
          after(at(event), () => {
            this.tokenAt = event.to;
            this.field?.moveTo(this.you, event.to, stageMs * LOOK.moveShare);
          });
          const subject = this.subjectFor(event.floor);
          if (subject) after(at(event, LOOK.sceneOpenAt), () => this.openScene([subject]));
          break;
        }
        case "jumpedIn":
          // 箱へ飛び込む: 駒が箱の真ん中へ跳んで、消える
          after(at(event), () => {
            this.tokenAt = null;
            this.field?.intoBox(this.you, stageMs * LOOK.moveShare);
          });
          break;
        case "clashed":
          // 同じ床に入ってきた相手の駒が現れて、ぶつかる
          after(at(event), () => {
            this.ensureScene();
            const rivals = event.with.flatMap((id) => {
              const rival = this.seats.find((s) => s.id === id);
              if (!rival) return [];
              const node = el("span", "rival");
              node.append(pieceEl(rival.characterId, rival.weaponId, this.colorOf(id)));
              return [node];
            });
            this.sceneThem.append(...rivals);
            this.act(this.sceneMe, "lunge-right", stageMs * 0.5);
            for (const rival of rivals) this.act(rival, "lunge-left", stageMs * 0.5);
          });
          after(at(event, 0.42), () => {
            this.stats.hp = event.hpAfter;
            this.act(this.sceneMe, "hit", stageMs * 0.4);
            if (event.amount > 0) this.pop("me", "icon.hp", `-${event.amount}`, "bad");
            // 勝ったら相手が退き、負けたら床のものを取られる
            if (event.won) {
              for (const rival of this.sceneThem.querySelectorAll(".rival")) {
                rival.classList.add("away");
              }
            } else {
              this.theirs()?.classList.add("lost");
            }
            this.renderVitals();
          });
          break;
        case "mobFought":
          // 自分が殴り、雑魚が殴り返す
          after(at(event), () => {
            this.ensureScene();
            this.act(this.sceneMe, "lunge-right", stageMs * 0.45);
          });
          after(at(event, 0.28), () => this.act(this.theirs(), "hit", stageMs * 0.3));
          after(at(event, 0.46), () => this.act(this.theirs(), "lunge-left", stageMs * 0.45));
          after(at(event, 0.72), () => {
            this.stats.hp = event.hpAfter;
            this.act(this.sceneMe, "hit", stageMs * 0.3);
            if (event.amount > 0) this.pop("me", "icon.hp", `-${event.amount}`, "bad");
            this.renderVitals();
          });
          break;
        case "offered":
          // 伏せた札が開いて、選べるものが並ぶ（選ぶのは次のサイクル）
          after(at(event), () => {
            this.ensureScene();
            this.sceneThem.replaceChildren(this.cardFan(event.options));
          });
          break;
        case "passed":
          after(at(event), () => {
            for (const card of this.sceneThem.querySelectorAll(".offer-card")) {
              card.classList.add("dropped");
            }
          });
          break;
        case "rewarded":
          after(at(event), () => {
            this.ensureScene();
            const subject = this.theirs();
            if (event.source === "card") {
              // 選んだ札だけが残る
              let found = false;
              for (const [index, card] of [
                ...this.sceneThem.querySelectorAll(".offer-card"),
              ].entries()) {
                const option = offer?.[index];
                const chosen = !found && option !== undefined && sameReward(option, event.reward);
                if (chosen) found = true;
                card.classList.add(chosen ? "chosen" : "dropped");
              }
            } else {
              this.act(subject, "burst", stageMs * 0.5);
            }
          });
          after(at(event, 0.3), () => {
            this.stats.hp = event.hpAfter;
            this.stats.maxHp = event.maxHpAfter;
            this.pop("mid", rewardSprite(event.reward), `+${event.reward.amount}`, "big");
            if (event.reward.kind !== "xp") this.act(this.sceneMe, "cheer", stageMs * 0.6);
            this.renderVitals();
          });
          break;
        case "xpGained":
          after(at(event), () => {
            this.ensureScene();
            // 倒した雑魚は消える
            this.sceneThem.querySelector(".subject.mob")?.classList.add("defeated");
            this.stats.xp = event.xp;
            this.pop("me", "icon.xp", `+${event.amount}`, "good");
            this.renderVitals();
          });
          break;
        case "leveledUp":
          after(at(event, 0.35), () => {
            this.ensureScene();
            this.stats.level = event.level;
            this.stats.hp = event.hpAfter;
            this.stats.maxHp = event.maxHpAfter;
            this.pop("me", "icon.level", String(event.level), "big");
            this.act(this.sceneMe, "cheer", stageMs * 0.6);
            // 新しく使えるようになった技は、持ち主（技1は武器、技2はキャラ）の絵と名前で知らせる
            for (const slot of ["skill1", "skill2"] as const) {
              if (this.config.battle.skillUnlockLevels[slot] !== event.level || !seat) continue;
              const name = skillJa(seat.characterId, seat.weaponId, slot)?.name;
              const owner = slot === "skill1" ? weaponSprite(seat.weaponId) : seat.characterId;
              if (name) this.pop("mid", owner, name, "unlock");
            }
            this.renderVitals();
          });
          break;
        case "thrownIn":
          // 箱へ入る: 遠くから入るほど、体力を失う。片付けられて放り込まれたときは、落ちる場面を出す
          after(at(event), () => {
            if (event.tidied || event.amount > 0) {
              this.ensureScene();
              if (!this.theirs()) this.sceneThem.append(this.subject("icon.crumble", "fall"));
              this.act(this.sceneMe, "drop", stageMs * 0.8);
            }
            this.stats.hp = event.hpAfter;
            if (event.amount > 0) this.pop("me", "icon.hp", `-${event.amount}`, "bad");
            // 片付けられて放り込まれたときは、駒もブロックと一緒に箱へ飛ぶ
            if (this.tokenAt) this.field?.intoBox(this.you, stageMs * LOOK.moveShare);
            this.tokenAt = null;
            this.renderVitals();
          });
          break;
        default:
          break;
      }
    }
  }
}
