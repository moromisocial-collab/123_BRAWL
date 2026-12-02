import { characterOrder, charactersJa, content, weaponOrder } from "@brawl/content";
import type { MatchConfig } from "@brawl/core";
import type { LobbyMember, ServerMessage } from "@brawl/room";
import { pieceEl } from "../art/piece.ts";
import { SEAT_COLORS } from "../game/game.ts";
import { ja } from "../i18n/ja.ts";
import { button, el } from "./dom.ts";
import { Ring } from "./ring.ts";
import { Runner } from "./runner.ts";
import { characterStatus, weaponStatus } from "./status.ts";

type LobbyMessage = Extract<ServerMessage, { type: "lobby" }>;

export interface LobbyHandlers {
  onName(name: string): void;
  onCharacter(characterId: string): void;
  onWeapon(weaponId: string): void;
  onFillBots(fillBots: boolean): void;
  onStart(): void;
  onLeave(): void;
  /** フレンドのコードで、別の部屋へ移る。形の合わないコードなら false を返す */
  onJoinCode(code: string): boolean;
}

export interface LobbyOptions {
  /** 招待に使う部屋コード。ブラウザの中の部屋（サーバーなし）なら null */
  roomCode: string | null;
  shareUrl: string | null;
  /** ステータスの図と、ボットで埋める人数に使う設定 */
  config: MatchConfig;
}

/** まだ誰も選んでいないキャラの台座の色 */
const FREE_COLOR = "#b8a888";

const seatColor = (index: number): string => SEAT_COLORS[index % SEAT_COLORS.length] ?? FREE_COLOR;

/** 矢印のボタン（キーの印つき） */
function arrow(className: string, mark: string, key: string, onClick: () => void): HTMLElement {
  const node = button(`roll-arrow ${className}`, "", onClick);
  node.tabIndex = -1;
  node.append(el("span", "roll-mark", mark), el("span", "keycap roll-key", key));
  return node;
}

/**
 * 部屋の待合室（1画面）。進行役から届いた状態をそのまま描き、操作は送るだけ。
 *   上: 参加者、招待コード、カスタム、開始
 *   真ん中: キャラの駒の輪（ドラッグで回す）。左にキャラのステータス
 *   下: 武器のランナー（ドラッグで流す）。右に武器のステータス
 */
export class LobbyScreen {
  private readonly handlers: LobbyHandlers;
  private readonly options: LobbyOptions;
  private readonly screen = el("div", "lobby playroom");
  private readonly members = el("div", "lb-members");
  private readonly name = el("input", "lb-name");
  private readonly go = el("div", "lb-go");
  private readonly customPanel = el("div", "lb-options");
  private readonly joinPanel = el("div", "lb-options lb-join");
  private readonly left = el("aside", "lb-side lb-left");
  private readonly right = el("aside", "lb-side lb-right");
  private readonly ring: Ring;
  private readonly runner: Runner;
  private last: LobbyMessage | null = null;
  /** 進行役が最後に知らせてきた、自分のキャラと武器（変わったときだけ、輪とランナーを合わせる） */
  private serverCharacter = "";
  private serverWeapon = "";
  /** いま描いてある、駒とステータスの中身（同じなら描き直さない） */
  private drawnPieces = "";
  private drawnLeft = "";
  private drawnRight = "";
  private drawnMembers = "";
  private drawnGo = "";
  /** 正面のキャラを自分のキャラにしてほしいと、最後に頼んだときの状況（同じ状況で、くり返し頼まない） */
  private asked = "";

