/**
 * core の型。すべて「素のデータ」（クラスや関数を含まない）にして、
 * そのまま保存・送信できるようにする。
 */

export type PlayerId = string;

/** 升目の座標。x は左→右、y は奥（画面の上・高所）→手前。 */
export interface Vec {
  x: number;
  y: number;
}

// ───────── 設定（ロビーで変えられる値） ─────────

/**
 * 時計。8拍子で、2小節が1サイクル。
 *   選ぶ小節 = 考える + 数える + ドン（標準 4 + 3 + 1）
 *   動く小節 = 動く + 見る（標準 4 + 4）
 * 選ぶ → 動く → 見る → 選ぶ … とくり返す。
 */
export interface ClockConfig {
  /** 1拍の長さ（ミリ秒） */
  beatMs: number;
  /** 考えて選ぶ拍 */
  thinkBeats: number;
  /** 「1・2・3」と数える拍。まだ選び直せる */
  countBeats: number;
  /** 「ドン」の拍。この拍の頭で選択を締め切る。盤面はまだ動かない */
  lockBeats: number;
  /** 全員の行動が起きる拍。解決の段（構え・先制・移動・攻撃）を、この拍の中に順に見せる */
  actionBeats: number;
  /** 結果を見る拍。まだ選べない */
  watchBeats: number;
  /** 選択の締め切りを過ぎても受け付ける猶予（ミリ秒）。通信の遅れで選択が落ちないようにする */
  graceMs: number;
}

export interface BattleConfig {
  /** 段階1では全員このレベルで始める */
  startLevel: number;
  /** 技が解放されるレベル */
  skillUnlockLevels: { skill1: number; skill2: number };
  /** 防御中に受けるダメージの割合（%）。端数は切り上げ */
  guardDamagePercent: number;
  /** 高い側から低い側へ撃つときの射程の上乗せ（直線・山なり） */
  highGroundRangeBonus: number;
  /** 押す・引き寄せるで登らせられる段差 */
  forcedMoveMaxClimb: number;
  /** このサイクル数でラウンドを打ち切る。0 なら打ち切らない */
  maxCycles: number;
}

/** お片付けの速さ */
export interface TidyConfig {
  /** 最初のサイクルの終わりに予告する床の数 */
  first: number;
  /** 1サイクルごとに、予告する数が増える量 */
  growth: number;
  /** このサイクルの終わりに、残りの床をすべて片付ける。0 なら、数だけで進める */
  lastCycle: number;
}

/** 外周（散らかったおもちゃの場。床が升目に並び、真ん中にお片付け箱がある） */
export interface OuterConfig {
  /** 場の広さ（マス）。どちらかが 0 なら外周なし（全員が箱の中から始まる） */
  width: number;
  depth: number;
  /** お片付け箱の広さ（マス）。場の真ん中に置く。そこに床はない */
  boxWidth: number;
  boxDepth: number;
  /** 床の種類の割合（重み）。床の枚数を、この比で割り振る */
  floorWeights: Record<"mob" | "box" | "heal", number>;
  /** 豪華な箱の数（場全体） */
  jackpots: number;
  /** 雑魚の強さの出やすさ。箱のすぐそばと、いちばん遠い所での重み（間は直線でつなぐ） */
  mobWeights: { near: Record<MobTier, number>; far: Record<MobTier, number> };
  /** 同じ床に同時に入ったときに、互いが失う体力 */
  clashDamage: number;
  /** 回復の床の回復量 */
  healAmount: number;
  /** 箱と豪華な箱を開けたときに提示する数 */
  offerCount: number;
  tidy: TidyConfig;
  /**
   * 箱へ入るとき（飛び込む・放り込まれる）に失う体力。
   * 箱までのマスの数が freeSteps 以下なら 0。そこから stepsPerDamage マス遠ざかるごとに 1
   */
  throwIn: { freeSteps: number; stepsPerDamage: number };
}

