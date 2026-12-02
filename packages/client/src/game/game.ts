import { charactersJa, content, skillJa, stancesJa, weaponsJa } from "@brawl/content";
import {
  type ActionChoice,
  type CastContext,
  type CharacterDef,
  computeCells,
  type GameEvent,
  keyOf,
  type MatchConfig,
  needsTarget,
  type OuterChoice,
  type PlayerId,
  type PlayerView,
  reachCells,
  type SkillDef,
  type SkillSlot,
  sameCell,
  targetsFrom,
  type Vec,
} from "@brawl/core";
import type { SeatInfo, ServerMessage } from "@brawl/room";
import { chip, pieceEl, rewardSprite } from "../art/piece.ts";
import { spriteImage, weaponSprite } from "../art/sprites.ts";
import { type BeatSound, isMuted, playBeat, setMuted } from "../audio/metronome.ts";
import { ja } from "../i18n/ja.ts";
import type { Connection } from "../net/connection.ts";
import { Board, type Highlight } from "./board.ts";
import {
  type Corner,
  createKeyCard,
  type KeyCard,
  type KeyCardState,
  skillPattern,
  stancePattern,
} from "./keycards.ts";
import { OuterScreen } from "./outer.ts";

type PhaseMessage = Extract<ServerMessage, { type: "phase" }>;

/** 席ごとの色（仮） */
export const SEAT_COLORS = [
  "#3d8bff",
  "#e5533d",
  "#e0a81c",
  "#a45ad6",
  "#35b383",
  "#e07fb0",
  "#8d99a6",
  "#c9703a",
];

/**
 * 四隅に置く、行動の札。画面の位置が、キーボードの並びと同じ
 * （左上 = Q = 通常攻撃 / 右上 = E = 技1 / 左下 = Z = 構え / 右下 = C = 技2）
 */
type CardKey = SkillSlot | "stance";
const CARDS: readonly { key: CardKey; code: string; corner: Corner }[] = [
  { key: "normal", code: "KeyQ", corner: "tl" },
  { key: "skill1", code: "KeyE", corner: "tr" },
  { key: "stance", code: "KeyZ", corner: "bl" },
  { key: "skill2", code: "KeyC", corner: "br" },
];

/** カーソル（か向き）を動かすキー。上が奥（y が小さいほう） */
const KEY_TO_DIRECTION: Record<string, Vec> = {
  KeyW: { x: 0, y: -1 },
  KeyA: { x: -1, y: 0 },
  KeyS: { x: 0, y: 1 },
  KeyD: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowLeft: { x: -1, y: 0 },
  ArrowDown: { x: 0, y: 1 },
  ArrowRight: { x: 1, y: 0 },
};

/** 決定のキーと、取り消しのキー */
const CONFIRM_KEYS: readonly string[] = ["Space", "Enter", "NumpadEnter"];
const UNDO_KEYS: readonly string[] = ["KeyX", "Backspace", "Escape"];

/** W・A・S・D で、いま動かしているもの */
type AimMode = "move" | "direction" | "place";

/** 拍の役目。動く小節 = 動く → 見る / 選ぶ小節 = 考える → 数える → ドン */
type Role = "action" | "watch" | "think" | "count" | "lock";

interface Beat {
  /** 2小節（動く小節 → 選ぶ小節）の中で、何拍目か（0始まり） */
  index: number;
  role: Role;
  /** その役目の中で、何拍目か（0始まり） */
  step: number;
}

/** 解決の段の数（構え・先制・移動・攻撃）。動く拍を、この数に等分して1段ずつ見せる */
const STAGES = 4;

/** 見た目の時間配分（仮）。ルールの数値ではない */
const TIMING = {
  tickMs: 40,
  popupMs: 1100,
  /** 移動に使う時間（1段の長さに対する割合） */
  moveShare: 0.8,
  /** ブロックが降ってきて積もるまでの時間（1段の長さに対する割合） */
  dropShare: 0.7,
  /** そのうち、1つのブロックが落ちるのにかける割合（残りは、降り始めをずらすのに使う） */
  fallShare: 0.55,
  /** 体力が満タンの雑魚の数字を出す、自分からの距離（マス。ななめも1と数える） */
  mobLabelNear: 3,
  flashMs: 900,
  /** 攻撃が出てからダメージが出るまで（1段の長さに対する割合） */
  damageDelayShare: 0.3,
};

const STANCE: ActionChoice = { kind: "stance" };

/** 上下左右で数えた、マスの遠さ */
const distance = (a: Vec, b: Vec): number => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className: string,
  text = "",
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

/**
 * 試合の画面。進行役から届いた PlayerView と GameEvent を再生し、行動を送る。
 * 行ける範囲や届く範囲は下見として自分で計算するが、当たるかどうかを決めるのは進行役だけ。
 */
class Game {
  private readonly root: HTMLElement;
  private readonly connection: Connection;
  private readonly onExit: () => void;
  private readonly exitLabel: string;
  private board: Board | null = null;
  private seats: SeatInfo[] = [];
  private config: MatchConfig | null = null;
  private seed = 0;
  private you: PlayerId = "";
  private message: PhaseMessage | null = null;
  /** 外周の画面（外周にいる間だけ使う） */
  private outer: OuterScreen | null = null;
  /** いま見せている画面。外周から中央へは、「動く」の再生が終わってから切り替える */
  private screen: "outer" | "center" | null = null;
  /** 外周で、このサイクルに選んだ行き先（または取るもの） */
  private outerChoice: OuterChoice | null = null;
  /** 見えていない相手の体力は null */
  private readonly shownHp = new Map<PlayerId, number | null>();
  private readonly shownPlace = new Map<PlayerId, "center" | "outer" | "unseen">();
  private readonly shownAlive = new Map<PlayerId, boolean>();
  private readonly shownCharged = new Map<PlayerId, boolean>();
  private readonly popupCount = new Map<PlayerId, number>();
  /** 箱の中の雑魚の、いま見せている体力 */
  private readonly shownMobHp = new Map<string, number>();
  private readonly mobLabelOf = new Map<string, HTMLElement>();
  /** 雑魚のいるマスと、満タンの体力（体力の数字を出すかどうかを決めるのに使う） */
  private readonly mobInfo = new Map<string, { pos: Vec; maxHp: number }>();
  /** 自分のいるマス（箱の中にいる間だけ） */
  private myCell: Vec | null = null;

  /** このサイクルに選んだ行動 */
  private choice: ActionChoice | null = null;
  /** 札を選んで、狙い（向きか場所）が決まるのを待っている技 */
  private armed: SkillSlot | null = null;
  /** 直前の結果の跡（動く前にいたマス、攻撃されたマス）。次の「動く」まで残す */
  private traces: Vec[] = [];

