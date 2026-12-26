# アダプタ追加手順ガイド

Scraper Engine に新しいサイト(ホスト名)を対応させるための手順書。
`engine_2.zip` の現行コードを基に作成。

---

## 1. 全体像

```text
URL
 └─ ScraperEngine.scrape(url)
      ├─ AdapterRegistry.resolve(url)   ← adapter.matches(url) で担当アダプタを決定
      ├─ load(adapter, url)             ← adapter.mode で取得方法を切替
      │     ├─ "fetch"   → Fetcher.load()（HTMLを取得）
      │     └─ "webview" → WebViewLoader.load()（通信の応答をキャプチャ）
      └─ adapter.extract(document)      ← ScrapedItem[] を返す
```

ダウンロード時は `engine.resolveDownloadUrl(pageUrl, destination)` が
`adapter.resolveDownloadUrl()` を呼ぶ。

### 関連ファイル

| ファイル | 役割 |
|---|---|
| `engine/types.ts` | `ScraperAdapter` / `ScrapedItem` / `ScrapeDocument` などの型 |
| `engine/registry.ts` | `AdapterRegistry`（`hostname` をキーに登録。重複登録は例外） |
| `engine/adapters/index.ts` | **全アダプタの import と `allAdapters` 配列。新規追加時は必ず編集** |
| `engine/adapters/<name>/index.ts` | 各サイトのアダプタ本体 |
| `engine/adapters/land-page.ts` | Land Page系ファクトリ `createLandPageAdapter` |
| `engine/adapters/maker-page.ts` | Maker Page系ファクトリ `createMakerPageAdapter` |
| `engine/adapters/earth-page.ts` | Earth Page系ファクトリ `createEarthPageAdapter` |
| `engine/extractors/*` | HTML/APIレスポンス → `ScrapedItem[]` への変換ロジック |
| `engine/clients/land-page/*` | Land Page API クライアントと型 |
| `engine/download-resolver.ts` | `resolveDownloadUrl` 用の共通関数 |
| `engine/tests/engine.ts` | 動作確認用スクリプト |

---

## 2. どの方式で追加するか（判断フロー）

まず対象サイトのページを開き、**どの系統か**を判断する。

| 判断材料 | 系統 | 使うファクトリ |
|---|---|---|
| ページ表示時に `.../app-api/flow/land-page/getInfo` を叩いている | **Land Page** | `createLandPageAdapter` |
| HTML内に `window.MAKER_PAGE = {...}` がある | **Maker Page** | `createMakerPageAdapter` |
| HTML内に `const CFG = {...};` があり `videos` 配列を持つ | **Earth Page** | `createEarthPageAdapter` |
| モバイル幅/モバイルUAのときだけ `const clips=[["?asset=...",[n,n,n],"?asset=..."],...]` が出る | **Clips Page** | `createClipsPageAdapter` |
| 上記のどれでもない（独自API・JS描画など） | **独自** | `ScraperAdapter` を直接実装（`gofile-io` 参照） |

現行の分類:

- **Land Page**: `gofile.foo` / `gofile.guru` / `gofile.homes` / `gofile.host` / `gofile.press` / `gofile.pw` / `tweetplay.com` / `twfiles.com` / `twitterfile.com`
- **Maker Page**: `gigafile.in` / `gofile.bar` / `gofile.ceo` / `gofile.id` / `gofile.pl` / `gofile.team` / `gogofile.lol` / `megafile.ink` / `metafile.sbs` / `mofile.fit` / `onefile.store` / `doughfile.lol`
- **Earth Page**: `gofile.asia` / `gofile.bz` / `gofile.casa` / `gofile.earth` / `gofile.email` / `gofile.garden` / `gofile.group` / `gofile.ltd` / `gofile.pictures` / `gofile.surf` / `gofile.works`
- **独自(webview)**: `gofile.io`

---

## 3. 共通の手順（全方式共通）

### 3-1. ディレクトリを作る