/** 中央（お片付け箱の中）。外周で片付けられた床のブロックと中身が、降ってくる */
export interface CenterConfig {
  /** 降ってきたブロックで積み上がる高さの上限。上限のマスにさらに落ちると、乗れないマスになる */
  maxHeight: number;
  /** 降ってきたブロックが人に当たったときに失う体力 */
  blockDamage: number;
  /** 最初から箱の中に置いてある、豪華な箱の数 */
  jackpots: number;
  /**
   * 残っている全員が箱の中に入った後、手前を除く3辺（左・右・奥）から、箱が埋まっていく。
   * 内側の広さが、この横幅・奥行きより小さくなる所までは進まない
   */
  fill: { minWidth: number; minDepth: number };
}

export interface LevelConfig {
  /** 次のレベルに必要な経験値。先頭がレベル1→2。「長さ + 1」が最大レベル */
  xpToNext: number[];
}

export interface LobbyConfig {
  maxPlayers: number;
  /** 同じキャラを複数人が選べるか */
  allowDuplicateCharacters: boolean;
  /** 「ボットで埋める」が有効なとき、この人数になるまでボットを足す */
  botFillTo: number;
  nameMaxLength: number;
}

export interface MatchConfig {
  clock: ClockConfig;
  battle: BattleConfig;
  outer: OuterConfig;
  center: CenterConfig;
  level: LevelConfig;
  lobby: LobbyConfig;
  mapId: string;
}

// ───────── コンテンツ（キャラ・技・マップのデータ） ─────────

export interface CellDef {
  height: number;
  obstacle: boolean;
}

/**
 * 盤の上に置く、高低差を作るもの（積み木など）。
 * heights は行優先（dy * width + dx）で、置いたマスの高さをその分だけ上げる。0 のマスには何も置かない
 */
export interface MapObjectDef {
  id: string;
  width: number;
  depth: number;
  heights: number[];
  /** 乗れないもの（障害物）か */
  obstacle: boolean;
}

/** 平らな盤に、高低差を作るものをランダムに並べる決まり */
export interface ScatterDef {
  /** 置くものの候補。同じものを複数書くと、そのぶん選ばれやすい */
  objects: string[];
  /** 置く数（置ける場所がなくなったら、その分は置かない） */
  count: number;
  /** 盤の縁から空けるマス数 */
  margin: number;
  /** もの同士の間に空けるマス数 */
  gap: number;
}

export interface CenterMapDef {
  id: string;
  width: number;
  /** 奥行き（y 方向のマス数） */
  depth: number;
  /** 行優先（y * width + x） */
  cells: CellDef[];
  /** 開始位置の候補。先頭から人数ぶんを使う（外周なしで始めるときだけ使う） */
  startSpots: Vec[];
  /** 試合のたびに、高低差を作るものをランダムに並べる決まり。なければ、cells のまま使う */
  scatter?: ScatterDef | null;
}

// ───────── 外周のデータ ─────────

export type MobTier = "weak" | "mid" | "strong";

/**
 * 雑魚。外周では、戦うと必ず勝ち、体力（damage）を失って経験値を得る。
 * 箱の中に降ってきた雑魚は、体力（hp）を持ち、攻撃して倒すと経験値を得る
 */
export interface MobDef {
  damage: number;
  xp: number;
  hp: number;
}

/**
 * 仮の報酬（カードが入るまでの代わり）。
 * xp = 経験値 / heal = 体力の回復 / maxHp = 最大体力（いまの体力も同じだけ増える）
 */
export type RewardDef =
  | { kind: "xp"; amount: number }
  | { kind: "heal"; amount: number }
  | { kind: "maxHp"; amount: number };

/**
 * 床の種類（乗っている物）。empty = 何もない / mob = モンスター（雑魚）/
 * box = 箱（3つから1つ選ぶ）/ heal = 回復 / jackpot = 豪華な箱（良い物が出やすい。3つから1つ選ぶ）
 */
export type FloorKind = "empty" | "mob" | "box" | "heal" | "jackpot";

/** 外周の床の位置（升目）。x は左→右、y は奥→手前 */
export interface FloorRef {
  x: number;
  y: number;
}

/** 床の、お片付けの状態。standing = ある / warned = 予告された（次のサイクルの終わりに片付けられる）/ gone = 片付けられた */
export type TidyState = "standing" | "warned" | "gone";

export interface FloorState {
  kind: FloorKind;
  /** 雑魚の強さ（雑魚の床だけ） */
  tier: MobTier | null;
  /** 出来事がもう起きた（誰かが取った）か */
  taken: boolean;
  tidy: TidyState;
}