  /** カーソルのあるマス（W・A・S・D で動かすか、マウスを乗せる）。スペースで、ここに決める */
  private aim: Vec | null = null;
  private flash: Vec[] = [];
  private timers: number[] = [];
  private lastBeat = -1;
  private readonly ticker: number;

  private readonly stage = el("div", "stage");
  private readonly labels = el("div", "labels");
  private readonly phaseName = el("div", "phase-name");
  private readonly count = el("div", "count");
  private readonly pips = el("div", "pips");
  private pipNodes: HTMLElement[] = [];
  private readonly cycle = el("div", "cycle");
  private readonly notice = el("div", "collapse-status");
  private readonly frame = el("div", "game");
  /** 左上に並べる、自分のビルド（武器と、取ったもの） */
  private readonly build = el("div", "build");
  /** 全員の詳細。TAB を押している間だけ出す */
  private readonly roster = el("div", "roster");
  /** 四隅の札（中央の画面だけ） */
  private readonly cards = el("div", "keycards");
  private readonly cardOf = new Map<CardKey, KeyCard>();
  /** 下の中央の、小さなキーの案内（W・A・S・D／スペース／X） */
  private readonly guide = el("div", "keyguide");
  private readonly guideMode = el("span", "kg-label");
  private readonly guideUndo = el("button", "kg-item kg-undo");
  private readonly sound = el("button", "sound-toggle");
  private readonly overlay = el("div", "result-overlay");
  private readonly labelOf = new Map<PlayerId, HTMLElement>();

  constructor(root: HTMLElement, connection: Connection, exitLabel: string, onExit: () => void) {
    this.root = root;
    this.exitLabel = exitLabel;
    this.connection = connection;
    this.onExit = onExit;

    const top = el("div", "hud-top");
    top.append(this.phaseName, this.count, this.pips, this.cycle, this.notice);
    this.stage.append(this.labels);
    this.overlay.hidden = true;
    this.sound.type = "button";
    this.sound.addEventListener("click", () => this.toggleSound());
    this.buildGuide();
    const game = this.frame;
    game.append(
      this.stage,
      top,
      this.build,
      this.roster,
      this.sound,
      this.cards,
      this.guide,
      this.overlay,
    );
    root.replaceChildren(game);
    this.refreshSound();

    window.addEventListener("keydown", this.onKeyDown);
    window.addEventListener("keyup", this.onKeyUp);
    window.addEventListener("blur", this.onBlur);
    this.ticker = window.setInterval(() => this.tick(), TIMING.tickMs);
  }

  dispose(): void {
    window.clearInterval(this.ticker);
    this.clearTimers();
    window.removeEventListener("keydown", this.onKeyDown);
    window.removeEventListener("keyup", this.onKeyUp);
    window.removeEventListener("blur", this.onBlur);
    this.board?.dispose();
  }

  // ───────── 受信 ─────────

  /** 進行役から届いた、試合に関するメッセージ */
  receive(message: ServerMessage): void {
    if (message.type !== "welcome" && message.type !== "phase") return;
    if (message.type === "welcome") {
      this.seats = message.seats;
      this.config = message.config;
      this.seed = message.seed;
      this.you = message.you;
      return;
    }
    this.message = message;
    this.aim = null;

    switch (message.phase) {
      case "watch":
        // 「動く」の再生が終わった後の、正しい状態に合わせる。結果の跡は残したまま
        this.clearTimers();
        this.flash = [];
        this.showScreen(message.view);
        this.snap(message.view);
        this.choice = null;
        this.outerChoice = null;
        this.armed = null;
        break;
      case "choose":
        this.showScreen(message.view);
        this.snap(message.view);
        break;
      case "action":
        this.clearTimers();
        this.flash = [];
        this.armed = null;
        // 届いた状態は解決の後のもの。画面は再生が終わるまで切り替えない（つなぎ直した直後を除く）
        if (this.screen === null) {
          this.showScreen(message.view);
          this.snap(message.view);
          this.outer?.update(message.view, false, null);
        }
        this.playAction(message);
        break;
      case "finished":
        this.clearTimers();
        this.showScreen(message.view);
        this.snap(message.view);
        this.showResult(message.view);
        break;
    }
    this.refresh();
  }

  private colorOf(id: PlayerId): string {
    const index = this.seats.findIndex((seat) => seat.id === id);
    return SEAT_COLORS[Math.max(0, index) % SEAT_COLORS.length] ?? "#888888";
  }

  /** 自分のいる場所に合わせて、外周の画面と中央の画面を切り替える */
  private showScreen(view: PlayerView): void {
    const screen = view.place;
    if (screen === "center") {
      if (!this.board) this.createBoard(view);
    } else if (!this.outer && this.config) {
      const outer = new OuterScreen(this.seats, this.you, this.config, (id) => this.colorOf(id));
      outer.onChoose = (choice) => this.sendOuter(choice);
      this.frame.insertBefore(outer.root, this.stage.nextSibling);
      this.outer = outer;
    }
    if (this.screen === screen) return;
    this.screen = screen;
    this.frame.dataset.place = screen;
    if (this.outer) this.outer.root.hidden = screen !== "outer";
  }

  private createBoard(view: PlayerView): void {
    const board = new Board(this.stage, view.map, this.config?.center.maxHeight ?? 0);
    board.setPieces(
      this.seats.map((seat, index) => ({
        id: seat.id,
        characterId: seat.characterId,
        weaponId: seat.weaponId,
        color: SEAT_COLORS[index % SEAT_COLORS.length] ?? "#888888",
        isYou: seat.id === this.you,
      })),
    );
    board.onCellClick = (cell) => this.clickCell(cell);
    board.onSecondary = () => this.undo();
    board.onCellHover = (cell) => {
      // マウスを乗せたマスへ、カーソルを移す（盤の外へ出たときは、そのまま残す）
      if (!cell) return;
      this.aim = cell;
      this.refreshHighlights();
    };
    board.onFrame = () => this.moveLabels();
    this.board = board;
    for (const seat of this.seats) {
      const label = el("div", "label");
      this.labelOf.set(seat.id, label);
      this.labels.append(label);
    }
  }

