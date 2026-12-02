import type { ClientMessage, ServerMessage } from "@brawl/room";
import { PartySocket } from "partysocket";
import type { Connection } from "./connection.ts";

/** 部屋サーバー側のクラス名（BrawlRoom）に対応する名前 */
const PARTY = "brawl-room";

/** 部屋コードに使う文字（読み間違えやすい 0 O 1 I は除く）。サーバーの検査と合わせる */
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 5;

/** 時計合わせ: つながった直後に続けて測り、その後はときどき測り直す */
const SYNC = { burst: 5, burstGapMs: 150, everyMs: 20_000 };

export function createRoomCode(): string {
  const values = crypto.getRandomValues(new Uint32Array(CODE_LENGTH));
  return Array.from(values, (v) => CODE_ALPHABET[v % CODE_ALPHABET.length]).join("");
}

/** 入力された部屋コードを整える。形が合わなければ null */
export function normalizeRoomCode(input: string): string | null {
  const code = input.trim().toUpperCase();
  return /^[A-Z0-9]{4,8}$/.test(code) ? code : null;
}

/**
 * 自分の席の合言葉。再接続や再読み込みのときに、同じ席へ戻るために使う。
 * タブごとに別の値にする（同じブラウザの2つのタブで、2人として遊べるように）。
 */
function seatToken(): string {
  const key = "brawl.token";
  let token = sessionStorage.getItem(key);
  if (!token) {
    token = crypto.randomUUID();
    sessionStorage.setItem(key, token);
  }
  return token;
}

/** 部屋サーバーにつなぐ（みんなで遊ぶ用） */
export function createRemoteConnection(roomCode: string): Connection {
  let socket: PartySocket | null = null;
  let offset = 0;
  let bestRoundTrip = Number.POSITIVE_INFINITY;
  let timers: number[] = [];

  const ping = () => socket?.send(JSON.stringify({ type: "ping", t: Date.now() }));

  const connection: Connection = {
    onMessage: null,
    onStatus: null,
    start: () => {
      if (socket) return;
      socket = new PartySocket({
        host: window.location.host,
        party: PARTY,
        room: roomCode,
        id: seatToken(),
      });
      socket.addEventListener("open", () => {
        connection.onStatus?.(true);
        bestRoundTrip = Number.POSITIVE_INFINITY;
        for (let i = 0; i < SYNC.burst; i++) {
          timers.push(window.setTimeout(ping, i * SYNC.burstGapMs));
        }
      });
      socket.addEventListener("close", () => connection.onStatus?.(false));
      socket.addEventListener("message", (event) => {
        if (typeof event.data !== "string") return;
        let message: ServerMessage;
        try {
          message = JSON.parse(event.data) as ServerMessage;
        } catch {
          return;
        }
        if (message.type === "pong") {
          // 往復がいちばん速かった回を信用する（遅れのぶれが小さいため）
          const now = Date.now();
          const roundTrip = now - message.t;
          if (roundTrip <= bestRoundTrip) {
            bestRoundTrip = roundTrip;
            offset = message.serverTime - (message.t + now) / 2;
          }
          return;
        }
        connection.onMessage?.(message);
      });
      timers.push(window.setInterval(ping, SYNC.everyMs));
    },
    send: (message: ClientMessage) => socket?.send(JSON.stringify(message)),
    close: () => {
      for (const timer of timers) {
        window.clearTimeout(timer);
        window.clearInterval(timer);
      }
      timers = [];
      socket?.close();
      socket = null;
    },
    now: () => Date.now() + offset,
    record: () => null,
  };
  return connection;
}