/** お片付け箱の場所（床のない所）。左上のマスと広さ */
export interface BoxRect {
  x: number;
  y: number;
  width: number;
  depth: number;
}

export interface OuterState {
  width: number;
  depth: number;
  box: BoxRect;
  /** y * width + x の順。箱のマスは、最初から gone にしてある */
  floors: FloorState[];
  /** 床がすべて片付けられたサイクル（終わったサイクルの数）。まだ残っていれば null。外周なしなら 0 */
  clearedAt: number | null;
}

// ───────── 箱の中（中央）に降ってくる物 ─────────

/** 箱の中に置いてある物の種類（乗ると拾える） */
export type ItemKind = "box" | "heal" | "jackpot";

/** 箱の中に置いてある物 */
export interface CenterItem {
  pos: Vec;
  kind: ItemKind;
}

/** 箱の中の雑魚。動かず、攻撃もしない。攻撃して体力を0にすると倒せる */
export interface CenterMob {
  id: string;
  pos: Vec;
  tier: MobTier;
  hp: number;
  maxHp: number;
}

/**
 * 降ってくる予定のブロック（影）。次のサイクルの終わりに、pos へ落ちる。
 * from は、もとの外周の床（床に残っていた中身も、一緒に降ってくる）。
 * 箱を埋めていくブロック（全員が箱の中に入った後に、3辺から積もるもの）は null
 */
export interface DropState {
  pos: Vec;
  from: FloorRef | null;
}

/** 落ちてきたブロック1つぶんの結果 */
export interface LandedBlock {
  pos: Vec;
  from: FloorRef | null;
  /** 落ちた後の、そのマスの高さと、乗れないマスになったか */
  height: number;
  obstacle: boolean;
  /** 一緒に降ってきて、そのマスに置かれた物と雑魚 */
  item: ItemKind | null;
  mob: CenterMob | null;
}

export type MoveShape = "orthogonal" | "diagonal";
export type Trajectory = "melee" | "straight" | "arc";

/**
 * 攻撃が当たる形。
 * single = 狙ったマス / sweep = 狙ったマスとその左右（薙ぎ払い）/ line = 一列 /
 * blast = 狙ったマスと上下左右 / square = 狙ったマスを中心に3×3 / around = 自分の周囲 /
 * self = 自分だけ（狙うマスは要らない。相手には当たらない）
 */
export type Area = "single" | "sweep" | "line" | "blast" | "square" | "around" | "self";

/**
 * 「動く」拍の中の、どの段で解決するか（優先度）。
 * first = 先制。相手の移動より先 / move = 移動と同時（突進）/ attack = 移動の後（ふつうの攻撃）
 */
export type Timing = "first" | "move" | "attack";

/** 技の追加効果の部品 */
export type EffectDef =
  /** 自分が対象マスへ向かって直進する。キャラにぶつかると止まり、威力ぶんのダメージ */
  | { kind: "dash" }
  /** 射線上の最初のキャラを、自分の隣まで引き寄せる。引き寄せられた人は、そのサイクルの移動ができない */
  | { kind: "pull" }
  /**
   * 押す。dash と組み合わせると、ぶつかった相手を進行方向へ押す。
   * 範囲 around と組み合わせると、当たった相手を自分から遠ざかる向きへ押す
   */
  | { kind: "push"; distance: number }
  /** 足止め。当たった相手は、そのサイクルの移動ができない */
  | { kind: "root" }
  /** 技を出すときに、自分の体力を払う。体力は1より下がらない（払えるぶんだけ払う） */
  | { kind: "selfCost"; amount: number }
  /** 自分の体力を回復する（最大体力まで）。その段の攻撃を受けた後に効く。倒れていたら効かない */
  | { kind: "heal"; amount: number };

export interface SkillDef {
  id: string;
  power: number;
  minRange: number;
  maxRange: number;
  trajectory: Trajectory;
  /** 近接で届く高低差 */
  heightReach: number;
  area: Area;
  timing: Timing;
  /** 溜め状態のときだけ使える技か。使うと溜めを使い切る */
  needsCharge: boolean;
  /** 再使用待ち（サイクル数）。通常攻撃と、溜めが要る技は 0 */
  cooldown: number;
  effects: EffectDef[];
}

