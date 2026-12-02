/** 進行役（時計、選択の収集、core の実行、結果の配信）と、部屋（参加・切断・復帰） */
export const PACKAGE_NAME = "@brawl/room";

export {
  GameRoom,
  type GameRoomIO,
  type GameRoomOptions,
  type GameRoomSnapshot,
} from "./gameRoom.ts";
export type {
  ClientMessage,
  ClockPhase,
  LobbyMember,
  RoomErrorCode,
  SeatInfo,
  ServerMessage,
} from "./protocol.ts";
export { Room, type RoomIO, type RoomOptions, type RoomSnapshot, type Seat } from "./room.ts";
export {
  type BotSeat,
  botChoices,
  createBotRandom,
  createBotRng,
  type MatchRecord,
  RoundSession,
  replay,
  runHeadless,
  type SessionSnapshot,
} from "./session.ts";
