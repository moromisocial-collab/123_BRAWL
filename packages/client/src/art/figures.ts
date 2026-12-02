import { Paint, type SpriteDef } from "./paint.ts";
import { PALETTE as C } from "./palette.ts";

/**
 * 動物・武器・雑魚のドット絵（32×32）。コードで描く仮の絵。画面（DOM）には触らない。
 *
 * 絵柄の決まり（docs/02_content.md）:
 * - 輪郭線は使わない。黒い縁取りは禁止。色の面と明暗の差で形を見せる
 * - 動物は「動物 + 衣装」で描き、ひと目で何の動物か分かる形（横顔、しっぽ、甲羅、角）を優先する
 * - 動物は右を向く。武器は別の絵にして、駒の上で重ねる
 */

export const FIGURE_SIZE = 32;

/** 鎧のカメ: 横向き。大きな甲羅、長い首、兜 = 重くて硬い */
function turtle(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  // しっぽと足
  p.poly(
    [
      [1, 23],
      [5, 20],
      [6, 24],
    ],
    C.green,
  );
  p.rect(6, 23, 5, 6, C.green).rect(5, 28, 7, 2, C.greenDark);
  p.rect(16, 23, 5, 6, C.green).rect(16, 28, 7, 2, C.greenDark);
  // 甲羅（下が平らな山形）
  p.clip(0, 0, 31, 23);
  p.ellipse(13, 23, 11, 13, C.tealDark).ellipse(13, 23, 9.5, 11.3, C.teal);
  p.unclip();
  // 甲羅の模様
  p.ellipse(13, 14.5, 3, 2.2, C.tealLight);
  p.ellipse(7.5, 18.5, 2.3, 2.3, C.tealLight);
  p.ellipse(18.5, 18.5, 2.3, 2.3, C.tealLight);
  p.ellipse(13, 20, 2.4, 1.4, C.tealLight);
  // 甲羅の縁に巻いた鎧の帯と、鋲
  p.rect(2, 22, 23, 2, C.steel).rect(2, 24, 23, 1, C.steelShade);
  p.dots(
    [
      [4, 22],
      [9, 22],
      [14, 22],
      [19, 22],
      [23, 22],
    ],
    C.gold,
  );
  // 首と頭
  p.rect(22, 14, 4, 8, C.green).rect(22, 19, 4, 1, C.greenDark);
  p.ellipse(26, 12, 4.4, 4, C.green);
  p.rect(27, 11, 2, 2, C.ink).px(28, 11, C.cream);
  p.line(27, 15, 30, 14, C.greenDark);
  p.px(25, 14, C.pinkLight);
  // 兜と、金の前立て
  p.clip(0, 0, 31, 9);
  p.ellipse(26, 11, 5, 5.4, C.steel);
  p.unclip();
  p.rect(21, 9, 11, 1, C.steelShade);
  p.line(24, 6, 22, 2, C.gold).line(28, 6, 30, 2, C.gold);
  p.rect(25, 4, 3, 2, C.gold);
  return p.done();
}

/** 闘士のミノタウロス: 正面。大きな角、鼻輪、肩当てと腰布 = 体力と足のつりあい */
function minotaur(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  // 足とひづめ
  p.rect(10, 25, 4, 5, C.brown).rect(18, 25, 4, 5, C.brown);
  p.rect(9, 29, 6, 2, C.brownDark).rect(17, 29, 6, 2, C.brownDark);
  // 腰布と帯
  p.poly(
    [
      [9, 22],
      [23, 22],
      [21, 27],
      [11, 27],
    ],
    C.pink,
  );
  p.rect(15, 23, 2, 4, C.pinkDark);
  p.rect(9, 21, 14, 2, C.gold);
  // 胴と胸
  p.ellipse(16, 17, 8, 5.5, C.brown).ellipse(16, 17, 4.6, 3.2, C.tan);
  // 腕とこぶし
  p.ellipse(7, 18, 3, 5, C.brownDark).ellipse(25, 18, 3, 5, C.brownDark);
  p.ellipse(7, 23, 2.6, 2.4, C.brown).ellipse(25, 23, 2.6, 2.4, C.brown);
  // 肩当て
  p.ellipse(7, 13.5, 4, 2.8, C.pink).rect(4, 15, 7, 1, C.gold);
  // 頭
  p.ellipse(16, 8, 6, 5, C.brown);
  p.ellipse(9.5, 8, 2, 1.3, C.brownDark).ellipse(22.5, 8, 2, 1.3, C.brownDark);
  // 角
  p.line(10, 5, 6, 3, C.cream, 2).line(6, 3, 5, 0, C.cream, 2);
  p.line(21, 5, 25, 3, C.cream, 2).line(25, 3, 26, 0, C.cream, 2);
  // 前髪
  p.rect(14, 2, 5, 2, C.brownDark);
  // 鼻づらと鼻輪
  p.ellipse(16, 11, 4.6, 3, C.tan);
  p.dots(
    [
      [14, 11],
      [18, 11],
    ],
    C.brownDark,
  );
  p.dots(
    [
      [15, 13],
      [15, 14],
      [16, 15],
      [17, 14],
      [17, 13],
    ],
    C.gold,
  );
  // 目と、怒った眉
  p.rect(12, 6, 2, 2, C.ink).rect(19, 6, 2, 2, C.ink);
  p.line(11, 4, 14, 5, C.brownDark).line(21, 4, 18, 5, C.brownDark);
  return p.done();
}

