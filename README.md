# 123_BRAWL（1・2・3 乱闘!!!）

フレンド同士で気軽に遊ぶ、ブラウザ向けの対人サバイバルローグライク。
全員が同じ「10カウント周期」で同時に選び、同時に動く。

仕様は `docs/` にあります。いまの開発段階は [docs/05_roadmap.md](docs/05_roadmap.md) を見てください。

## 必要なもの

- Node.js 24 以上

## はじめに

```
npm install
```

## よく使うコマンド

| コマンド | 内容 |
|---|---|
| `npm run dev` | 画面を開発用に起動する（表示されたURLをブラウザで開く） |
| `npm test` | テストを実行する（画面なし） |
| `npm run test:watch` | ファイルを保存するたびにテストを実行する |
| `npm run typecheck` | 型検査 |
| `npm run lint` | 整形と検査（確認のみ） |
| `npm run format` | 整形と検査（自動で直す） |
| `npm run build` | 公開用のファイルを `packages/client/dist` に作る |
| `npm run check` | 検査・型検査・テストをまとめて実行する。GitHub に送る前に使う |

## フォルダ構成

```
packages/
  core/      ルールと型。純粋な TypeScript。外部依存なし
  content/   キャラ、カード、プリセットのデータ
  bots/      ボットの思考
  room/      進行役（時計、選択の収集、core の実行、結果の配信）
  client/    ブラウザの画面
tools/
  sim/       ボット同士の自動対戦（画面なし）
  lint/      独自の検査ルール
docs/        仕様書
```

依存の向きは `core ← content / bots / room ← client / tools`。逆向きは検査で落ちます。

## 守られている約束（検査で自動的に確かめる）

`core` `content` `bots` `room` の `src` では、次のものを使うと `npm run lint` が失敗します。

- `Math.random`（乱数はシード付きの乱数器を引数で受け取る）
- 現在時刻（`Date`、`performance`）とタイマー（`setTimeout`、`setInterval`）
- ブラウザの機能（`window`、`document`、`fetch`）と Node.js の組み込みモジュール
- `package.json` に書いていないパッケージの読み込み
