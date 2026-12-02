import { content, standardConfig, validateContent } from "@brawl/content";
import type { MatchConfig } from "@brawl/core";
import type { ServerMessage } from "@brawl/room";
import { unlockAudio } from "./audio/metronome.ts";
import { type GameScreen, startGame } from "./game/game.ts";
import { ja } from "./i18n/ja.ts";
import { type Connection, createLocalConnection } from "./net/connection.ts";
import { createRemoteConnection, createRoomCode, normalizeRoomCode } from "./net/remote.ts";
import { showBook } from "./screens/book.ts";
import { el } from "./screens/dom.ts";
import { LobbyScreen } from "./screens/lobby.ts";
import { showSizeSheet } from "./screens/sizeSheet.ts";
import { showConnecting, showTitle } from "./screens/title.ts";
import "@fontsource/dotgothic16";
import "./style.css";

type LobbyMessage = Extract<ServerMessage, { type: "lobby" }>;

/** いま入っている部屋とのつながり。roomCode が null なら、ブラウザの中の部屋（サーバーなし） */
interface Session {
  connection: Connection;
  roomCode: string | null;
  /** ロビーのステータスに使う設定（部屋サーバーは、標準の設定で動いている） */
  config: MatchConfig;
  /** 進行役から、何か1つでも届いたか（つながったかどうかの目安） */
  heard: boolean;
  game: GameScreen | null;
  /** いま表示している試合のシード。別の試合が始まったことを見分ける */
  gameSeed: number | null;
  lobby: LobbyScreen | null;
  lastLobby: LobbyMessage | null;
  nameSent: boolean;
}

const NAME_KEY = "brawl.name";

/** 部屋を作ったのに、これだけ待っても返事がなければ、ブラウザの中の部屋に切り替える（ミリ秒） */
const CONNECT_WAIT_MS = 3000;

/** 開発用の URL の指定。1つでも付いていたら、ブラウザの中の部屋を使う */
const DEV_PARAMS = ["seed", "beatMs", "outer", "rings", "level", "jackpots"];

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
 * 開発用に、URL で設定を上書きできる（ブラウザの中の部屋のときだけ効く）。
 *   ?seed=123      開始位置とボットの乱数を固定する
 *   ?beatMs=1000   1拍の長さ（ミリ秒）
 *   ?rings=0       外周の輪の数（0 なら外周なしで、全員が中央から始まる）
 *   ?level=3       開始時のレベル
 * ほかに、?sheet=weapons で、武器の大きさの見本（絵を作る前に見比べるもの）を出す。
 */
function soloSettings(): { config: MatchConfig; seed: number | null } {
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
  // seed を付けたときは、どの試合もそのシードで始まる。付けなければ、試合ごとに変わる
  const seed = params.has("seed") && Number.isInteger(seedParam) ? seedParam : null;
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
      onCreateLobby: createLobby,
      onBook: () => showBook(root, () => showTitleScreen()),
    },
    notice,
  );
}

/** いまの部屋とのつながりを切る（画面は変えない） */
function closeSession(): void {
  session?.game?.dispose();
  session?.lobby?.dispose();
  session?.connection.close();
  session = null;
  offline.hidden = true;
}

function endSession(notice = ""): void {
  closeSession();
  setRoomInUrl(null);
  showTitleScreen(notice);
}

function begin(connection: Connection, roomCode: string | null, config: MatchConfig): Session {
  const current: Session = {
    connection,
    roomCode,
    config,
    heard: false,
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
    if (session !== current) return;
    current.heard = true;
    handle(current, message);
  };
  showConnecting(root);
  connection.start();
  return current;
}

/** ブラウザの中の部屋に入る（サーバーなし。相手はボット） */
function openLocalLobby(): void {
  const { config, seed } = soloSettings();
  setRoomInUrl(null);
  begin(createLocalConnection({ config, seed }), null, config);
}

/** 部屋サーバーの部屋に入る */
function joinRoom(code: string): Session {
  setRoomInUrl(code);
  return begin(createRemoteConnection(code), code, standardConfig);
}

/**
 * 「ロビーをつくる」。新しい部屋を作って入る。
 * 部屋サーバーにつながらないとき（手元で画面だけ動かしているとき）と、
 * 開発用の URL の指定があるときは、ブラウザの中の部屋で同じロビーを出す
 */
function createLobby(): void {
  const params = new URLSearchParams(window.location.search);
  if (DEV_PARAMS.some((name) => params.has(name))) {
    openLocalLobby();
    return;
  }
  const current = joinRoom(createRoomCode());
  const fallBack = (): void => {
    if (session !== current || current.heard) return;
    current.connection.close();
    offline.hidden = true;
    openLocalLobby();
  };
  // つながる前に切れたら、すぐ切り替える。返事がないままでも、少し待って切り替える
  current.connection.onStatus = (online) => {
    if (session !== current) return;
    if (!online && !current.heard) fallBack();
    else offline.hidden = online;
  };
  window.setTimeout(fallBack, CONNECT_WAIT_MS);
}

/**
 * ロビーの「コードで入る」。いまの部屋を出て、フレンドの部屋へ移る。
 * つながらなかったときは、トップへ戻って知らせる
 */
function joinByCode(code: string): void {
  closeSession();
  const current = joinRoom(code);
  window.setTimeout(() => {
    if (session === current && !current.heard) endSession(ja.roomError.unreachable);
  }, CONNECT_WAIT_MS);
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
        current.lobby?.dispose();
        current.lobby = null;
        current.gameSeed = message.seed;
        current.game = startGame(root, current.connection, ja.result.toLobby, () =>
          leaveGame(current),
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

/** 決着の画面から出て、ロビーへ戻る */
function leaveGame(current: Session): void {
  current.game?.dispose();
  current.game = null;
  showLobby(current);
}

function showLobby(current: Session): void {
  if (!current.lastLobby) return;
  const { connection, roomCode } = current;
  current.lobby ??= new LobbyScreen(
    root,
    { roomCode, shareUrl: roomCode ? shareUrl(roomCode) : null, config: current.config },
    {
      onName: (name) => {
        localStorage.setItem(NAME_KEY, name);
        connection.send({ type: "profile", name });
      },
      onCharacter: (characterId) => connection.send({ type: "profile", characterId }),
      onWeapon: (weaponId) => connection.send({ type: "profile", weaponId }),
      onFillBots: (fillBots) => connection.send({ type: "options", fillBots }),
      onStart: () => connection.send({ type: "start" }),
      onLeave: () => endSession(),
      onJoinCode: (input) => {
        const code = normalizeRoomCode(input);
        if (!code) return false;
        // いまいる部屋のコードなら、何もしない
        if (code !== roomCode) joinByCode(code);
        return true;
      },
    },
  );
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
