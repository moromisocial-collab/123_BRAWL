import { content, standardConfig, validateContent } from "@brawl/content";
import type { MatchConfig } from "@brawl/core";
import type { ServerMessage } from "@brawl/room";
import { unlockAudio } from "./audio/metronome.ts";
import { type GameScreen, startGame } from "./game/game.ts";
import { ja } from "./i18n/ja.ts";
import { type Connection, createLocalConnection } from "./net/connection.ts";
import { createRemoteConnection, createRoomCode, normalizeRoomCode } from "./net/remote.ts";
import { el } from "./screens/dom.ts";
import { LobbyScreen } from "./screens/lobby.ts";
import { showSizeSheet } from "./screens/sizeSheet.ts";
import { type Loadout, showTitle } from "./screens/title.ts";
import "@fontsource/dotgothic16";
import "./style.css";

type LobbyMessage = Extract<ServerMessage, { type: "lobby" }>;

/** いま遊んでいる1回ぶんのつながり。roomCode が null なら「ひとりで遊ぶ」 */
interface Session {
  connection: Connection;
  roomCode: string | null;
  game: GameScreen | null;
  /** いま表示している試合のシード。別の試合が始まったことを見分ける */
  gameSeed: number | null;
  lobby: LobbyScreen | null;
  lastLobby: LobbyMessage | null;
  nameSent: boolean;
}

const NAME_KEY = "brawl.name";

const app = document.querySelector<HTMLDivElement>("#app");
if (!app) throw new Error("#app が見つかりません");
const root: HTMLDivElement = app;

const offline = el("div", "offline-banner", ja.offline);
offline.hidden = true;
document.body.append(offline);

let session: Session | null = null;

// ブラウザは、利用者が操作するまで音を出せない。最初の操作で音を使えるようにする
window.addEventListener("pointerdown", unlockAudio);
window.addEventListener("keydown", unlockAudio);

/**
 * 開発用に、URL で設定を上書きできる（ひとりで遊ぶときだけ効く）。
 *   ?seed=123      開始位置とボットの乱数を固定する
 *   ?beatMs=1000   1拍の長さ（ミリ秒）
 *   ?rings=0       外周の輪の数（0 なら外周なしで、全員が中央から始まる）
 *   ?level=3       開始時のレベル
 * ほかに、?sheet=weapons で、武器の大きさの見本（絵を作る前に見比べるもの）を出す。
 */
function soloSettings(): { config: MatchConfig; seed: number } {
  const params = new URLSearchParams(window.location.search);
  const config = structuredClone(standardConfig);
  const beatMs = Number(params.get("beatMs"));
  if (Number.isFinite(beatMs) && beatMs >= 100) config.clock.beatMs = beatMs;
  // outer=0（前の名前の rings=0 も同じ）で、外周なし。全員が箱の中（中央）から始まる
  if (params.get("outer") === "0" || params.get("rings") === "0") {
    config.outer.width = 0;
    config.outer.depth = 0;
  }
  // jackpots=数 で、はじめから箱の中に豪華な箱を置く（確認用。標準は 0）
  const jackpots = Number(params.get("jackpots"));
  if (params.has("jackpots") && Number.isInteger(jackpots) && jackpots >= 0) {
    config.center.jackpots = jackpots;
  }
  const level = Number(params.get("level"));
  const maxLevel = config.level.xpToNext.length + 1;
  if (params.has("level") && Number.isInteger(level) && level >= 1 && level <= maxLevel) {
    config.battle.startLevel = level;
  }
  const seedParam = Number(params.get("seed"));
  const seed =
    params.has("seed") && Number.isInteger(seedParam)
      ? seedParam
      : Math.floor(Math.random() * 2 ** 31);
  return { config, seed };
}

/** 部屋コードを URL に出し入れする（招待用。再読み込みしても同じ部屋に戻れる） */
function setRoomInUrl(code: string | null): void {
  const url = new URL(window.location.href);
  if (code) url.searchParams.set("room", code);
  else url.searchParams.delete("room");
  window.history.replaceState(null, "", url);
}