`engine/adapters/<dir-name>/index.ts` を作成する。

命名規則（現行の慣例）:

| 項目 | ルール | 例（`gofile.guru`） |
|---|---|---|
| ディレクトリ名 | ホスト名の `.` を `-` に | `gofile-guru` |
| export 名 | キャメルケース + `Adapter` | `gofileGuruAdapter` |
| `hostname` | ホスト名そのまま（`www.` なし） | `"gofile.guru"` |
| `name` | 基本はディレクトリ名と同じ | `"gofile-guru"` |

### 3-2. `adapters/index.ts` に登録する（忘れやすい）

2か所を編集する。

```ts
// ① import を追加
import { gofileXyzAdapter } from "./gofile-xyz";

// ② allAdapters 配列に追加
export const allAdapters: ScraperAdapter[] = [
  // ...既存...
  gofileXyzAdapter,
];
```

`registerAllAdapters()` が `allAdapters` を順に `registry.register()` するので、
**配列に入れないと一切使われない**。

### 3-3. 動作確認

```bash
<ランナー> engine/tests/engine.ts <対象URL>
```

`tests/engine.ts` は `adapter:`（選ばれたアダプタ名）、`items:`（件数）、先頭3件を出力する。
（`<ランナー>` は環境に合わせて。トップレベル `await` を使っているので、それが動くランナーを使う）

確認ポイント:

- `adapter:` に追加したアダプタの `name` が出る（出なければ `matches` か登録漏れ）
- `items:` が 0 でない
- 各 `ScrapedItem` の `title` / `pageUrl` / `mediaUrl` が正しい

---

## 4. 方式別の手順

### A. Land Page 系（`createLandPageAdapter`）

#### 事前調査

ブラウザの開発者ツール（Network）で `getInfo` リクエストを確認し、次の2つを控える。

- **`apiBase`**: リクエスト先のオリジン（例: `https://mpnxcr.gofile.mov`）
- **`domain`**: クエリの `domain` パラメータ（通常はサイトのホスト名）

> ⚠️ `apiBase` はサイトごとに違う可能性がある。既存サイトと同じだと決めつけず、必ず確認する。
> 現行では2グループある:
> - `https://mpnxcr.gofile.mov` … gofile.foo / guru / homes / host / press / pw
> - `https://rwzugqnp.fun800.click` … tweetplay.com / twfiles.com / twitterfile.com

#### 実装

```ts
// engine/adapters/gofile-xyz/index.ts
import { createLandPageAdapter } from "@/engine/adapters/land-page";

export const gofileXyzAdapter = createLandPageAdapter({
  hostname: "gofile.xyz",
  name: "gofile-xyz",
  apiBase: "https://mpnxcr.gofile.mov",
  domain: "gofile.xyz",
});
```

#### 仕様メモ

- `matches`: `hostname` と `www.${hostname}` の両方に一致
- URL形式: パスが `/<英数字ID>` のみ（`/^\/([a-zA-Z0-9]+)\/?$/`）。それ以外は `Invalid Land Page URL`
- 処理: `getInfo(ID)` → `data.info.extraInfo.externalLinks`（所属フォルダID）で `getFileList` → フォルダ内のファイル一覧
- **一覧APIには個別動画のIDを渡さない**（必ず所属フォルダIDを使う。ここは実装済み）
- 一覧が取れなくても、開いたページが単体ファイルならそれだけ返す
- 一覧内アイテムの `mediaUrl` は `m3u8Url`。ページネーションは未対応（`pageSize` 既定20、1ページ目のみ）

---

### B. Maker Page 系（`createMakerPageAdapter`）

#### 事前調査

ページのHTMLソースに `window.MAKER_PAGE = { ... }` があることを確認する。
中身が次のスキーマ（`extractors/maker-page/schema.ts`）に合うかも確認する。

```ts
{
  title: string,
  description: string,
  createdAt: string,
  items: { name, size, createdAt, thumbnail, destination }[],
  importDestination: string,
}
```