  /** 表示を、届いた状態にぴったり合わせる */
  private snap(view: PlayerView): void {
    // 地形（降ってきたブロックで変わる）を先に合わせてから、駒と物を置く
    this.board?.syncMap(view.map);
    this.board?.setShadows(view.drops.map((drop) => drop.pos));
    this.board?.setThings(view.items, view.mobs);
    this.shownMobHp.clear();
    this.mobInfo.clear();
    for (const mob of view.mobs) {
      this.shownMobHp.set(mob.id, mob.hp);
      this.mobInfo.set(mob.id, { pos: mob.pos, maxHp: mob.maxHp });
    }
    const me = view.players.find((p) => p.id === this.you);
    this.myCell = me?.alive && me.place === "center" ? me.pos : null;
    for (const player of view.players) {
      // 盤面に立つのは、中央にいる人だけ
      this.board?.place(player.id, player.pos, player.alive && player.place === "center");
      this.shownHp.set(player.id, player.hp);
      this.shownPlace.set(player.id, player.place);
      this.shownAlive.set(player.id, player.alive);
      this.setCharged(player.id, player.charged);
    }
    this.outer?.snap(view);
  }

  private setCharged(id: PlayerId, charged: boolean): void {
    this.shownCharged.set(id, charged);
    this.board?.setCharged(id, charged);
  }

  // ───────── 再生 ─────────

  private after(delayMs: number, run: () => void): void {
    this.timers.push(window.setTimeout(run, Math.max(0, delayMs)));
  }

  private clearTimers(): void {
    for (const timer of this.timers) window.clearTimeout(timer);
    this.timers = [];
  }

  /**
   * 結果を、動く小節の拍に合わせて見せる。構え → 先制 → 移動 → 攻撃を、1段ずつ順に。
   * 結果が届くのは「ドン」の拍の頭。動く拍が始まる時刻まで待ってから再生するので、
   * 通信の遅れが「ドン」の拍に収まるかぎり、全員の画面で同じ拍に動く
   */
  private playAction(message: PhaseMessage): void {
    const clock = this.config?.clock;
    if (!clock) return;
    const startIn = message.startsAt + clock.lockBeats * clock.beatMs - this.connection.now();
    const stageMs = (clock.actionBeats * clock.beatMs) / STAGES;

    if (this.screen === "outer") {
      // 外周: 自分に起きたことを、フロアの場面で1拍ずつ見せる
      this.outer?.play(message.events, startIn, stageMs, (delay, run) => this.after(delay, run));
      for (const event of message.events) {
        if (event.type === "roundEnded") continue;
        const at = startIn + event.stage * stageMs;
        if ("hpAfter" in event && "player" in event && event.player === this.you) {
          this.after(at, () => {
            this.shownHp.set(event.player, event.hpAfter);
            this.refreshRoster();
          });
        }
        if (event.type === "centerEntered") {
          this.after(at, () => {
            this.shownPlace.set(event.player, "center");
            if (event.player !== this.you) this.shownHp.set(event.player, null);
            this.refreshRoster();
          });
        }
        if (event.type === "eliminated") {
          this.after(at, () => {
            this.shownAlive.set(event.player, false);
            this.refreshRoster();
          });
        }
      }
      return;
    }

    const steps = Math.max(
      1,
      ...message.events.map((e) => (e.type === "moved" || e.type === "displaced" ? e.step + 1 : 0)),
    );
    const stepMs = (stageMs * TIMING.moveShare) / steps;
    const damageDelay = stageMs * TIMING.damageDelayShare;
    const dropMs = stageMs * TIMING.dropShare;

    // 結果の跡: 動く前にいたマスと、攻撃されたマス。次の「動く」まで残す
    const traces: Vec[] = [];
    for (const event of message.events) {
      if ((event.type === "moved" || event.type === "displaced") && event.step === 0) {
        traces.push(event.from);
      }
      if (event.type === "action") traces.push(...event.cells);
    }
    this.traces = traces;

    for (const event of message.events) {
      if (event.type === "roundEnded") continue;
      const at = startIn + event.stage * stageMs;
      switch (event.type) {
        case "moved":
        case "displaced":
          this.after(at + event.step * stepMs, () =>
            this.board?.slide(event.player, event.to, stepMs),
          );
          break;
        case "blocked":
          this.after(at + event.step * stepMs, () =>
            this.popup(event.player, ja.popup.blocked, "note"),
          );
          break;
        case "zoneStopped":
          this.after(at + (event.step + 1) * stepMs, () =>
            this.popup(event.player, ja.popup.zone, "note"),
          );
          break;
        case "guard":
          this.after(at, () => this.popup(event.player, ja.popup.guard, "guard"));
          break;
        case "charge":
          this.after(at, () => {
            this.setCharged(event.player, true);
            this.popup(event.player, ja.popup.charge, "act");
          });
          break;
        case "chargeLost":
          this.after(at + damageDelay, () => {
            this.setCharged(event.player, false);
            this.popup(event.player, ja.popup.chargeLost, "note");
          });
          break;
        case "rooted":
          this.after(at, () => this.popup(event.player, ja.popup.rooted, "note"));
          break;
        case "action":
          this.after(at, () => this.showAction(event));
          break;
        case "damage":
          this.after(at + damageDelay, () => {
            this.shownHp.set(event.player, event.hpAfter);
            this.popup(event.player, ja.popup.damage(event.amount), "damage");
            this.refreshRoster();
          });
          break;
        case "healed":
          this.after(at + damageDelay, () => {
            this.shownHp.set(event.player, event.hpAfter);
            this.popup(event.player, ja.popup.heal(event.amount), "heal");
            this.refreshRoster();
          });
          break;
        case "eliminated":
          this.after(at + damageDelay + 200, () => {
            this.shownAlive.set(event.player, false);
            this.board?.hide(event.player);
            this.refreshRoster();
          });
          break;
        case "centerEntered":
          // 外周から来た人が、入口に現れる
          this.after(at, () => {
            this.board?.place(event.player, event.pos, true);
            this.shownPlace.set(event.player, "center");
            this.popup(event.player, ja.popup.enter, "act");
            this.refreshRoster();
          });
          break;
        case "mobHit":
          this.after(at + damageDelay, () => {
            this.shownMobHp.set(event.mob, event.hpAfter);
            this.popupAt(
              this.board?.thingPoint(event.mob) ?? null,
              ja.popup.damage(event.amount),
              "damage",
            );
          });
          break;
        case "mobDefeated":
          this.after(at + damageDelay + 200, () => {
            this.board?.removeThing(event.mob);
            this.shownMobHp.delete(event.mob);
          });
          break;
        case "pickedUp":
          // 乗って拾う: 動き終わった所で、物が消える
          this.after(at + stageMs * TIMING.moveShare, () =>
            this.board?.removeThing(this.board.itemKey(event.pos)),
          );
          break;
        case "rewarded":
          this.after(at + stageMs * TIMING.moveShare, () => {
            this.shownHp.set(event.player, event.hpAfter);
            this.popup(
              event.player,
              chip(rewardSprite(event.reward), `+${event.reward.amount}`),
              "gain",
            );
            this.refreshRoster();
          });
          break;
        case "xpGained":
          this.after(at + damageDelay + 250, () =>
            this.popup(event.player, chip("icon.xp", `+${event.amount}`), "gain"),
          );
          break;
        case "leveledUp":
          this.after(at + damageDelay + 450, () => {
            this.shownHp.set(event.player, event.hpAfter);
            this.popup(event.player, chip("icon.level", String(event.level)), "gain");
            this.refreshRoster();
          });
          break;
        case "blocksLanded":
          // ブロックが降ってきて、積もる。中身（物・雑魚）も、一緒に降ってくる
          this.after(at, () => {
            // 順に降り始めて、最後の1つも dropMs までに積もる
            const fallMs = dropMs * TIMING.fallShare;
            const last = Math.max(1, event.blocks.length - 1);
            event.blocks.forEach((block, order) => {
              const fall = { durationMs: fallMs, delayMs: ((dropMs - fallMs) * order) / last };
              this.board?.landBlock(block.pos, block.height, block.obstacle, fall);
              if (block.item) this.board?.addItem({ pos: block.pos, kind: block.item }, fall);
              if (block.mob) {
                this.board?.addMob(block.mob, fall);
                this.shownMobHp.set(block.mob.id, block.mob.hp);
                this.mobInfo.set(block.mob.id, { pos: block.mob.pos, maxHp: block.mob.maxHp });
              }
            });
          });
          break;
        case "crushed":
          // ブロックが当たって、隣へ押し出される（行ける先がなければ、ブロックの上に乗る）
          this.after(at + dropMs, () => {
            this.board?.slide(event.player, event.to, stageMs * 0.3);
            this.shownHp.set(event.player, event.hpAfter);
            this.popup(event.player, ja.popup.damage(event.amount), "damage");
            this.refreshRoster();
          });
          break;
        case "dropsWarned":
          // 次に降ってくるマスの影は、いまのブロックが積もってから出す
          this.after(at + dropMs, () =>
            this.board?.setShadows(event.drops.map((drop) => drop.pos)),
          );
          break;
        default:
          break;
      }
    }
  }