  constructor(root: HTMLElement, options: LobbyOptions, handlers: LobbyHandlers) {
    this.handlers = handlers;
    this.options = options;

    this.ring = new Ring(characterOrder, (id) => this.frontChanged(id));
    this.runner = new Runner(weaponOrder, (id) => this.centerChanged(id));

    // 上の帯: 出る / 参加者 / 招待コード / カスタム / 開始
    const top = el("header", "lb-top");
    this.name.type = "text";
    this.name.maxLength = options.config.lobby.nameMaxLength;
    this.name.setAttribute("aria-label", ja.lobby.name);
    this.name.addEventListener("change", () => handlers.onName(this.name.value));
    this.name.addEventListener("blur", () => {
      if (this.last) this.drawMembers(this.last);
    });
    this.name.addEventListener("keydown", (event) => {
      if (event.key === "Enter") this.name.blur();
    });
    const custom = button("lb-button", ja.lobby.custom, () => {
      this.customPanel.hidden = !this.customPanel.hidden;
    });
    custom.classList.add("lb-custom");
    this.customPanel.hidden = true;
    const customWrap = el("div", "lb-custom-wrap");
    customWrap.append(custom, this.customPanel);
    top.append(
      button("lb-button lb-back", ja.lobby.back, () => handlers.onLeave()),
      this.members,
      this.invite(),
      customWrap,
      this.go,
    );

    // 真ん中: 左のステータス / 輪 / 右のステータス
    const stage = el("div", "lb-stage");
    stage.append(
      this.ring.root,
      arrow("prev", ja.lobby.prev, ja.lobby.keys.ringPrev, () => this.ring.step(-1)),
      arrow("next", ja.lobby.next, ja.lobby.keys.ringNext, () => this.ring.step(1)),
    );
    const middle = el("div", "lb-middle");
    middle.append(this.left, stage, this.right);

    // 下: 武器のランナー
    const bottom = el("div", "lb-bottom");
    bottom.append(
      this.runner.root,
      arrow("prev", ja.lobby.prev, ja.lobby.keys.runnerPrev, () => this.runner.step(-1)),
      arrow("next", ja.lobby.next, ja.lobby.keys.runnerNext, () => this.runner.step(1)),
    );

    this.screen.append(top, middle, bottom);
    this.screen.addEventListener("pointerdown", (event) => {
      // 開いた札（カスタム、コードで入る）は、外を押すと閉じる
      if (!(event.target instanceof Element)) return;
      if (!event.target.closest(".lb-custom-wrap")) this.customPanel.hidden = true;
      if (!event.target.closest(".lb-join-wrap")) this.joinPanel.hidden = true;
    });
    window.addEventListener("keydown", this.onKey);
    root.replaceChildren(this.screen);
  }

  dispose(): void {
    window.removeEventListener("keydown", this.onKey);
    this.ring.dispose();
    this.runner.dispose();
  }

  update(message: LobbyMessage): void {
    const first = this.last === null;
    this.last = message;
    const me = message.members.find((m) => m.id === message.you);
    if (me) {
      // 進行役の側で変わったとき（入った直後、試合から戻った後）だけ、輪とランナーを合わせる
      if (me.characterId !== this.serverCharacter) {
        this.serverCharacter = me.characterId;
        if (!this.ring.dragging) this.ring.show(me.characterId, first);
      }
      if (me.weaponId !== this.serverWeapon) {
        this.serverWeapon = me.weaponId;
        if (!this.runner.dragging) this.runner.show(me.weaponId, first);
      }
      // 入力している最中の名前は、届いた状態で上書きしない
      if (document.activeElement !== this.name) this.name.value = me.name;
    }
    this.claimFront(message);
    this.drawMembers(message);
    this.drawGo(message);
    this.drawCustom(message);
    this.drawPieces();
    this.drawStatus();
  }

  private readonly onKey = (event: KeyboardEvent): void => {
    // 画面が入れ替わった後は、何もしない
    if (!this.screen.isConnected) {
      window.removeEventListener("keydown", this.onKey);
      return;
    }
    if (
      event.target instanceof HTMLInputElement ||
      event.ctrlKey ||
      event.metaKey ||
      event.altKey
    ) {
      return;
    }
    switch (event.code) {
      case "KeyA":
      case "ArrowLeft":
        this.ring.step(-1);
        break;
      case "KeyD":
      case "ArrowRight":
        this.ring.step(1);
        break;
      case "KeyZ":
        this.runner.step(-1);
        break;
      case "KeyC":
        this.runner.step(1);
        break;
      default:
        return;
    }
    event.preventDefault();
  };