#### 実装

```ts
// engine/adapters/gofile-xyz/index.ts
import { createMakerPageAdapter } from "@/engine/adapters/maker-page";

export const gofileXyzAdapter = createMakerPageAdapter({
  hostname: "gofile.xyz",
  name: "gofile-xyz",
});
```

#### 仕様メモ

- **`matches` は `hostname` 完全一致のみ（`www.` は通らない）**。Land/Earth と挙動が違う点に注意
- `resolveDownloadUrl` は `destination` に `?download=1` を付与
- `mediaUrl` = `resolveDownloadUrl(destination)`、`pageUrl` = `destination`
- 変数名が `MAKER_PAGE` 以外のサイトは、`extractMakerPage(html, "別の変数名")` の第2引数で対応可能（ただし現状のファクトリは引数を渡していないので、ファクトリ側の拡張が必要）
- スキーマ検証は zod。項目が足りない/型が違うと例外になる

---

### C. Earth Page 系（`createEarthPageAdapter`）

#### 事前調査

HTML内に `const CFG = {...};` があり、`videos` 配列（`filename` / `src` など）を持つことを確認する。

#### 実装

```ts
// engine/adapters/gofile-xyz/index.ts
import { createEarthPageAdapter } from "@/engine/adapters/earth-page";

export const gofileXyzAdapter = createEarthPageAdapter({
  hostname: "gofile.xyz",
  name: "gofile-xyz",
});
```

#### 仕様メモ

- `matches`: `hostname` と `www.${hostname}` の両方に一致
- `CFG` は正規表現 `/const CFG\s*=\s*(\{[\s\S]*?\});/` で抜き出して `JSON.parse` している。
  JSONとして不正（コメント・末尾カンマ・シングルクォート等）だと失敗する
- 拡張子が `mov / mp4 / m4v / webm / mkv` のものだけ採用（`?token=` 付きでも判定可）
- `mediaUrl` は `src` を `url.origin` 基準で絶対URL化

---

### D. 独自実装（`ScraperAdapter` を直接実装）

既存の3系統に当てはまらない場合。`adapters/gofile-io/index.ts` が参考になる。

#### 手順

1. **extractor を作る**: `engine/extractors/<name>/index.ts` に
   `ScrapeDocument → ScrapedItem[]` の関数を書く
2. （必要なら）APIレスポンス型を `adapters/<name>/api.ts` や `clients/<name>/` に置く
3. **アダプタを書く**: `adapters/<name>/index.ts`

```ts
import { extractXxx } from "@/engine/extractors/xxx";
import type { ScraperAdapter } from "@/engine/types";

export const xxxAdapter: ScraperAdapter = {
  hostname: "example.com",
  name: "example",
  mode: "fetch",            // または "webview"
  // mode: "webview" の場合は必須
  // webview: { waitForResponse: "api.example.com/contents/" },

  matches: (url: URL) =>
    url.hostname === "example.com" &&
    /^\/d\/[a-zA-Z0-9]+\/?$/.test(url.pathname),

  resolveDownloadUrl: (destination: string) => destination,

  extract: async (document) => extractXxx(document),
};
```

4. `adapters/index.ts` に import と `allAdapters` 追加（3-2 参照）

#### `mode` の選び方

| mode | 使う場面 | 必須の追加設定 |
|---|---|---|
| `"fetch"` | HTMLソースに必要な情報が入っている | なし |
| `"webview"` | JS実行後のAPI通信の応答が必要 | `webview.waitForResponse`（このURL断片を含む通信の応答を取得）。`ScraperEngine` に `webViewLoader` の注入も必要 |
| `"auto"` | 現状は `fetch` と同じ扱い | なし |

- `webview` で `waitForResponse` が無いと `adapter.webview.waitForResponse is required` で例外
- `webViewLoader` 未設定だと `webViewLoader is not configured` で例外
- 再生/DLにヘッダが必要なら `ScrapedItem.mediaHeaders` に入れる（`gofile.io` は `Cookie: accountToken=...`）

