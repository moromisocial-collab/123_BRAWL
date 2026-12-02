import { createSimpleBot } from "@brawl/bots";
import { characterOrder, content, namesJa, starterWeapons } from "@brawl/content";
import type { MatchConfig } from "@brawl/core";
import {
  type ClientMessage,
  type MatchRecord,
  Room,
  type Seat,
  type ServerMessage,
} from "@brawl/room";

/**
 * 進行役とのつながり。画面はこれだけを通して「選択を送る → 結果を受け取る」。
 * ひとりで遊ぶときはブラウザ内の進行役、みんなで遊ぶときは部屋サーバーにつなぐ。
 */
export interface Connection {
  onMessage: ((message: ServerMessage) => void) | null;
  /** つながった・切れたを知らせる（切れたときは自動でつなぎ直す） */
  onStatus: ((online: boolean) => void) | null;
  start(): void;
  send(message: ClientMessage): void;
  close(): void;
  /** 進行役の時計での現在時刻（ミリ秒）。カウントの表示に使う */
  now(): number;
  /** 対戦の記録（ブラウザ内の進行役のときだけ取れる） */
  record(): MatchRecord | null;
}

const YOU = "you";

/** 通信をはさんだのと同じように、データを写しにして渡す */
function overTheWire<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/**
 * ブラウザ内で進行役を動かす（ひとりで遊ぶ用）。
 * 相手は、自分が選ばなかった動物のボット（武器は、その動物の最初の武器）
 */
export function createLocalConnection(options: {
  characterId: string;
  weaponId: string;
  youName: string;
  config: MatchConfig;
  seed: number;
}): Connection {
  const brain = createSimpleBot({ config: options.config, content });
  const others = characterOrder.filter((id) => id !== options.characterId);
  const seats: Seat[] = [
    {
      id: YOU,
      characterId: options.characterId,
      weaponId: options.weaponId,
      name: options.youName,
      brain: null,
    },
    ...others.map((characterId, index) => ({
      id: `bot${index + 1}`,
      characterId,
      weaponId: starterWeapons[characterId] ?? options.weaponId,
      name: namesJa.bot(index + 1),
      brain,
    })),
  ];

  let closed = false;
  const connection: Connection = {
    onMessage: null,
    onStatus: null,
    start: () => room.start(),
    send: (message) => room.receive(YOU, overTheWire(message)),
    close: () => {
      closed = true;
      room.stop();
    },
    now: () => Date.now(),
    record: () => overTheWire(room.record),
  };

  const room = new Room({
    rules: { config: options.config, content },
    seats,
    seed: options.seed,
    io: {
      now: () => Date.now(),
      setTimer: (delayMs, callback) => {
        const handle = window.setTimeout(callback, delayMs);
        return () => window.clearTimeout(handle);
      },
      send: (playerId, message) => {
        if (playerId !== YOU) return;
        const copy = overTheWire(message);
        queueMicrotask(() => {
          if (!closed) connection.onMessage?.(copy);
        });
      },
    },
  });

  return connection;
}