  /**
   * 招待コードと、URL を写すボタン、フレンドのコードで入る札。
   * ブラウザの中の部屋なら、コードの代わりに、その印を出す
   */
  private invite(): HTMLElement {
    const box = el("div", "lb-invite");
    const { roomCode, shareUrl } = this.options;
    box.append(el("span", "lb-invite-label", ja.lobby.code));
    if (roomCode && shareUrl) {
      const copy = button("lb-button lb-copy", ja.lobby.copyUrl, () => {
        navigator.clipboard
          .writeText(shareUrl)
          .then(() => {
            copy.textContent = ja.lobby.copied;
          })
          .catch(() => {
            copy.textContent = shareUrl;
          });
      });
      box.append(el("strong", "lb-code", roomCode), copy);
    } else {
      box.classList.add("solo");
      box.title = ja.lobby.soloNote;
      box.append(el("strong", "lb-code", ja.lobby.solo));
    }

    // フレンドのコードを打って、その部屋へ移る
    const code = el("input", "lb-join-input");
    code.type = "text";
    code.maxLength = 8;
    code.placeholder = ja.lobby.codePlaceholder;
    code.setAttribute("aria-label", ja.lobby.codePlaceholder);
    code.autocomplete = "off";
    code.spellcheck = false;
    const warn = el("p", "lb-join-warn");
    const join = (): void => {
      warn.textContent = this.handlers.onJoinCode(code.value) ? "" : ja.lobby.badCode;
    };
    code.addEventListener("keydown", (event) => {
      if (event.key === "Enter") join();
    });
    const row = el("div", "lb-join-row");
    row.append(code, button("lb-button", ja.lobby.join, join));
    this.joinPanel.append(el("h2", "lb-options-title", ja.lobby.joinCode), row, warn);
    this.joinPanel.hidden = true;
    const open = button("lb-button lb-copy", ja.lobby.joinCode, () => {
      this.joinPanel.hidden = !this.joinPanel.hidden;
      if (!this.joinPanel.hidden) code.focus();
    });
    const wrap = el("div", "lb-join-wrap");
    wrap.append(open, this.joinPanel);
    box.append(wrap);
    return box;
  }

  /** ほかの人が使っているキャラ（重複なしの設定のとき、選べない） */
  private ownerOf(characterId: string): LobbyMember | null {
    const message = this.last;
    if (!message) return null;
    return (
      message.members.find((m) => m.id !== message.you && m.characterId === characterId) ?? null
    );
  }

  private blocked(characterId: string): boolean {
    return this.last?.allowDuplicateCharacters === false && this.ownerOf(characterId) !== null;
  }

  /**
   * 正面に回してあるキャラが、後から空いたとき（使っていた人が変えた・出ていった）は、それを自分のキャラにする。
   * 正面の駒と、自分のキャラが食い違ったままにしない
   */
  private claimFront(message: LobbyMessage): void {
    const front = this.ring.frontId;
    if (this.ring.dragging || !front || front === this.serverCharacter || this.blocked(front)) {
      return;
    }
    const situation = JSON.stringify([front, message.members.map((m) => m.characterId)]);
    if (situation === this.asked) return;
    this.asked = situation;
    this.handlers.onCharacter(front);
  }

  /** 輪が止まった: 選べるキャラなら、それを自分のキャラにする */
  private frontChanged(id: string): void {
    if (id && id !== this.serverCharacter && !this.blocked(id)) this.handlers.onCharacter(id);
    this.drawStatus();
  }

  /** ランナーが止まった: 真ん中の武器を、自分の武器にする */
  private centerChanged(id: string): void {
    if (id && id !== this.serverWeapon) this.handlers.onWeapon(id);
    this.drawPieces();
    this.drawStatus();
  }

  /** 上の帯の参加者: 小さな駒、名前（自分は入力欄）、部屋主・切断中の印。空いた席を埋めるボットも並べる */
  private drawMembers(message: LobbyMessage): void {
    const bots = message.fillBots
      ? Math.max(0, this.options.config.lobby.botFillTo - message.members.length)
      : 0;
    const key = JSON.stringify([message.members, message.hostId, message.you, bots]);
    // 名前を打っている最中は、並べ直さない（入力欄が外れてしまうため）。打ち終わったら並べ直す
    if (key === this.drawnMembers || document.activeElement === this.name) return;
    this.drawnMembers = key;
    const chips = message.members.map((member, index) => {
      const mine = member.id === message.you;
      const chipNode = el("div", `lb-member${mine ? " you" : ""}`);
      chipNode.style.setProperty("--seat", seatColor(index));
      const portrait = el("span", "lb-portrait");
      portrait.append(pieceEl(member.characterId, member.weaponId, seatColor(index)));
      chipNode.append(portrait, mine ? this.name : el("span", "lb-member-name", member.name));
      if (member.id === message.hostId) chipNode.append(el("span", "lb-tag", ja.lobby.host));
      if (!member.connected) chipNode.append(el("span", "lb-tag off", ja.lobby.away));
      return chipNode;
    });
    // 空いた席を埋めるボットは、まとめて1つの札で見せる（上の帯を広く使わない）
    if (bots > 0) chips.push(el("div", "lb-member bot", ja.lobby.bots(bots)));
    this.members.replaceChildren(...chips);
  }