/** キャラのパッシブの部品 */
export type PassiveDef =
  /** 周囲のマスに入った敵は、そこで移動が止まる（通り抜け不可） */
  | { kind: "blockZone"; range: number }
  /** 体力が最大の hpPercent（%）以下のとき、与えるダメージに bonus を足す */
  | { kind: "rage"; hpPercent: number; bonus: number }
  /** 構えを選んだサイクルに、体力を amount 回復する（最大体力まで） */
  | { kind: "stanceHeal"; amount: number }
  /** サイクルの終わりに、range マス以内にいる相手が体力を amount 失う。攻撃ではないので、防御では減らず、溜めも解けない */
  | { kind: "aura"; range: number; amount: number }
  /** カードのフロアで提示されるものが、extra だけ多い */
  | { kind: "extraOffer"; extra: number };

/** 構え。guard = 防御（そのサイクルのダメージを減らす）/ charge = 溜める（溜め状態になる） */
export type Stance = "guard" | "charge";

export type SkillSlot = "normal" | "skill1" | "skill2";

/** キャラ（動物×ジョブ）。基礎ステータスと、パッシブと、技2（ジョブの技）を持つ */
export interface AnimalDef {
  id: string;
  hp: number;
  weight: number;
  move: number;
  moveShape: MoveShape;
  climb: number;
  vision: number;
  /** レベルが1上がるごとに増える最大体力 */
  hpPerLevel: number;
  passive: PassiveDef | null;
  /** 技2（ジョブの技）。どの武器を持っても出せるよう、溜めが要らない技にする */
  skill2: SkillDef;
}

/** 武器。構えと、通常攻撃・技1（武器の技）を持つ。ロビーでキャラと自由に組み合わせる */
export interface WeaponDef {
  id: string;
  stance: Stance;
  skills: Record<"normal" | "skill1", SkillDef>;
}

/** キャラと武器を合わせた、1人ぶんの性能。通常攻撃と技1は武器、技2はキャラのもの */
export interface CharacterDef extends Omit<AnimalDef, "skill2"> {
  weaponId: string;
  stance: Stance;
  skills: Record<SkillSlot, SkillDef>;
}

export interface ContentDb {
  /** 動物（キャラ）。キーは characterId */
  characters: Record<string, AnimalDef>;
  weapons: Record<string, WeaponDef>;
  maps: Record<string, CenterMapDef>;
  /** 盤の上にランダムに並べるもの。使わなければ省略できる */
  mapObjects?: Record<string, MapObjectDef>;
  mobs: Record<MobTier, MobDef>;
  /** 仮の報酬。common はカードのフロアと箱、rare はレアドロップ */
  rewards: { common: RewardDef[]; rare: RewardDef[] };
}

/** ルール計算に渡す「設定 + コンテンツ」 */
export interface Rules {
  config: MatchConfig;
  content: ContentDb;
}

// ───────── 状態 ─────────

export type Place = "outer" | "center";

export interface PlayerState {
  id: PlayerId;
  /** 動物 */
  characterId: string;
  weaponId: string;
  /** 席順。同じ重さのときの処理順にだけ使う */
  seat: number;
  /** いる場所。outer = 外周 / center = 中央マップ */
  place: Place;
  /** 中央での位置（place が center のときだけ意味がある） */
  pos: Vec;
  /** 外周での位置（place が outer のときだけ意味がある）。まだどの床にも入っていなければ null（最初の1手で選ぶ） */
  floor: FloorRef | null;
  /** 箱を開けて提示されていて、次のサイクルに選ぶもの */
  offer: RewardDef[] | null;
  hp: number;
  maxHp: number;
  level: number;
  /** いまのレベルになってから貯めた経験値 */
  xp: number;
  alive: boolean;
  /** 溜め状態か。攻撃を受けると解ける */
  charged: boolean;
  /** 残りの再使用待ち（サイクル数）。0 なら使える */
  cooldowns: { skill1: number; skill2: number };
  /** このラウンドに取って、効果が残り続けているもの（取った順）。画面の「ビルド」に並べる */
  build: RewardDef[];
}

export type EndReason = "lastStanding" | "timeLimit";

