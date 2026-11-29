# RandomDex

ランダムでキャラが選ばれる、スマホ向けの個人用Webアプリ。

- 公開URL: https://carrot-99.github.io/RandomDex/
- 設計書: [docs/designDoc.md](docs/designDoc.md)

## ローカルで動かす

ビルド工程はありません。リポジトリ直下で静的サーバーを起動してブラウザで開きます。

```bash
npx serve .
```

## ポケモンデータの生成

PokeAPI から `works/pokemon/items.json` を作り直します（Node.js 18 以上）。

```bash
node scripts/pokemon/buildItems.mjs
```

- 取得結果は `scripts/pokemon/.cache/` にキャッシュされます（コミットしません）。取り直すときは `--refresh` を付けます。
- 実行後、`scripts/pokemon/buildReport.md` に検証レポートが出ます。
- 除外する姿・ラベルの上書き・分類の補完は `scripts/pokemon/buildRules.json`、PokeAPI に無いデータの手入力は `scripts/pokemon/manualItems.json` に書きます。

## ランダムパーティのデータ生成

ソフトごとの地方図鑑と進化系統・伝説/幻の情報から `works/pokemon/party.json` を作ります。`items.json` を作り直したあとにも実行してください。

```bash
node scripts/pokemon/buildParty.mjs
```

- 対象ソフト・御三家・リージョンフォームの対応は、スクリプト冒頭の `gameList` に書きます。
- pokeapi.co に繋がらない環境では `--mirror` を付けると、GitHub 上の PokeAPI/api-data（静的ミラー）から取得します。

## 公開前にバージョンを更新する

GitHub Pages はファイルごとに10分キャッシュされるため、更新直後に新旧のファイルが混ざってエラーになることがあります。公開する変更をコミットする前に、次を実行して `index.html` のバージョン（`?v=`）を更新してください。

```bash
node scripts/bumpVersion.mjs
```

JS ファイルを追加したときは、`index.html` の importmap にも1行追加します。

## ホーム画面に追加する

- iPhone（Safari）：共有ボタン →「ホーム画面に追加」
- Android（Chrome）：メニュー →「ホーム画面に追加」または「アプリをインストール」

アイコンは `node scripts/makeIcons.mjs` で `icons/` に生成します（外部ライブラリ不要）。

## 作品を追加する

1. `works/<作品ID>/workConfig.json` に表示項目（displayFields）・一覧の項目（listFields）・絞り込み（filters）を書く
2. `works/<作品ID>/items.json` を用意する。手作りの CSV からは次で変換できる

   ```bash
   node scripts/csvToItems.mjs <入力.csv> works/<作品ID>/items.json
   ```

   CSV は `id,name,subName,images,<属性>...` の列を持つ。属性の列名に `:number`（数値）や `:list`（`|` 区切りの配列）を付けられる。画像が無くても動く（抽選中は名前、結果は名前の1文字目を表示）
3. `works/workList.json` に作品を追加する。作品が2つ以上になるとヘッダーに切り替えが出る

## ONE PIECE データ

```bash
node scripts/onePiece/buildItems.mjs
```

- [One Piece Wiki](https://onepiece.fandom.com/) の原作キャラのうち、懸賞金が判明しているキャラを取得します。取るのは事実の項目（日本語名・異名・懸賞金・所属・悪魔の実・誕生日・身長・初登場話）だけで、紹介文などの文章は含めません。
- 個別の追加・除外・名前の修正は `scripts/onePiece/buildRules.json`、手入力の補正（ビブルカードからの訂正など）は `scripts/onePiece/manualItems.json` に書きます。
- 実行後、`scripts/onePiece/buildReport.md` に検証レポートが出ます。

### 出典・ライセンス

`works/onePiece/items.json` は One Piece Wiki（Fandom）の内容をもとに作成しており、[CC BY-SA 3.0](https://creativecommons.org/licenses/by-sa/3.0/) で提供されます。アプリの詳細画面にも出典を表示しています。