#### `matches` の書き方

- パス形式まで絞るなら正規表現でチェック（`gofile.io` は `/d/<code>` のみ）
- `www.` も許容するか自分で決める（Land/Earth は許容、Maker は非許容）

---

### E. 新しい系統のファクトリを作る（同じ仕組みのサイトが複数ある場合）

同じ構造のサイトを何件も追加するなら、`land-page.ts` と同じ形でファクトリ化する。

1. `engine/extractors/<系統>/` に extractor を作る
2. `engine/adapters/<系統>.ts` に `create〇〇Adapter(config)` を作る
   （`hostname` / `name` と、必要な設定値を受け取り `ScraperAdapter` を返す）
3. 各サイトは `adapters/<site>/index.ts` で `create〇〇Adapter({...})` を呼ぶだけにする
4. `adapters/index.ts` に各サイトを登録

---

### F. Clips Page 系（`createClipsPageAdapter`）

PC表示では出ず、**モバイル表示のときだけ** HTML に `const clips=[...]` が出力される系統。

```ts
import { createClipsPageAdapter } from "@/engine/adapters/clips-page";

export const NAMEAdapter = createClipsPageAdapter({
  hostname: "HOST",
  name: "DIR-NAME",
});
```

- 各要素: `[動画の?asset, [数値3つ(未使用)], 共通の?asset(サムネ想定)]`
- 動画URL = **ページURL(クエリ除去) + `?asset=...`**
- タイトルはサイト側がJSでランダム生成しているため取得不可。`<title> #連番` を付与
- アダプタは `headers`（`ScraperAdapter.headers`、Engine全体の headers より優先）でモバイルUAを送る
- `clips not found` が出る場合: サーバーがUAではなく JS の画面幅で出し分けている可能性。
  その場合は `mode: "webview"` の独自実装(D)に切り替える

---

### F. 独自（direct）: ページHTMLを取得せず API を直接叩く（例: Linkex）

共有URLのパスからトークンを取り出し、外部APIを直接呼び出す方式。`mode: "direct"` にすると
Engine はページHTMLを取得せず、URL だけを `extract` に渡す。

- 参考実装: `engine/adapters/linkex/index.ts` / `engine/extractors/linkex/index.ts` / `engine/clients/linkex/index.ts`
- 抽出時は直リンク（`/file/get`）を解決せず、`ScrapedItem.mediaSource` に参照情報だけを入れる
  （`mediaUrl` は空のまま。auth_key 付きURLは保存しない）
- 再生・ダウンロード・共有の直前に `resolveItemMedia()`（`src/lib/media-resolver.ts`）で直リンクを解決する
- 遅延解決の項目は `mediaUrl` が空でも「再生可能・ダウンロード可能」と判定される
  （`src/lib/media-source-rules.ts` の `hasResolvableMedia`、`hasPlayableMedia`、`planHomeDownload` など）
- タイトル末尾の拡張子（`.mov` など）は保存ファイル名に使われる（`src/engine/media-filename.ts`）

```ts
import { createLinkexAdapter } from "@/engine/adapters/linkex";

export const linkexAdapter = createLinkexAdapter(); // mode: "direct"
```

---

## 5. ハマりやすい点

1. **`adapters/index.ts` への登録漏れ**
   ファイルを作っただけでは動かない。import と `allAdapters` の両方が必要。
2. **`hostname` の重複**
   `AdapterRegistry.register` は同じ `hostname` が既にあると `Adapter already registered` で例外。
   起動時に落ちるので、重複は即わかる。
3. **`matches` の `www.` 扱いの違い**
   Land / Earth は `www.` あり許容、Maker は不許容。`www.` 付きURLで
   `No adapter found for ...` になる場合はここを疑う。
4. **解決順**
   `registry.resolve` は登録順に最初に `matches` したものを返す。
   `matches` が広いアダプタ（ホスト名のみで判定など）を先に置くと、
   後ろのアダプタが選ばれなくなる可能性がある。