/** 白い着物の妖狐: 横顔。とがった鼻、大きな耳、3本のしっぽ、着物と帯 = 軽くて打たれ弱い */
function fox(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  // しっぽ（3本）。先は白
  p.ellipse(9, 14, 3, 5.5, C.orange).ellipse(9, 9.6, 2, 1.8, C.cream);
  p.ellipse(5.5, 19, 3.2, 5.5, C.orange).ellipse(5.5, 14.6, 2.2, 1.8, C.cream);
  p.ellipse(3.5, 24.5, 3, 4.5, C.orangeDark).ellipse(3.2, 21, 2, 1.6, C.cream);
  // 着物（すそ広がり）
  p.poly(
    [
      [12, 15],
      [22, 15],
      [25, 30],
      [9, 30],
    ],
    C.paper,
  );
  p.rect(10, 28, 15, 1, C.pinkLight).rect(10, 29, 15, 1, C.pink);
  // うしろの袖
  p.poly(
    [
      [13, 16],
      [9, 23],
      [13, 24],
    ],
    C.sand,
  );
  // えり（赤い重ね）
  p.line(14, 15, 17, 20, C.pink).line(20, 15, 17, 20, C.pink);
  // 帯と、うしろの結び目
  p.rect(11, 20, 13, 3, C.pink).rect(11, 21, 13, 1, C.pinkDark);
  p.rect(9, 19, 3, 5, C.gold);
  // 前の袖（たれている）
  p.poly(
    [
      [19, 16],
      [27, 17],
      [28, 26],
      [22, 25],
    ],
    C.paper,
  );
  p.line(22, 25, 28, 26, C.pink);
  p.rect(26, 21, 2, 2, C.orange);
  // 足もと
  p.rect(12, 30, 4, 1, C.wood).rect(19, 30, 4, 1, C.wood);
  // 耳
  p.poly(
    [
      [13, 6],
      [13, 0],
      [17, 4],
    ],
    C.orange,
  );
  p.poly(
    [
      [19, 4],
      [22, 0],
      [23, 6],
    ],
    C.orange,
  );
  p.dots(
    [
      [13, 0],
      [13, 1],
      [22, 0],
      [22, 1],
    ],
    C.brownDark,
  );
  p.dots(
    [
      [14, 3],
      [14, 4],
      [21, 3],
      [21, 4],
    ],
    C.cream,
  );
  // 頭と、とがった鼻
  p.ellipse(18, 9, 5.5, 4.5, C.orange);
  p.poly(
    [
      [21, 7],
      [30, 11],
      [21, 13],
    ],
    C.orange,
  );
  p.poly(
    [
      [20, 11],
      [30, 11],
      [21, 14],
    ],
    C.cream,
  );
  p.ellipse(16, 12, 3.4, 1.8, C.cream);
  p.rect(29, 10, 2, 2, C.ink);
  // 目（切れ長）と、赤い化粧
  p.line(19, 8, 21, 7, C.ink).px(20, 8, C.ink);
  p.px(18, 9, C.pink).px(17, 5, C.pink);
  return p.done();
}

