import { characterOrder, charactersJa, weaponOrder, weaponsJa } from "@brawl/content";
import type { ServerMessage } from "@brawl/room";
import { pieceEl } from "../art/piece.ts";
import { ja } from "../i18n/ja.ts";
import { button, el } from "./dom.ts";
import { animalCard, weaponCard } from "./title.ts";

type LobbyMessage = Extract<ServerMessage, { type: "lobby" }>;

export interface LobbyHandlers {
  onName(name: string): void;
  onCharacter(characterId: string): void;
  onWeapon(weaponId: string): void;
  onFillBots(fillBots: boolean): void;
  onStart(): void;
  onLeave(): void;
}

/** 部屋の待合室。進行役から届いた状態をそのまま描き、操作は送るだけ */
export class LobbyScreen {
  private readonly handlers: LobbyHandlers;
  private readonly members = el("div", "members");
  private readonly cards = el("div", "cards");
  private readonly weapons = el("div", "cards");
  private readonly host = el("div", "host-box");
  private readonly name = el("input", "name-input");
  private readonly screen = el("div", "start lobby");

  constructor(root: HTMLElement, roomCode: string, shareUrl: string, handlers: LobbyHandlers) {
    this.handlers = handlers;

    const head = el("div", "lobby-head");
    const code = el("div", "room-code");
    code.append(el("span", "room-code-label", ja.lobby.code), el("strong", "", roomCode));
    const copy = button("secondary", ja.lobby.copyUrl, () => {
      navigator.clipboard
        .writeText(shareUrl)
        .then(() => {
          copy.textContent = ja.lobby.copied;
        })
        .catch(() => {
          copy.textContent = shareUrl;
        });
    });
    head.append(
      code,
      copy,
      button("secondary", ja.lobby.leave, () => handlers.onLeave()),
    );

    const you = el("section", "panel");
    you.append(el("h2", "", ja.lobby.you));
    const nameRow = el("label", "name-row");
    this.name.type = "text";
    this.name.maxLength = 12;
    this.name.addEventListener("change", () => handlers.onName(this.name.value));
    nameRow.append(el("span", "", ja.lobby.name), this.name);
    you.append(
      nameRow,
      el("h3", "pick-title", ja.pick.animal),
      el("p", "panel-note", ja.lobby.pickCharacter),
      this.cards,
      el("h3", "pick-title", ja.pick.weapon),
      el("p", "panel-note", ja.lobby.pickWeapon),
      this.weapons,
    );

    const people = el("section", "panel");
    people.append(el("h2", "", ja.lobby.members), this.members, this.host);

    this.screen.append(el("h1", "", ja.title), head, people, you);
    root.replaceChildren(this.screen);
  }

  update(message: LobbyMessage): void {
    const me = message.members.find((m) => m.id === message.you);
    const isHost = message.hostId === message.you;

    this.members.replaceChildren(
      ...message.members.map((member) => {
        const row = el("div", `member${member.id === message.you ? " you" : ""}`);
        const portrait = el("span", "lobby-piece");
        portrait.append(pieceEl(member.characterId, member.weaponId, ja.previewColor));
        const body = el("div", "member-body");
        const animal = charactersJa[member.characterId]?.name ?? "";
        const weapon = weaponsJa[member.weaponId]?.name ?? "";
        body.append(
          el("div", "member-name", member.name),
          el("div", "member-char", `${animal}・${weapon}`),
        );
        row.append(portrait, body);
        if (member.id === message.hostId) row.append(el("span", "tag", ja.lobby.host));
        if (!member.connected) row.append(el("span", "tag off", ja.lobby.away));
        return row;
      }),
    );

    // 入力している最中の名前は、届いた状態で上書きしない
    if (me && document.activeElement !== this.name) this.name.value = me.name;

    const taken = new Set(
      message.members.filter((m) => m.id !== message.you).map((m) => m.characterId),
    );
    this.cards.replaceChildren(
      ...characterOrder.map((id) => {
        const card = animalCard(id, () => this.handlers.onCharacter(id));
        const blocked = !message.allowDuplicateCharacters && taken.has(id);
        card.disabled = blocked;
        card.classList.toggle("picked", me?.characterId === id);
        card.classList.toggle("blocked", blocked);
        return card;
      }),
    );

    this.weapons.replaceChildren(
      ...weaponOrder.map((id) => {
        const card = weaponCard(id, () => this.handlers.onWeapon(id));
        card.classList.toggle("picked", me?.weaponId === id);
        return card;
      }),
    );

    this.host.replaceChildren();
    if (message.phase === "playing") {
      this.host.append(el("p", "panel-note", ja.lobby.playing));
    } else if (isHost) {
      const fill = el("label", "fill-row");
      const box = el("input");
      box.type = "checkbox";
      box.checked = message.fillBots;
      box.addEventListener("change", () => this.handlers.onFillBots(box.checked));
      fill.append(box, el("span", "", ja.lobby.fillBots));
      const start = button("primary big", ja.lobby.start, () => this.handlers.onStart());
      start.disabled = !message.canStart;
      this.host.append(fill, start);
      if (!message.canStart) this.host.append(el("p", "panel-note", ja.lobby.needMore));
    } else {
      this.host.append(el("p", "panel-note", ja.lobby.waitHost));
    }
  }
}