5. **`apiBase` の取り違え（Land Page）**
   ホスト名が似ていても API ホストは同じとは限らない。必ず Network で確認する。
6. **`name` の表記ゆれ**
   `name` は結果の `adapterId` になる。現行は一部 `"twitterfile"` / `"gofile"` /
   `"gigafile.in"` など、ディレクトリ名と揃っていないものがある。
   新規は `<ディレクトリ名>` に統一しておくと混乱しにくい。
7. **`@/engine/...` エイリアス**
   import は `@/engine/...`（`tsconfig` の paths）。相対パスと混在させない。
   ただし `adapters/index.ts` 内の各アダプタ import は相対（`./gofile-xxx`）。

---

## 6. 現状のコードで気づいた点（要確認）

手順とは別に、zip内で見つけた不整合。追加作業の前後で直しておくとよいもの。

- `adapters/cdn-videy-me/index.ts` が **空ファイル**で、`adapters/index.ts` にも未登録
  （作りかけ、または不要なら削除）
- `adapters/index.ts` の import 名 `gofilePicruresAdapter` は **`Pictures` の typo**
  （`gofile-pictures/index.ts` 側の export 名も同じ綴り。直すなら両方）
- `GOFILE-HOST-NOTES.md` の「現在の関連ファイル」に
  `adapters/gofile-host/api.ts` / `types.ts` とあるが、**現状は存在しない**
  （実装は `clients/land-page/` と `extractors/land-page/` に移動済み）。
  未完了タスクのうち「Land Page APIクライアントの共通化」「twitterfile.com用Adapter」
  「所属フォルダIDでの一覧取得」「Engine/Registry接続」は **実装済み** に見える
- `gofile.io` 以外の `webview` 系アダプタは未実装（`webview-loader.ts` はインターフェースのみ。
  実体は別の場所で注入する想定）

---

## 7. 追加時チェックリスト

- [ ] 対象サイトの系統を判断した（Land / Maker / Earth / 独自）
- [ ] Land Page の場合: `apiBase` と `domain` を Network で確認した
- [ ] `engine/adapters/<dir-name>/index.ts` を作成した
- [ ] `hostname`（`www.` なし）、`name`、export 名を命名規則どおりにした
- [ ] `adapters/index.ts` に **import** を追加した
- [ ] `adapters/index.ts` の **`allAdapters`** に追加した
- [ ] 他アダプタと `hostname` が重複していない
- [ ] `www.` 付きURLを通す必要があるか確認し、`matches` に反映した
- [ ] `tests/engine.ts <URL>` で `adapter:` / `items:` / 先頭3件を確認した
- [ ] `mediaUrl` が実際に再生/ダウンロードできる（ヘッダが要るなら `mediaHeaders` を設定）
- [ ] 個別ページURLとフォルダURLの両方で試した（Land Page の場合）

---

## 8. コピペ用テンプレート

### Land Page

```ts
import { createLandPageAdapter } from "@/engine/adapters/land-page";

export const NAMEAdapter = createLandPageAdapter({
  hostname: "HOST",
  name: "DIR-NAME",
  apiBase: "https://API-HOST",
  domain: "HOST",
});
```

### Maker Page

```ts
import { createMakerPageAdapter } from "@/engine/adapters/maker-page";

export const NAMEAdapter = createMakerPageAdapter({
  hostname: "HOST",
  name: "DIR-NAME",
});
```

### Earth Page

```ts
import { createEarthPageAdapter } from "@/engine/adapters/earth-page";

export const NAMEAdapter = createEarthPageAdapter({
  hostname: "HOST",
  name: "DIR-NAME",
});
```

### `adapters/index.ts` への追記

```ts
import { NAMEAdapter } from "./DIR-NAME";
// ...
export const allAdapters: ScraperAdapter[] = [
  // ...
  NAMEAdapter,
];
```