/** 黒装束のカラス: 横向きで前かがみ。長いくちばし、尾羽、細い足、鉢巻と襟巻き = 足が速い */
function crow(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  // 尾羽
  p.poly(
    [
      [0, 26],
      [8, 17],
      [11, 22],
      [3, 29],
    ],
    C.night,
  );
  p.line(2, 26, 8, 20, C.nightLight);
  // 細い足と、つめ
  p.line(12, 24, 12, 29, C.slate).line(17, 24, 17, 29, C.slate);
  p.rect(12, 29, 4, 1, C.slate).rect(17, 29, 4, 1, C.slate);
  // 体
  p.ellipse(14, 18, 8, 6.5, C.night);
  // 翼（羽の重なり）
  p.ellipse(11.5, 18.5, 5.5, 4, C.nightLight);
  p.line(7, 19, 15, 21, C.night).line(8, 17, 16, 18, C.night);
  // 襟巻き（うしろへなびく）
  p.poly(
    [
      [17, 10],
      [7, 6],
      [6, 9],
      [16, 13],
    ],
    C.pink,
  );
  p.line(7, 8, 3, 9, C.pinkDark).line(6, 9, 3, 11, C.pink);
  p.rect(16, 11, 7, 2, C.pink).rect(16, 13, 6, 1, C.pinkDark);
  // 頭
  p.ellipse(21, 7.5, 5, 4.5, C.night);
  // 長いくちばし
  p.poly(
    [
      [25, 6],
      [31, 9],
      [25, 11],
    ],
    C.slate,
  );
  p.line(25, 9, 30, 9, C.night);
  // 鉢巻と、なびく結びひも
  p.rect(16, 4, 10, 2, C.cream);
  p.line(16, 4, 12, 2, C.cream).line(16, 5, 12, 5, C.sand);
  // 目（するどい）
  p.rect(22, 7, 2, 2, C.gold).px(23, 8, C.night);
  return p.done();
}

// ───────── 武器（駒の上で、動物の右手側に重ねる） ─────────

/** 大盾 */
function shield(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  p.poly(
    [
      [1, 14],
      [14, 14],
      [14, 24],
      [8, 31],
      [7, 31],
      [1, 24],
    ],
    C.blue,
  );
  p.poly(
    [
      [3, 16],
      [12, 16],
      [12, 23],
      [8, 28],
      [7, 28],
      [3, 23],
    ],
    C.blueLight,
  );
  p.rect(7, 16, 2, 12, C.gold).rect(3, 20, 10, 2, C.gold);
  p.ellipse(7.5, 20.5, 2.2, 2.2, C.cream);
  return p.done();
}

/** 大斧 */
function axe(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  p.rect(7, 2, 2, 29, C.wood);
  p.poly(
    [
      [9, 3],
      [15, 0],
      [17, 6],
      [15, 12],
      [9, 9],
    ],
    C.steel,
  );
  p.line(15, 1, 17, 6, C.steelShade).line(17, 6, 15, 11, C.steelShade);
  p.poly(
    [
      [6, 4],
      [3, 6],
      [6, 8],
    ],
    C.steelShade,
  );
  p.rect(7, 13, 2, 1, C.gold).rect(7, 26, 2, 1, C.gold);
  return p.done();
}

/** 御札 */
function talisman(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  p.rect(5, 14, 7, 14, C.paper).rect(5, 27, 7, 1, C.sand);
  p.rect(8, 16, 1, 9, C.pink);
  p.rect(6, 17, 5, 1, C.pink).rect(7, 20, 3, 1, C.pink).rect(6, 23, 5, 1, C.pink);
  p.rect(5, 14, 7, 1, C.pinkLight);
  return p.done();
}

/** 槍 */
function spear(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  p.rect(8, 7, 2, 24, C.sand);
  p.poly(
    [
      [8, 0],
      [9, 0],
      [12, 5],
      [9, 9],
      [8, 9],
      [5, 5],
    ],
    C.steel,
  );
  p.line(9, 1, 9, 8, C.steelShade);
  p.rect(6, 10, 6, 2, C.pink).rect(5, 12, 2, 3, C.pinkLight).rect(11, 12, 2, 3, C.pinkLight);
  return p.done();
}

// ───────── 雑魚（祭りの張り子・おばけ） ─────────

