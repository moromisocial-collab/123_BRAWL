import type { Choice, GameEvent, MatchConfig, PlayerId, PlayerView } from "@brawl/core";

/**
 * 時計の段階。watch → choose → action の順にくり返す。
 * watch = 結果を見る（動く小節の後半。選べない）
 * choose = 考えて選ぶ（選ぶ小節の、考える拍 + 数える拍）
 * action = 「ドン」の拍（選ぶ小節の最後。始まった瞬間に締め切って解決する）+ 動く拍（動く小節の前半）
 * finished = 決着後
 */
export type ClockPhase = "watch" | "choose" | "action" | "finished";

export interface SeatInfo {
  id: PlayerId;
  characterId: string;
  weaponId: string;
  name: string;
  isBot: boolean;
}

/** ロビーにいる人 */
export interface LobbyMember {
  id: PlayerId;
  name: string;
  characterId: string;
  weaponId: string;
  connected: boolean;
}

export type RoomErrorCode =
  /** 試合中の部屋には途中参加できない */
  | "inGame"
  /** 満員、または選べるキャラが残っていない */
  | "full";

/** 進行役 → 各プレイヤー */
export type ServerMessage =
  /** 試合開始時（と再接続時）に送る。設定は全員に同じものを配る */
  | { type: "welcome"; you: PlayerId; seats: SeatInfo[]; config: MatchConfig; seed: number }
  /**
   * 段階が変わるたびに送る。events は直前の解決で起きたことのうち、その人に見せてよいもの（action のときに入る）。
   * action の events は、「ドン」の拍が終わってから（動く拍の頭から）再生する
   */
  | {
      type: "phase";
      phase: ClockPhase;
      /** 何サイクル目か（0始まり） */
      cycle: number;
      startsAt: number;
      endsAt: number;
      view: PlayerView;
      events: GameEvent[];
    }
  /** ロビーの状態が変わるたびに全員へ送る */
  | {
      type: "lobby";
      you: PlayerId;
      hostId: PlayerId;
      /** 部屋がいま何をしているか */
      phase: "lobby" | "playing";
      members: LobbyMember[];
      fillBots: boolean;
      /** 開始の条件（合計2人以上）を満たしているか */
      canStart: boolean;
      allowDuplicateCharacters: boolean;
    }
  | { type: "error"; code: RoomErrorCode }
  /** 時計合わせの返事。t は届いた ping の値そのまま */
  | { type: "pong"; t: number; serverTime: number };

/** 各プレイヤー → 進行役 */
export type ClientMessage =
  /**
   * そのサイクルに選ぶもの（中央の行動、外周の行き先やカード）。
   * 締め切りまで何度でも送り直せる（最後のものが採用される）。null は取り消し（選んでいない状態に戻す）
   */
  | { type: "choice"; cycle: number; choice: Choice | null }
  /** 名前・動物・武器を決める（ロビーでのみ）。武器は誰とでも重複してよい */
  | { type: "profile"; name?: string; characterId?: string; weaponId?: string }
  /** 部屋主だけが送れる */
  | { type: "options"; fillBots: boolean }
  | { type: "start" }
  /** 時計合わせ */
  | { type: "ping"; t: number };