  /** 上の帯の右端: 部屋主には開始のボタン、ほかの人には待っている知らせ */
  private drawGo(message: LobbyMessage): void {
    const isHost = message.hostId === message.you;
    const key = JSON.stringify([message.phase, isHost, message.canStart]);
    if (key === this.drawnGo) return;
    this.drawnGo = key;
    if (message.phase === "playing") {
      this.go.replaceChildren(el("span", "lb-wait", ja.lobby.playing));
    } else if (isHost) {
      const start = button("brick-button yellow lb-start", ja.lobby.start, () =>
        this.handlers.onStart(),
      );
      start.disabled = !message.canStart;
      if (!message.canStart) start.title = ja.lobby.needMore;
      this.go.replaceChildren(start);
    } else {
      this.go.replaceChildren(el("span", "lb-wait", ja.lobby.waitHost));
    }
  }

  /** カスタムの札: いま変えられるのは、ボットで埋めるかどうかだけ */
  private drawCustom(message: LobbyMessage): void {
    const isHost = message.hostId === message.you;
    const row = el("label", "lb-option");
    const box = el("input");
    box.type = "checkbox";
    box.checked = message.fillBots;
    box.disabled = !isHost || message.phase === "playing";
    box.addEventListener("change", () => this.handlers.onFillBots(box.checked));
    row.append(box, el("span", "", ja.lobby.fillBots));
    this.customPanel.replaceChildren(el("h2", "lb-options-title", ja.lobby.custom), row);
    if (!isHost) this.customPanel.append(el("p", "lb-options-note", ja.lobby.hostOnly));
    if (!message.canStart) this.customPanel.append(el("p", "lb-options-note", ja.lobby.needMore));
  }

  /** 輪の駒: 自分のキャラは自分の席の色、ほかの人のキャラはその人の色と名前の旗、空きは無地 */
  private drawPieces(): void {
    const message = this.last;
    if (!message) return;
    const weapon = this.runner.centerId || this.serverWeapon;
    const key = JSON.stringify([message.members, message.you, weapon]);
    if (key === this.drawnPieces) return;
    this.drawnPieces = key;
    for (const id of characterOrder) {
      const seat = message.members.findIndex((m) => m.characterId === id && m.id !== message.you);
      const other = seat >= 0 ? message.members[seat] : undefined;
      const mineSeat = message.members.findIndex((m) => m.id === message.you);
      const mine = !other && id === this.serverCharacter;
      if (other) {
        this.ring.setPiece(id, pieceEl(id, other.weaponId, seatColor(seat)), other.name, false);
      } else {
        const color = mine ? seatColor(mineSeat) : FREE_COLOR;
        this.ring.setPiece(id, pieceEl(id, weapon, color), "", mine);
      }
    }
  }

  /** 左右のステータスと、正面の駒の名前の札 */
  private drawStatus(): void {
    const config = this.options.config;
    const front = this.ring.frontId || this.serverCharacter;
    const weapon = this.runner.centerId || this.serverWeapon;
    const owner = this.blocked(front) ? this.ownerOf(front) : null;
    const leftKey = `${front}|${owner?.name ?? ""}`;
    if (leftKey !== this.drawnLeft) {
      this.drawnLeft = leftKey;
      this.left.replaceChildren(characterStatus(front, config));
      const text = charactersJa[front];
      this.ring.plate.classList.toggle("taken", owner !== null);
      this.ring.plate.replaceChildren(
        el("strong", "ring-plate-name", text?.name ?? ""),
        el("span", "ring-plate-note", owner ? ja.lobby.takenBy(owner.name) : (text?.role ?? "")),
      );
    }
    const climb = content.characters[this.serverCharacter]?.climb ?? 0;
    const rightKey = `${weapon}|${climb}`;
    if (rightKey !== this.drawnRight) {
      this.drawnRight = rightKey;
      this.right.replaceChildren(weaponStatus(weapon, config, climb));
    }
  }
}