/** だるま（弱い雑魚） */
function daruma(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  p.ellipse(16, 18.5, 11, 11, C.pink);
  p.clip(0, 24, 31, 31);
  p.ellipse(16, 18.5, 11, 11, C.pinkDark);
  p.unclip();
  // 顔
  p.ellipse(16, 15, 7.6, 5.6, C.cream);
  // 目: 片方だけ入っている
  p.ellipse(12.5, 15, 2, 2, C.ink).px(12, 14, C.cream);
  p.ellipse(19.5, 15, 2, 2, C.sand);
  // 太い眉と、ひげ
  p.line(9, 11, 14, 12, C.ink, 2).line(22, 11, 17, 12, C.ink, 2);
  p.line(13, 19, 16, 18, C.ink).line(19, 19, 16, 18, C.ink);
  // 腹の金の模様
  p.rect(15, 23, 3, 5, C.gold).rect(12, 25, 9, 1, C.gold);
  return p.done();
}

/** ちょうちんおばけ（ふつうの雑魚） */
function lantern(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  // 持ち手と、上下のふた
  p.line(12, 4, 16, 1, C.ink).line(16, 1, 20, 4, C.ink);
  p.ellipse(16, 16, 9.5, 11, C.orange);
  for (const y of [8, 11, 14, 24]) p.rect(7, y, 19, 1, C.orangeDark);
  p.clip(0, 0, 31, 31);
  p.rect(11, 4, 11, 2, C.ink).rect(11, 26, 11, 2, C.ink);
  p.unclip();
  // 大きな一つ目
  p.ellipse(16, 11.5, 3.6, 3, C.cream).ellipse(17, 12, 1.6, 1.6, C.ink);
  // 裂けた口と、長い舌
  p.ellipse(16, 19.5, 7.5, 3, C.indigoDark);
  p.poly(
    [
      [14, 19],
      [19, 19],
      [20, 27],
      [17, 31],
      [14, 28],
    ],
    C.pinkLight,
  );
  p.line(17, 20, 17, 28, C.pink);
  p.dots(
    [
      [10, 18],
      [12, 17],
      [20, 17],
      [22, 18],
    ],
    C.cream,
  );
  return p.done();
}

/** 青鬼（強い雑魚） */
function oni(): SpriteDef {
  const p = new Paint(FIGURE_SIZE);
  // 体と、とらの腰巻き
  p.rect(10, 22, 12, 5, C.blue).rect(10, 26, 12, 4, C.gold);
  p.dots(
    [
      [12, 27],
      [13, 28],
      [16, 27],
      [17, 28],
      [20, 27],
    ],
    C.ink,
  );
  p.rect(11, 30, 4, 2, C.blue).rect(17, 30, 4, 2, C.blue);
  p.ellipse(7, 24, 2.6, 3.6, C.blue).ellipse(25, 24, 2.6, 3.6, C.blue);
  // 大きな頭
  p.ellipse(16, 13, 10, 9, C.blue);
  p.clip(0, 17, 31, 31);
  p.ellipse(16, 13, 10, 9, C.indigo);
  p.unclip();
  // 角と髪
  p.poly(
    [
      [9, 7],
      [8, 0],
      [13, 5],
    ],
    C.gold,
  );
  p.poly(
    [
      [19, 5],
      [24, 0],
      [23, 7],
    ],
    C.gold,
  );
  p.ellipse(16, 5, 4, 2, C.ink);
  // 目と眉
  p.ellipse(12, 12, 2.6, 2, C.gold).ellipse(20, 12, 2.6, 2, C.gold);
  p.rect(12, 12, 2, 2, C.ink).rect(19, 12, 2, 2, C.ink);
  p.line(8, 8, 14, 10, C.ink, 2).line(23, 8, 18, 10, C.ink, 2);
  // 口と牙
  p.rect(10, 17, 12, 3, C.pinkDark);
  p.rect(11, 16, 2, 3, C.cream).rect(19, 16, 2, 3, C.cream);
  p.rect(14, 19, 4, 1, C.cream);
  return p.done();
}

export const FIGURES: Readonly<Record<string, SpriteDef>> = {
  turtle: turtle(),
  minotaur: minotaur(),
  fox: fox(),
  crow: crow(),
  "weapon.shield": shield(),
  "weapon.axe": axe(),
  "weapon.talisman": talisman(),
  "weapon.spear": spear(),
  "mob.weak": daruma(),
  "mob.mid": lantern(),
  "mob.strong": oni(),
};

/** 武器を、動物の手前に重ねるか（大盾や御札は手前、柄の長い武器はうしろ） */
export const WEAPON_IN_FRONT: Readonly<Record<string, boolean>> = {
  "weapon.shield": true,
  "weapon.talisman": true,
};

/** 武器を重ねるときに、右へずらす量（マス） */
export const WEAPON_OFFSET = 18;