export interface RoundResult {
  reason: EndReason;
  /** 1位から順。同じ配列に入っている人は同順位 */
  ranking: PlayerId[][];
}

/** choose = 次のサイクルの行動を待っている */
export type RoundPhase = "choose" | "finished";

export interface RoundState {
  /** 終わったサイクルの数 */
  cycle: number;
  phase: RoundPhase;
  /** 箱の中の地形。降ってきたブロックで、高さが変わっていく */
  map: CenterMapDef;
  /** 箱の中に置いてある物（乗ると拾える） */
  items: CenterItem[];
  /** 箱の中の雑魚 */
  mobs: CenterMob[];
  /** 次のサイクルの終わりに降ってくるブロック（影） */
  drops: DropState[];
  outer: OuterState;
  players: PlayerState[];
  /** 脱落した順。同時に脱落した人は同じ配列 */
  eliminations: PlayerId[][];
  result: RoundResult | null;
}

// ───────── 選択 ─────────

/** 1サイクルに選ぶ、1つの行動 */
export type ActionChoice =
  | { kind: "move"; to: Vec }
  /** 通常攻撃。狙うマスが要らない形（周囲）なら target は null */
  | { kind: "attack"; target: Vec | null }
  /** 構え（キャラごとに、防御か溜める） */
  | { kind: "stance" }
  | { kind: "skill"; skill: "skill1" | "skill2"; target: Vec | null };

/**
 * 外周で1サイクルに選ぶもの。
 * go = 床へ入る（最初の1手はどの床でも。その後は上下左右の隣）/ stay = とどまる /
 * enter = お片付け箱へ飛び込む / pick = 提示されたものから1つ取る
 */
export type OuterChoice =
  | { kind: "go"; x: number; y: number }
  | { kind: "stay" }
  | { kind: "enter" }
  | { kind: "pick"; index: number };

/** 1サイクルに選ぶもの。中央にいる人は行動、外周にいる人は行き先かカード */
export type Choice = ActionChoice | OuterChoice;

export type Choices<T> = Partial<Record<PlayerId, T>>;

// ───────── 結果イベント ─────────

/**
 * 「動く」拍の中の段。この順に解決する。
 * 中央: 0 = 構え / 1 = 先制の技 / 2 = 移動 / 3 = 攻撃
 * 外周: 0 = 進む / 1 = 鉢合わせ / 2 = 出来事 / 3 = 成果（経験値、レベル、お片付け）
 */
export type Stage = 0 | 1 | 2 | 3;

export type DisplaceCause = "dash" | "push" | "pull";