  private showAction(event: Extract<GameEvent, { type: "action" }>): void {
    const seat = this.seats.find((s) => s.id === event.player);
    const name = seat ? skillJa(seat.characterId, seat.weaponId, event.action)?.name : undefined;
    this.popup(event.player, event.hit ? (name ?? "") : `${name ?? ""}（${ja.popup.miss}）`, "act");
    this.flash = [...this.flash, ...event.cells];
    this.refreshHighlights();
    window.setTimeout(() => {
      this.flash = this.flash.filter((c) => !event.cells.some((e) => sameCell(e, c)));
      this.refreshHighlights();
    }, TIMING.flashMs);
  }

  /** 駒の頭上に、ひとこと（または印）を出す。同じ駒に重なるぶんは、上へずらす */
  private popup(playerId: PlayerId, content: string | HTMLElement, kind: string): void {
    const point = this.board?.screenPoint(playerId);
    if (!point || !content) return;
    const stacked = this.popupCount.get(playerId) ?? 0;
    this.popupCount.set(playerId, stacked + 1);
    this.popupAt({ x: point.x, y: point.y - stacked * 22 }, content, kind);
    window.setTimeout(() => {
      this.popupCount.set(playerId, Math.max(0, (this.popupCount.get(playerId) ?? 1) - 1));
    }, TIMING.popupMs);
  }

  /** 画面の決まった位置に、ひとこと（または印）を出す */
  private popupAt(
    point: { x: number; y: number } | null,
    content: string | HTMLElement,
    kind: string,
  ): void {
    if (!point || !content) return;
    const node = el("div", `popup popup-${kind}`);
    node.append(content);
    node.style.left = `${point.x}px`;
    node.style.top = `${point.y - 26}px`;
    this.labels.append(node);
    window.setTimeout(() => node.remove(), TIMING.popupMs);
  }

  // ───────── 下見 ─────────

  /** 行動を選べる状態か（選ぶ段階で、「ドン」の前で、自分が生きている） */
  private get choosing(): PhaseMessage | null {
    const message = this.message;
    if (message?.phase !== "choose" || this.shownAlive.get(this.you) !== true) return null;
    if (this.connection.now() >= message.endsAt) return null;
    return message;
  }

  private myDef(message: PhaseMessage): CharacterDef {
    return message.view.me.character;
  }

  private myPos(message: PhaseMessage): Vec {
    return message.view.players.find((p) => p.id === this.you)?.pos ?? { x: 0, y: 0 };
  }

  private cast(message: PhaseMessage): CastContext | null {
    if (!this.config) return null;
    return {
      map: message.view.map,
      from: this.myPos(message),
      climb: this.myDef(message).climb,
      rules: { config: this.config, content },
    };
  }

  /** いまの位置から移動で行けるマス（いまのマスは除く） */
  private moveCells(message: PhaseMessage): Vec[] {
    const others = message.view.players.filter(
      (p) => p.alive && p.id !== this.you && p.place === "center",
    );
    const reach = reachCells({
      map: message.view.map,
      mover: this.myDef(message),
      from: this.myPos(message),
      // ほかのキャラと、雑魚のいるマスには入れない
      occupied: new Set([...others, ...message.view.mobs].map((p) => keyOf(p.pos))),
      zone: new Set(message.view.zone.map(keyOf)),
    });
    return reach.cells.slice(1);
  }

  private cellsOf(message: PhaseMessage, skill: SkillDef, target: Vec | null): Vec[] {
    const ctx = this.cast(message);
    return (ctx && computeCells(skill, ctx, target)) || [];
  }

  private availabilityOf(message: PhaseMessage, slot: SkillSlot): string {
    if (slot === "normal") return "ok";
    return message.view.skills.find((s) => s.skill === slot)?.availability ?? "locked";
  }

