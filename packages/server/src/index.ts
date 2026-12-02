/**
 * 部屋サーバー（Cloudflare Worker と Durable Object）。
 * 部屋の中身（参加・時計・ルール）はすべて @brawl/room と @brawl/core にあり、
 * ここは WebSocket と保存をつなぐだけ。
 */
import { createSimpleBot } from "@brawl/bots";
import { characterOrder, content, namesJa, standardConfig, starterWeapons } from "@brawl/content";
import { GameRoom, type GameRoomSnapshot } from "@brawl/room";
import { type Connection, routePartykitRequest, Server, type WSMessage } from "partyserver";

interface Env {
  BrawlRoom: DurableObjectNamespace<BrawlRoom>;
}

const SNAPSHOT_KEY = "snapshot";
/** 受け取るメッセージの上限（文字数）。選択や名前には十分な大きさ */
const MAX_MESSAGE_LENGTH = 2000;
/** 部屋コードの形。画面側（packages/client）の作り方と合わせる */
const ROOM_CODE = /^[A-Z0-9]{4,8}$/;

/** 1部屋 = この Durable Object 1つ */
export class BrawlRoom extends Server<Env> {
  private room: GameRoom | null = null;

  /** 起動時（作り直された後を含む）に、保存してある状態から部屋を組み立てる */
  override async onStart(): Promise<void> {
    const snapshot = await this.ctx.storage.get<GameRoomSnapshot>(SNAPSHOT_KEY);
    this.room = new GameRoom({
      content,
      config: standardConfig,
      characterOrder,
      starterWeapons,
      createBot: () => createSimpleBot({ config: standardConfig, content }),
      botName: namesJa.bot,
      defaultName: namesJa.player,
      snapshot: snapshot ?? null,
      io: {
        now: () => Date.now(),
        setTimer: (delayMs, callback) => {
          const handle = setTimeout(callback, delayMs);
          return () => clearTimeout(handle);
        },
        send: (token, message) => {
          this.getConnection(token)?.send(JSON.stringify(message));
        },
        save: (next) => {
          this.ctx.waitUntil(this.ctx.storage.put(SNAPSHOT_KEY, next));
        },
        randomSeed: () => crypto.getRandomValues(new Uint32Array(1))[0] ?? 1,
      },
    });
  }

  override onConnect(connection: Connection): void {
    this.room?.connect(connection.id);
  }

  override onMessage(connection: Connection, message: WSMessage): void {
    if (typeof message !== "string" || message.length > MAX_MESSAGE_LENGTH) return;
    let data: unknown;
    try {
      data = JSON.parse(message);
    } catch {
      return;
    }
    this.room?.receive(connection.id, data);
  }

  override onClose(connection: Connection): void {
    this.room?.disconnect(connection.id);
  }

  override onError(connection: Connection): void {
    this.room?.disconnect(connection.id);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const response = await routePartykitRequest(request, env, {
      onBeforeConnect: (_request, lobby) =>
        ROOM_CODE.test(lobby.name) ? undefined : new Response("Bad room code", { status: 400 }),
    });
    return response ?? new Response("Not Found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