export type GameEvent =
  /** 移動: 1歩進んだ。step は何歩目か（0始まり） */
  | { type: "moved"; player: PlayerId; from: Vec; to: Vec; stage: Stage; step: number }
  /** 移動: 進めずに止まった。by は立ちふさがった相手（取り合いに負けた場合は null。雑魚なら、雑魚の id） */
  | {
      type: "blocked";
      player: PlayerId;
      at: Vec;
      wanted: Vec;
      by: PlayerId | null;
      stage: Stage;
      step: number;
    }
  /** 移動: 通り抜け不可エリアに入って止まった */
  | { type: "zoneStopped"; player: PlayerId; at: Vec; stage: Stage; step: number }
  /** 防御している */
  | { type: "guard"; player: PlayerId; stage: Stage }
  /** 溜めた */
  | { type: "charge"; player: PlayerId; stage: Stage }
  /** 攻撃を受けて、溜めが解けた */
  | { type: "chargeLost"; player: PlayerId; stage: Stage }
  /** 引き寄せ・足止めを受けて、このサイクルの移動ができなくなった */
  | { type: "rooted"; player: PlayerId; by: PlayerId; stage: Stage }
  /** 技を出した。cells は効果が及んだマス。hit が false なら空振り */
  | {
      type: "action";
      player: PlayerId;
      action: SkillSlot;
      target: Vec | null;
      cells: Vec[];
      hit: boolean;
      stage: Stage;
    }
  | {
      type: "displaced";
      player: PlayerId;
      from: Vec;
      to: Vec;
      cause: DisplaceCause;
      by: PlayerId;
      stage: Stage;
      /** 同じ段の中での順番 */
      step: number;
    }
  | {
      type: "damage";
      player: PlayerId;
      by: PlayerId;
      amount: number;
      hpAfter: number;
      guarded: boolean;
      stage: Stage;
    }
  /** 体力が回復した（技かパッシブ）。amount は実際に増えた量 */
  | { type: "healed"; player: PlayerId; amount: number; hpAfter: number; stage: Stage }
  | { type: "eliminated"; player: PlayerId; by: PlayerId[]; stage: Stage }
  /** 箱の中の雑魚に、攻撃が当たった */
  | { type: "mobHit"; mob: string; by: PlayerId; amount: number; hpAfter: number; stage: Stage }
  /** 箱の中の雑魚を倒した。by は、とどめを当てた人（同じ段に重なれば複数） */
  | { type: "mobDefeated"; mob: string; by: PlayerId[]; stage: Stage }
  /** 箱の中に置いてあった物を拾った（何を得たかは、本人にだけ rewarded・healed で届く） */
  | { type: "pickedUp"; player: PlayerId; pos: Vec; kind: ItemKind; stage: Stage }
  /** 次のサイクルの終わりに降ってくるブロックが決まった（影が出る） */
  | { type: "dropsWarned"; drops: DropState[]; stage: Stage }
  /** ブロックが降ってきた */
  | { type: "blocksLanded"; blocks: LandedBlock[]; stage: Stage }
  /**
   * 降ってきたブロックに当たって体力を失い、隣のマスへ押し出された。
   * 押し出される先がなければ、to は from と同じ（その場で、ブロックの上に乗る）
   */
  | {
      type: "crushed";
      player: PlayerId;
      from: Vec;
      to: Vec;
      amount: number;
      hpAfter: number;
      stage: Stage;
    }
  // ── 外周（本人にだけ配る） ──
  /** 床へ入った。floor は、入った時点の床の中身。from が null なら、最初の1手 */
  | {
      type: "floorEntered";
      player: PlayerId;
      from: FloorRef | null;
      to: FloorRef;
      floor: FloorState;
      stage: Stage;
    }
  /** お片付け箱へ飛び込んだ（箱の中に現れるのは centerEntered） */
  | { type: "jumpedIn"; player: PlayerId; from: FloorRef; stage: Stage }
  /** 同じフロアに同時に入った。won は、出来事を得られるか */
  | {
      type: "clashed";
      player: PlayerId;
      with: PlayerId[];
      amount: number;
      hpAfter: number;
      won: boolean;
      stage: Stage;
    }
  | {
      type: "mobFought";
      player: PlayerId;
      tier: MobTier;
      amount: number;
      hpAfter: number;
      stage: Stage;
    }
  /** 箱（または豪華な箱）を開けて、選べるものが出た（選ぶのは次のサイクル） */
  | { type: "offered"; player: PlayerId; options: RewardDef[]; stage: Stage }
  /** 提示されたものを選ばなかった（時間切れ） */
  | { type: "passed"; player: PlayerId; stage: Stage }
  /** 報酬を得た。source は出どころ（heal = 回復の床 / card = 箱を開けて選んだもの、または、箱の中で拾った箱から出たもの） */
  | {
      type: "rewarded";
      player: PlayerId;
      source: "heal" | "card";
      reward: RewardDef;
      hpAfter: number;
      maxHpAfter: number;
      stage: Stage;
    }
  /** 経験値を得た。xp は、いまのレベルになってから貯めた量 */
  | { type: "xpGained"; player: PlayerId; amount: number; xp: number; stage: Stage }
  | {
      type: "leveledUp";
      player: PlayerId;
      level: number;
      hpAfter: number;
      maxHpAfter: number;
      stage: Stage;
    }
  /**
   * お片付け箱へ入るときに、体力を失った。distance は、箱までのマスの数。
   * tidied が true なら、立っていた床が片付けられて放り込まれた
   */
  | {
      type: "thrownIn";
      player: PlayerId;
      from: FloorRef;
      distance: number;
      tidied: boolean;
      amount: number;
      hpAfter: number;
      stage: Stage;
    }
  // ── 全員に配る ──
  /** 予告されていた床が、片付けられた */
  | { type: "floorsTidied"; floors: FloorRef[]; stage: Stage }
  /** 次に片付けられる床が、予告された */
  | { type: "floorsWarned"; floors: FloorRef[]; stage: Stage }
  /** 中央マップへ入った */
  | { type: "centerEntered"; player: PlayerId; pos: Vec; stage: Stage }
  | { type: "roundEnded"; result: RoundResult };