  // ───────── 入力 ─────────

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.code === "Tab") {
      // TAB を押している間だけ、全員の詳細を出す
      event.preventDefault();
      this.frame.classList.add("show-tab");
      return;
    }
    if (event.code === "KeyM" && !event.repeat) {
      this.toggleSound();
      return;
    }
    if (this.screen === "outer") {
      // 外周: W・A・S・D（方向キー）で行き先、1・2・3 で取るもの、X で取り消し
      if (!event.repeat && this.choosing && this.outer?.handleKey(event.code)) {
        event.preventDefault();
      }
      return;
    }
    // 選べない間（動く・見る・決着の後）は、キーを取らない（決着の画面のボタンを、キーで押せるように）
    if (this.screen !== "center" || !this.choosing) return;
    // 中央: W・A・S・D でカーソル（か向き）、スペースで決定、X で取り消し、Q・E・Z・C で札
    const direction = KEY_TO_DIRECTION[event.code];
    if (direction) {
      // 押しっぱなしで、カーソルを続けて動かせる
      event.preventDefault();
      this.steer(direction);
      return;
    }
    const card = CARDS.find((entry) => entry.code === event.code);
    const confirm = CONFIRM_KEYS.includes(event.code);
    const undo = UNDO_KEYS.includes(event.code);
    if (!card && !confirm && !undo) return;
    event.preventDefault();
    if (event.repeat) return;
    if (card) this.press(card.key);
    else if (confirm) this.confirm();
    else this.undo();
  };

  private readonly onKeyUp = (event: KeyboardEvent): void => {
    if (event.code === "Tab") this.frame.classList.remove("show-tab");
  };

  private readonly onBlur = (): void => {
    this.frame.classList.remove("show-tab");
  };

  /** 札を選ぶ（キーか、札のクリック） */
  private press(key: CardKey): void {
    const message = this.choosing;
    if (!message || this.screen !== "center") return;
    if (key === "stance") {
      this.commit(STANCE);
      return;
    }
    if (this.availabilityOf(message, key) !== "ok") return;
    const skill = this.myDef(message).skills[key];
    if (!needsTarget(skill)) {
      // 狙うマスが要らない技は、押した時点で決まる
      this.commit(
        key === "normal"
          ? { kind: "attack", target: null }
          : { kind: "skill", skill: key, target: null },
      );
      return;
    }
    // 狙いを付け始める（同じ札をもう一度選ぶと、やめる）。カーソルは、自分のマスから動かし直す
    this.armed = this.armed === key ? null : key;
    this.aim = null;
    this.refresh();
  }

  /** いま、W・A・S・D で動かしているもの */
  private aimMode(message: PhaseMessage): AimMode {
    const armed = this.armed;
    if (!armed) return "move";
    const skill = this.myDef(message).skills[armed];
    if (skill.trajectory === "straight") return "direction";
    // まっすぐ飛ばない技でも、狙えるマスが上下左右の線の上にしかなければ、向きで選ぶ（隣を殴る技など）
    const me = this.myPos(message);
    const targets = this.targetsOf(message, armed);
    const onAxis = targets.every((t) => t.x === me.x || t.y === me.y);
    return targets.length > 0 && onAxis ? "direction" : "place";
  }

  /** 狙いを付けている技で、いまの位置から狙えるマス */
  private targetsOf(message: PhaseMessage, slot: SkillSlot): Vec[] {
    const ctx = this.cast(message);
    return ctx ? targetsFrom(this.myDef(message).skills[slot], ctx) : [];
  }

  /**
   * W・A・S・D。
   * - 移動と、場所を選ぶ技: カーソルを1マス動かす
   * - 向きを選ぶ技: その向きを狙う。同じ向きをもう一度押すと、1マス遠くを狙う
   */
  private steer(direction: Vec): void {
    const message = this.choosing;
    if (!message || this.screen !== "center") return;
    const me = this.myPos(message);
    const mode = this.aimMode(message);
    if (mode === "direction" && this.armed) {
      const line = this.targetsOf(message, this.armed)
        .filter(
          (t) =>
            Math.sign(t.x - me.x) === direction.x &&
            Math.sign(t.y - me.y) === direction.y &&
            (t.x === me.x || t.y === me.y),
        )
        .sort((a, b) => distance(a, me) - distance(b, me));
      if (line.length === 0) return;
      const aim = this.aim;
      const at = aim ? line.findIndex((t) => sameCell(t, aim)) : -1;
      this.aim = line[Math.min(at + 1, line.length - 1)] ?? null;
    } else {
      // 移動を決めた後は、決めた移動先から続きを動かす
      const start =
        this.aim ?? (mode === "move" && this.choice?.kind === "move" ? this.choice.to : me);
      const { width, depth } = message.view.map;
      this.aim = {
        x: Math.min(width - 1, Math.max(0, start.x + direction.x)),
        y: Math.min(depth - 1, Math.max(0, start.y + direction.y)),
      };
    }
    this.refreshHighlights();
  }

  /** スペース: カーソルのあるマスに決める */
  private confirm(): void {
    if (this.aim) this.clickCell(this.aim);
  }

  private clickCell(cell: Vec): void {
    const message = this.choosing;
    if (!message || this.screen !== "center") return;
    const armed = this.armed;
    if (armed) {
      const ctx = this.cast(message);
      if (!ctx || !computeCells(this.myDef(message).skills[armed], ctx, cell)) return;
      this.commit(
        armed === "normal"
          ? { kind: "attack", target: cell }
          : { kind: "skill", skill: armed, target: cell },
      );
      return;
    }
    if (this.moveCells(message).some((c) => sameCell(c, cell))) {
      this.commit({ kind: "move", to: cell });
    }
  }

  /** このサイクルの行動を決める（選び直すと入れ替わる） */
  private commit(action: ActionChoice): void {
    this.choice = action;
    this.armed = null;
    this.aim = null;
    this.send();
  }

  /** 取り消す。狙いを付けている最中なら、それをやめる。選んでいたなら、未選択（構え）に戻す */
  private undo(): void {
    if (!this.choosing) return;
    this.aim = null;
    if (this.armed) {
      this.armed = null;
      this.refresh();
      return;
    }
    this.choice = null;
    this.send();
  }

  private send(): void {
    const message = this.choosing;
    if (!message) return;
    this.connection.send({ type: "choice", cycle: message.cycle, choice: this.choice ?? STANCE });
    this.refresh();
  }

  /** 外周で選んだもの（行き先、取るもの）を送る。null は取り消し */
  private sendOuter(choice: OuterChoice | null): void {
    const message = this.choosing;
    if (!message) return;
    this.outerChoice = choice;
    this.connection.send({ type: "choice", cycle: message.cycle, choice });
    this.refresh();
  }

  private toggleSound(): void {
    setMuted(!isMuted());
    this.refreshSound();
  }

  private refreshSound(): void {
    this.sound.textContent = isMuted() ? ja.sound.off : ja.sound.on;
  }

  // ───────── 拍 ─────────

  /** いま、2小節の中の何拍目で、どの役目か */
  private beatNow(): Beat | null {
    const message = this.message;
    const clock = this.config?.clock;
    if (!message || !clock || message.phase === "finished") return null;
    const loop = this.bars(clock).flat();
    // 届いた段階が、2小節の中のどこから始まるか。進行役の「動く」の段階は「ドン」の拍から始まる
    const watchAt = clock.actionBeats;
    const thinkAt = watchAt + clock.watchBeats;
    const lockAt = thinkAt + clock.thinkBeats + clock.countBeats;
    const startAt =
      message.phase === "watch" ? watchAt : message.phase === "choose" ? thinkAt : lockAt;
    // 拍は時刻だけで進める。次の段階の知らせが遅れて届いても、拍の表示と音は遅らせない
    const passed = Math.max(
      0,
      Math.floor((this.connection.now() - message.startsAt) / clock.beatMs),
    );
    const index = (startAt + passed) % loop.length;
    const role = loop[index];
    if (!role) return null;
    return { index, role, step: index - loop.indexOf(role) };
  }

  /** 2小節の拍の並び: 動く小節（動く → 見る）、選ぶ小節（考える → 数える → ドン） */
  private bars(clock: MatchConfig["clock"]): Role[][] {
    return [
      [
        ...Array<Role>(clock.actionBeats).fill("action"),
        ...Array<Role>(clock.watchBeats).fill("watch"),
      ],
      [
        ...Array<Role>(clock.thinkBeats).fill("think"),
        ...Array<Role>(clock.countBeats).fill("count"),
        ...Array<Role>(clock.lockBeats).fill("lock"),
      ],
    ];
  }

  /** 動く拍の何拍目に、どの段（構え・先制・移動・攻撃）を見せているか */
  private stageOf(step: number): number {
    const beats = this.config?.clock.actionBeats ?? STAGES;
    return Math.min(STAGES - 1, Math.floor((step * STAGES) / beats));
  }

  private buildPips(): void {
    const clock = this.config?.clock;
    if (!clock) return;
    this.pipNodes = [];
    this.pips.replaceChildren(
      ...this.bars(clock).map((roles) => {
        const bar = el("span", "pip-bar");
        for (const role of roles) {
          const pip = el("span", `pip pip-${role}`);
          this.pipNodes.push(pip);
          bar.append(pip);
        }
        return bar;
      }),
    );
  }

  private tick(): void {
    const message = this.message;
    const beat = this.beatNow();
    if (!message || !beat) {
      this.count.textContent = "";
      this.pips.replaceChildren();
      this.pipNodes = [];
      this.root.classList.remove("last-count");
      return;
    }

    // 拍が変わった瞬間に、音を鳴らす
    if (beat.index !== this.lastBeat) {
      this.lastBeat = beat.index;
      const sound: BeatSound =
        beat.role === "count" || beat.role === "action"
          ? { kind: beat.role, index: beat.step }
          : { kind: beat.role };
      playBeat(sound);
      // 「ドン」で選べなくなったことを、知らせが届く前にボタンへ反映する
      if (beat.role === "lock") this.refresh();
    }

    this.phaseName.textContent = ja.beat[beat.role];
    this.phaseName.dataset.phase = beat.role;
    let big = "";
    if (beat.role === "count") big = String(beat.step + 1);
    else if (beat.role === "lock") big = ja.go;
    else if (beat.role === "action") {
      const names = this.screen === "outer" ? ja.outer.stage : ja.stage;
      big = names[this.stageOf(beat.step)] ?? "";
    }
    this.count.textContent = big;
    this.count.dataset.role = beat.role;

    if (this.pipNodes.length === 0) this.buildPips();
    this.pipNodes.forEach((pip, index) => {
      pip.classList.toggle("on", index <= beat.index);
      pip.classList.toggle("now", index === beat.index);
    });
    const clock = this.config?.clock;
    const lastCount =
      beat.role === "count" && clock !== undefined && beat.step === clock.countBeats - 1;
    this.root.classList.toggle("last-count", lastCount);
  }

  // ───────── 表示 ─────────

  private refresh(): void {
    const message = this.message;
    if (!message) return;
    if (message.phase === "finished") {
      this.phaseName.textContent = ja.beat.finished;
      this.phaseName.dataset.phase = "finished";
    }
    // 動く・見るの間は、いま起きている（直前に選んだ）サイクルの番号のままにする
    const shown = message.phase === "watch" ? Math.max(1, message.cycle) : message.cycle + 1;
    this.cycle.textContent = ja.cycle(shown);
    if (this.screen === "outer") {
      // 「動く」の間は、届いた（解決の後の）状態をまだ見せない。再生が終わる「見る」で切り替える
      if (message.phase === "action") this.outer?.lock(message.view);
      else this.outer?.update(message.view, this.choosing !== null, this.outerChoice);
    }
    // 「動く」の間は、解決する前の知らせ（このサイクルの終わりに崩れる、など）を出したままにする
    if (message.phase !== "action") {
      this.refreshNotice(message.view);
      this.refreshBuild(message.view);
    }
    this.refreshRoster();
    this.refreshCards(message);
    this.refreshGuide(message);
    this.refreshHighlights();
  }

  private skillName(slot: SkillSlot): string {
    const seat = this.seats.find((s) => s.id === this.you);
    return (seat && skillJa(seat.characterId, seat.weaponId, slot)?.name) || slot;
  }

  private skillSummary(slot: SkillSlot): string {
    const seat = this.seats.find((s) => s.id === this.you);
    return (seat && skillJa(seat.characterId, seat.weaponId, slot)?.summary) || "";
  }

  /**
   * 自分のビルドを、左上に印で並べる。
   * 武器（下の点は、使える攻撃の数）→ 取って効果が残っているもの、の順。
   */
  private refreshBuild(view: PlayerView): void {
    const seat = this.seats.find((s) => s.id === this.you);
    const items: HTMLElement[] = [];
    if (seat) {
      const weapon = el("div", "build-item weapon");
      weapon.append(spriteImage(weaponSprite(seat.weaponId)));
      const pips = el("span", "build-pips");
      const unlock = this.config?.battle.skillUnlockLevels;
      for (const slot of ["normal", "skill1", "skill2"] as const) {
        const need = slot === "normal" ? 1 : (unlock?.[slot] ?? 1);
        pips.append(el("span", view.me.level >= need ? "on" : ""));
      }
      weapon.append(pips);
      items.push(weapon);
    }
    for (const reward of view.me.build) {
      const item = el("div", "build-item");
      item.append(
        spriteImage(rewardSprite(reward)),
        el("span", "build-badge", `+${reward.amount}`),
      );
      items.push(item);
    }
    items.push(el("span", "tab-key", ja.tabKey));
    this.build.replaceChildren(...items);
  }

  /**
   * 上の HUD の知らせ（中央の画面。外周の画面は、場の上の印で見せる）。
   * 自分のマスにブロックが降ってくるときは、それを急ぎで知らせる。
   * そうでなければ、まだ外周に人がいる間だけ、外周のお片付けが済むまでの残りを出す
   */
  private refreshNotice(view: PlayerView): void {
    let text = "";
    let urgent = false;
    if (this.screen === "center" && view.phase !== "finished") {
      const me = view.players.find((p) => p.id === view.you);
      const under = me?.alive === true && view.drops.some((drop) => sameCell(drop.pos, me.pos));
      if (under) {
        text = ja.notice.shadow;
        urgent = true;
      } else if (
        view.outer.floors.length > 0 &&
        view.outer.clearsIn !== null &&
        // 全員が箱の中に入った後は、もう何も降ってこないので、知らせない
        view.players.some((p) => p.alive && p.place === "outer")
      ) {
        text = ja.notice.tidy(view.outer.clearsIn);
      }
    }
    this.notice.textContent = text;
    this.notice.classList.toggle("urgent", urgent);
  }

  /** 四隅の札を組む（中身は試合の間ずっと同じなので、最初に1回だけ） */
  private buildCards(message: PhaseMessage): void {
    if (this.cardOf.size > 0 || !this.config) return;
    const def = this.myDef(message);
    const rules = { config: this.config, content };
    for (const { key, corner } of CARDS) {
      const card =
        key === "stance"
          ? createKeyCard(
              corner,
              {
                key: ja.keys.stance,
                name: stancesJa[def.stance].name,
                summary: stancesJa[def.stance].summary,
                pattern: stancePattern(def.stance),
                power: 0,
                tags: [],
              },
              () => this.press(key),
            )
          : createKeyCard(
              corner,
              {
                key: ja.keys[key],
                name: this.skillName(key),
                summary: this.skillSummary(key),
                pattern: skillPattern(def.skills[key], rules, def.climb),
                power: def.skills[key].power,
                tags: [
                  ...(def.skills[key].timing === "first" ? [ja.tag.first] : []),
                  ...(def.skills[key].needsCharge ? [ja.tag.needsCharge] : []),
                ],
              },
              () => this.press(key),
            );
      this.cardOf.set(key, card);
      this.cards.append(card.root);
    }
  }

  /** 四隅の札の状態（選べるか、狙っている最中か、選んだか、使えない理由） */
  private refreshCards(message: PhaseMessage): void {
    if (this.screen !== "center") return;
    this.buildCards(message);
    const active = this.choosing !== null;
    const def = this.myDef(message);
    for (const { key } of CARDS) {
      const state: KeyCardState = { active, armed: false, chosen: false, blocked: null };
      if (key === "stance") {
        // 何も選んでいなければ、構えになる
        state.chosen = this.choice === null || this.choice.kind === "stance";
      } else {
        state.armed = this.armed === key;
        state.chosen =
          key === "normal"
            ? this.choice?.kind === "attack"
            : this.choice?.kind === "skill" && this.choice.skill === key;
        if (key !== "normal") {
          const need = this.config?.battle.skillUnlockLevels[key] ?? 1;
          const wait = message.view.me.cooldowns[key];
          const charged = this.shownCharged.get(this.you) === true;
          if (message.view.me.level < need) {
            state.blocked = { kind: "locked", text: ja.card.locked(need) };
          } else if (wait > 0) {
            state.blocked = { kind: "waiting", text: ja.card.waiting(wait) };
          } else if (def.skills[key].needsCharge && !charged) {
            state.blocked = { kind: "uncharged", text: ja.card.uncharged };
          }
        }
      }
      this.cardOf.get(key)?.update(state);
    }
  }

  /** 下の中央の案内を組む: W・A・S・D（いま動かしているもの）、スペース = 決定、X = 戻す */
  private buildGuide(): void {
    const wasd = el("span", "kg-item");
    const keys = el("span", "kg-wasd");
    for (const letter of ja.guide.wasd) keys.append(el("span", "keycap", letter));
    wasd.append(keys, this.guideMode);
    const space = el("span", "kg-item");
    space.append(
      el("span", "keycap wide", ja.guide.space),
      el("span", "kg-label", ja.guide.confirm),
    );
    const undo = this.guideUndo;
    undo.type = "button";
    undo.tabIndex = -1;
    undo.addEventListener("mousedown", (event) => event.preventDefault());
    undo.addEventListener("click", () => this.undo());
    undo.append(el("span", "keycap", ja.guide.x), el("span", "kg-label", ja.guide.undo));
    this.guide.append(wasd, space, undo);
  }

  /** 下の中央の案内: いま W・A・S・D で動かしているもの（移動 / 向き / 場所）。脱落した後は、観戦中と出す */
  private refreshGuide(message: PhaseMessage): void {
    if (this.screen !== "center") return;
    const watching = message.phase !== "finished" && this.shownAlive.get(this.you) !== true;
    this.guide.classList.toggle("watching", watching);
    this.guide.dataset.note = watching ? ja.guide.watching : "";
    this.guide.classList.toggle("idle", this.choosing === null);
    this.guideMode.textContent = ja.guide.mode[this.aimMode(message)];
    this.guideUndo.disabled = this.choosing === null || (this.choice === null && !this.armed);
  }

  private refreshHighlights(): void {
    const board = this.board;
    const current = this.message;
    if (!current || !board) return;
    const highlights: Highlight[] = [];
    // 直前の結果の跡は、次の「動く」まで見せ続ける（「動く」の最中は、いま起きていることを優先）
    if (current.phase !== "action") highlights.push({ kind: "trace", cells: this.traces });
    if (this.flash.length > 0) highlights.push({ kind: "effect", cells: this.flash });

    const message = this.choosing;
    let cursor: Vec | null = null;
    let cursorOk = false;
    if (message) {
      const def = this.myDef(message);
      const armed = this.armed;
      const aim = this.aim;
      cursor = aim;
      if (armed) {
        const targets = this.targetsOf(message, armed);
        highlights.push({ kind: "target", cells: targets });
        if (aim && targets.some((t) => sameCell(t, aim))) {
          cursorOk = true;
          highlights.push({ kind: "effect", cells: this.cellsOf(message, def.skills[armed], aim) });
        }
      } else {
        const cells = this.moveCells(message);
        highlights.push({ kind: "move", cells });
        cursorOk = aim !== null && cells.some((c) => sameCell(c, aim));
      }
      const choice = this.choice;
      if (choice?.kind === "move") highlights.push({ kind: "selected", cells: [choice.to] });
      if (choice?.kind === "attack") {
        highlights.push({
          kind: "effect",
          cells: this.cellsOf(message, def.skills.normal, choice.target),
        });
      }
      if (choice?.kind === "skill") {
        highlights.push({
          kind: "effect",
          cells: this.cellsOf(message, def.skills[choice.skill], choice.target),
        });
      }
    }
    board.setHighlights(highlights);
    board.setCursor(cursor, cursorOk);
    // 向き・場所・移動の表示は、狙いを付け始めたときに変わる
    if (message) this.guideMode.textContent = ja.guide.mode[this.aimMode(message)];
  }

  /** 動物と武器の呼び名 */
  private loadoutName(seat: SeatInfo): string {
    const animal = charactersJa[seat.characterId]?.name ?? seat.characterId;
    const weapon = weaponsJa[seat.weaponId]?.name ?? seat.weaponId;
    return `${animal}・${weapon}`;
  }

  /** 全員の詳細（TAB を押している間だけ出す）。駒、名前、動物と武器、見えていれば体力 */
  private refreshRoster(): void {
    const me = this.message?.view.me;
    this.roster.replaceChildren(
      ...this.seats.map((seat) => {
        const alive = this.shownAlive.get(seat.id) !== false;
        const hp = this.shownHp.get(seat.id) ?? null;
        const place = this.shownPlace.get(seat.id) ?? "center";
        const isYou = seat.id === this.you;
        const row = el("div", `seat${alive ? "" : " out"}${isYou ? " you" : ""}`);
        const piece = el("span", "seat-piece");
        piece.append(pieceEl(seat.characterId, seat.weaponId, this.colorOf(seat.id)));
        const name = el("div", "seat-name", seat.name);
        if (alive && this.shownCharged.get(seat.id)) name.append(el("span", "tag", ja.charged));
        const body = el("div", "seat-body");
        body.append(name, el("div", "seat-char", this.loadoutName(seat)));
        const side = el("div", "seat-side");
        if (!alive) {
          side.append(el("span", "muted", ja.out));
        } else {
          // 見えていない相手は、いる場所だけを出す
          if (hp !== null) {
            const text = isYou && me ? `${hp}/${me.maxHp}` : String(hp);
            side.append(chip("icon.hp", text));
          }
          if (isYou && me) side.append(chip("icon.level", String(me.level)));
          side.append(el("span", "muted", place === "center" ? ja.where.center : ja.where.outer));
        }
        row.append(piece, body, side);
        return row;
      }),
    );
  }

  private mobLabelShown(id: string, hp: number): boolean {
    const info = this.mobInfo.get(id);
    if (!info) return true;
    if (hp < info.maxHp) return true;
    const me = this.myCell;
    if (!me) return false;
    return (
      Math.max(Math.abs(info.pos.x - me.x), Math.abs(info.pos.y - me.y)) <= TIMING.mobLabelNear
    );
  }

  private moveLabels(): void {
    // 箱の中の雑魚: 頭上に、残りの体力を出す
    for (const [id, label] of this.mobLabelOf) {
      if (this.shownMobHp.has(id)) continue;
      label.remove();
      this.mobLabelOf.delete(id);
    }
    for (const [id, hp] of this.shownMobHp) {
      let label = this.mobLabelOf.get(id);
      if (!label) {
        label = el("div", "label mob-label");
        this.mobLabelOf.set(id, label);
        this.labels.append(label);
      }
      // 数字を出すのは、減っている雑魚と、自分の近くの雑魚だけ（盤が数字で埋まらないように）
      const point = this.mobLabelShown(id, hp) ? this.board?.thingPoint(id) : null;
      label.hidden = !point;
      if (!point) continue;
      const text = String(hp);
      if (label.textContent !== text) label.textContent = text;
      label.style.left = `${point.x}px`;
      label.style.top = `${point.y}px`;
    }
    for (const seat of this.seats) {
      const label = this.labelOf.get(seat.id);
      if (!label) continue;
      const point = this.board?.screenPoint(seat.id);
      if (!point) {
        label.hidden = true;
        continue;
      }
      label.hidden = false;
      label.textContent = String(this.shownHp.get(seat.id) ?? "");
      label.classList.toggle("charged", this.shownCharged.get(seat.id) === true);
      label.style.left = `${point.x}px`;
      label.style.top = `${point.y}px`;
    }
  }

  private showResult(view: PlayerView): void {
    const result = view.result;
    if (!result) return;
    const panel = el("div", "result-panel");
    panel.append(el("h2", "", ja.result.title), el("p", "reason", ja.result[result.reason]));
    let rank = 1;
    for (const group of result.ranking) {
      for (const id of group) {
        const seat = this.seats.find((s) => s.id === id);
        const row = el("div", `rank-row${id === this.you ? " you" : ""}`);
        row.append(
          el("span", "rank", ja.result.rank(rank)),
          el("span", "rank-name", seat?.name ?? id),
          el("span", "rank-char", seat ? this.loadoutName(seat) : ""),
        );
        panel.append(row);
      }
      rank += group.length;
    }
    const again = el("button", "primary", this.exitLabel);
    again.type = "button";
    again.addEventListener("click", () => this.onExit());
    const buttons = el("div", "result-buttons");
    buttons.append(again);
    // 対戦の記録は、進行役がブラウザ内にあるとき（ひとりで遊ぶ）だけ取れる
    const record = this.connection.record();
    if (record) {
      const copy = el("button", "secondary", ja.result.copyRecord);
      copy.type = "button";
      copy.addEventListener("click", () => {
        navigator.clipboard
          .writeText(JSON.stringify(record))
          .then(() => {
            copy.textContent = ja.result.copied;
          })
          .catch(() => {
            const box = el("textarea", "record");
            box.value = JSON.stringify(record);
            panel.append(box);
            box.select();
          });
      });
      buttons.append(copy);
    }
    panel.append(buttons, el("p", "seed", ja.result.seed(this.seed)));
    this.overlay.replaceChildren(panel);
    this.overlay.hidden = false;
  }
}

export interface GameScreen {
  receive(message: ServerMessage): void;
  dispose(): void;
}

/** 試合の画面を始める。接続そのものは呼び出し側が持つ */
export function startGame(
  root: HTMLElement,
  connection: Connection,
  exitLabel: string,
  onExit: () => void,
): GameScreen {
  const game = new Game(root, connection, exitLabel, onExit);
  return { receive: (message) => game.receive(message), dispose: () => game.dispose() };
}
