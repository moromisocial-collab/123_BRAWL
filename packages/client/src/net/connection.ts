import { createSimpleBot } from "@brawl/bots";
import { characterOrder, content, namesJa, starterWeapons } from "@brawl/content";
import type { MatchConfig } from "@brawl/core";
import { type ClientMessage, GameRoom, type MatchRecord, type ServerMessage } from "@brawl/room";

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
 * ブラウザ内で部屋を動かす（サーバーなしで遊ぶ用）。
 * 部屋サーバーと同じ部品（GameRoom）なので、ロビーも試合も、つないだときと同じ流れになる。
 * 入るのは自分だけで、空いた席はボットが埋める。
 * seed を渡すと、どの試合もそのシードで始まる（確認用）
 */
export function createLocalConnection(options: {
  config: MatchConfig;
  seed: number | null;
}): Connection {
  let closed = false;
  let room: GameRoom | null = null;
  const timers = new Set<number>();

  const connection: Connection = {
    onMessage: null,
    onStatus: null,
    start: () => {
      if (room || closed) return;
      room = new GameRoom({
        content,
        config: options.config,
        characterOrder,
        starterWeapons,
        createBot: () => createSimpleBot({ config: options.config, content }),
        botName: namesJa.bot,
        defaultName: namesJa.player,
        io: {
          now: () => Date.now(),
          setTimer: (delayMs, callback) => {
            const handle = window.setTimeout(() => {
              timers.delete(handle);
              callback();
            }, delayMs);
            timers.add(handle);
            return () => {
              timers.delete(handle);
              window.clearTimeout(handle);
            };
          },
          send: (_token, message) => {
            const copy = overTheWire(message);
            queueMicrotask(() => {
              if (!closed) connection.onMessage?.(copy);
            });
          },
          // ブラウザの中の部屋は、作り直されない。保存は要らない
          save: () => {},
          randomSeed: () => options.seed ?? Math.floor(Math.random() * 2 ** 31),
        },
      });
      room.connect(YOU);
    },
    send: (message) => room?.receive(YOU, overTheWire(message)),
    close: () => {
      closed = true;
      for (const handle of timers) window.clearTimeout(handle);
      timers.clear();
    },
    now: () => Date.now(),
    record: () => (room?.record ? overTheWire(room.record) : null),
  };
  return connection;
}