export interface Resolution {
  state: RoundState;
  events: GameEvent[];
}

// ───────── プレイヤーに見せる情報 ─────────

/** needsCharge = 溜め状態でないので使えない */
export type Availability = "ok" | "locked" | "cooldown" | "needsCharge";

/** 技がいま使えるか */
export interface SkillOption {
  skill: "skill1" | "skill2";
  availability: Availability;
  cooldownLeft: number;
  unlockLevel: number;
}

/**
 * 他人について見せてよい情報。基礎ステータスは含めない。
 * place: center = 中央にいる（pos が有効）/ outer = 外周にいて、自分から見えている（floor が有効）/
 * unseen = 外周のどこかにいる（位置も体力も見えない）
 */
export interface PublicPlayer {
  id: PlayerId;
  characterId: string;
  /** 持っている武器は、全員に見える */
  weaponId: string;
  place: Place | "unseen";
  pos: Vec;
  floor: FloorRef | null;
  /** 見えていない相手は null */
  hp: number | null;
  alive: boolean;
  /** 溜め状態は全員に見える */
  charged: boolean;
}

/** 床（位置と中身） */
export interface FloorView extends FloorRef, FloorState {}

/** 外周で選べる動き */
export interface OuterMove {
  choice: Extract<OuterChoice, { kind: "go" | "stay" | "enter" }>;
  /** 行き先の床。とどまる・飛び込む場合は null */
  floor: FloorView | null;
  /** 見込まれる、体力の減り（雑魚の床、または、箱へ飛び込むとき）と経験値 */
  hpLoss: number;
  xp: number;
  /** 行き先（とどまるなら、いまの床）が予告されている（そこにいると、このサイクルの終わりに放り込まれる） */
  warned: boolean;
}

export interface OuterView {
  width: number;
  depth: number;
  box: BoxRect;
  /**
   * 部屋が暗いか（ラウンドの最初。開始位置を選ぶ間）。
   * 暗い間は、床の並びだけが見える。乗っている物は見えない（floors の種類は、すべて empty で届く）
   */
  dark: boolean;
  /** 残っている床（片付けられた所と、箱のマスは含めない）。電気がついた後は、乗っている物がすべて見える */
  floors: FloorView[];
  /** 残りの床がすべて片付けられるまでのサイクル数（1 = このサイクルの終わり）。決まっていなければ null */
  clearsIn: number | null;
  /** いま選べる動き（外周にいて、提示されたものを選ぶ番でないとき） */
  moves: OuterMove[];
  /** 提示されていて、このサイクルに選ぶもの */
  offer: RewardDef[] | null;
}

export interface PlayerView {
  you: PlayerId;
  cycle: number;
  phase: RoundPhase;
  /** 自分がいる場所 */
  place: Place;
  map: CenterMapDef;
  /** 箱の中に置いてある物、雑魚、次のサイクルの終わりに降ってくるブロック（影） */
  items: CenterItem[];
  mobs: CenterMob[];
  drops: DropState[];
  outer: OuterView;
  players: PublicPlayer[];
  me: {
    hp: number;
    maxHp: number;
    level: number;
    xp: number;
    /** 次のレベルに必要な経験値。最大レベルなら null */
    xpToNext: number | null;
    /** 外周での位置。中央にいるか、まだどの床にも入っていなければ null */
    floor: FloorRef | null;
    cooldowns: { skill1: number; skill2: number };
    /** 取って、効果が残り続けているもの（取った順） */
    build: RewardDef[];
    /** 自分の動物と武器を合わせた、いま有効な性能（範囲の下見に使う） */
    character: CharacterDef;
  };
  skills: SkillOption[];
  /** 自分が入ると足が止まるマス（敵の通り抜け不可エリア） */
  zone: Vec[];
  result: RoundResult | null;
}

// ───────── ボット ─────────

/** ボットの思考。PlayerView だけを見て、そのサイクルに選ぶものを返す */
export interface BotBrain {
  chooseAction(view: PlayerView, random: () => number): Choice | undefined;
}