function shareUrl(code: string): string {
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set("room", code);
  return url.toString();
}

function showTitleScreen(notice = ""): void {
  showTitle(
    root,
    {
      onSolo: startSolo,
      onCreateRoom: () => joinRoom(createRoomCode()),
      onJoinRoom: (input) => {
        const code = normalizeRoomCode(input);
        if (code) joinRoom(code);
        return code !== null;
      },
    },
    notice,
  );
}

function endSession(notice = ""): void {
  session?.game?.dispose();
  session?.connection.close();
  session = null;
  offline.hidden = true;
  setRoomInUrl(null);
  showTitleScreen(notice);
}

function begin(connection: Connection, roomCode: string | null): void {
  const current: Session = {
    connection,
    roomCode,
    game: null,
    gameSeed: null,
    lobby: null,
    lastLobby: null,
    nameSent: false,
  };
  session = current;
  connection.onStatus = (online) => {
    if (session === current) offline.hidden = online;
  };
  connection.onMessage = (message) => {
    if (session === current) handle(current, message);
  };
  if (roomCode) {
    const waiting = el("div", "start");
    waiting.append(el("h1", "", ja.title), el("p", "subtitle", ja.connecting));
    root.replaceChildren(waiting);
  }
  connection.start();
}

function startSolo(loadout: Loadout): void {
  const { config, seed } = soloSettings();
  begin(createLocalConnection({ ...loadout, youName: ja.you, config, seed }), null);
}

function joinRoom(code: string): void {
  setRoomInUrl(code);
  begin(createRemoteConnection(code), code);
}

function handle(current: Session, message: ServerMessage): void {
  switch (message.type) {
    case "welcome":
      // 新しい試合が始まった（前の試合の結果を見ている最中でも、新しい画面に切り替える）
      if (current.game && current.gameSeed !== message.seed) {
        current.game.dispose();
        current.game = null;
      }
      if (!current.game) {
        current.lobby = null;
        current.gameSeed = message.seed;
        current.game = startGame(
          root,
          current.connection,
          current.roomCode ? ja.result.toLobby : ja.result.again,
          () => leaveGame(current),
        );
      }
      current.game.receive(message);
      return;
    case "phase":
      current.game?.receive(message);
      return;
    case "lobby":
      current.lastLobby = message;
      if (!current.nameSent) {
        current.nameSent = true;
        const saved = localStorage.getItem(NAME_KEY);
        if (saved) current.connection.send({ type: "profile", name: saved });
      }
      if (!current.game) showLobby(current);
      return;
    case "error":
      endSession(ja.roomError[message.code]);
      return;
    case "pong":
      return;
  }
}

/** 決着の画面から出る。部屋にいるならロビーへ、ひとりならタイトルへ */
function leaveGame(current: Session): void {
  current.game?.dispose();
  current.game = null;
  if (current.roomCode) showLobby(current);
  else endSession();
}

function showLobby(current: Session): void {
  if (!current.roomCode || !current.lastLobby) return;
  const { connection } = current;
  current.lobby ??= new LobbyScreen(root, current.roomCode, shareUrl(current.roomCode), {
    onName: (name) => {
      localStorage.setItem(NAME_KEY, name);
      connection.send({ type: "profile", name });
    },
    onCharacter: (characterId) => connection.send({ type: "profile", characterId }),
    onWeapon: (weaponId) => connection.send({ type: "profile", weaponId }),
    onFillBots: (fillBots) => connection.send({ type: "options", fillBots }),
    onStart: () => connection.send({ type: "start" }),
    onLeave: () => endSession(),
  });
  current.lobby.update(current.lastLobby);
}

const problems = validateContent(content, standardConfig);
if (problems.length > 0) {
  root.replaceChildren(el("pre", "error", `${ja.dataError}\n${problems.join("\n")}`));
} else {
  const params = new URLSearchParams(window.location.search);
  const invited = normalizeRoomCode(params.get("room") ?? "");
  if (params.get("sheet") === "weapons") showSizeSheet(root);
  else if (invited) joinRoom(invited);
  else showTitleScreen();
}
