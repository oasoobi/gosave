# Scraper Engine 実装メモ

## GoFile Host / Land Page API

### 基本仕様

GoFile Host系サイトでは、個別動画ページの `getInfo` APIから動画情報と所属フォルダ情報を取得する。

API endpoint:

```text
https://<api-host>/app-api/flow/land-page/getInfo
```

Query parameters:

- `externalLinks`: ページURLのパスに含まれるID
- `domain`: 対象サイトのドメイン（例: `gofile.host`, `twitterfile.com`）
- `forceRedirect`: 空文字

### 個別動画の取得フロー

1. 個別動画URLから `externalLinks` を取り出す。
2. `getInfo` に `externalLinks` と対象サイトの `domain` を指定してリクエストする。
3. `data.info.netDiskInfo.isFolder === false` なら個別ファイル。
4. `data.info.netDiskInfo` から動画情報を `ScrapedItem` に変換する。

主なフィールド:

| APIフィールド | 用途 |
|---|---|
| `name` | タイトル |
| `guid` | ファイルID |
| `landingPage` | 個別ページID |
| `fileUrl` | 動画URL |
| `originUrl` | 元動画URL |
| `coverImage` | サムネイル |
| `previewUrl` | プレビュー画像 |
| `fileSize` | ファイルサイズ |
| `createTime` | 作成日時 |

`fileUrl` が `playlist.m3u8` の場合もある。

### 所属フォルダの一覧取得

重要：一覧APIには個別動画の `externalLinks` を渡さない。必ず `getInfo` のレスポンスにある `data.info.extraInfo.externalLinks`（所属フォルダID）を使う。

例:

- 個別動画ID: `Gj3eoW`
- `getInfo(Gj3eoW)` の `extraInfo.externalLinks`: `GBW1u3`
- `getFileList(GBW1u3)` で所属フォルダの一覧を取得する

処理フロー:

```text
個別動画URL
  -> getInfo(個別動画ID)
  -> data.info.extraInfo.externalLinks を取得
  -> getFileList(所属フォルダID)
  -> フォルダ内ファイル一覧
```

フォルダURLの場合は、そのURLのIDを一覧取得に使う設計も考えられるが、実際のURL形式とレスポンスを確認してから実装する。

### レスポンス構造について

確認済みのレスポンスでは以下が存在する。

- `code`
- `data.rules`
- `data.shortLink`
- `data.info.netDiskInfo`
- `data.info.folderName`
- `data.info.advertisementInfo`
- `data.info.extraInfo`
- `msg`

`netDiskInfo` には `remoteDetailUrl`, `tmdbId`, `seasonNumber`, `episodeNumber` なども含まれる。型定義では未使用フィールドを任意項目にする。

### 実装上の注意

- `gofile.host` と `twitterfile.com` は同系統の Land Page API形式を使う。
- APIホスト (`apiBase`) と `domain` は分けて設定できるようにする。
- サイトごとにAPIホストが異なる可能性があるため、APIホストを固定で共用しない。
- `ScrapedItem` の現在の型は `id`, `title`, `pageUrl`, `mediaUrl`, `description`, `image`, `publishedAt`。
- 一覧APIのページネーション対応は別途確認・実装する。

## 現在の関連ファイル

- `engine/adapters/gofile-host/api.ts`
- `engine/adapters/gofile-host/types.ts`
- `engine/adapters/gofile-host/index.ts`
- `engine/extractors/land-page/index.ts`
- `engine/types.ts`

## 未完了タスク

- [ ] Land Page APIクライアントの共通化（`apiBase` / `domain` 設定）
- [ ] `twitterfile.com` 用Adapterの実装
- [ ] 個別動画から所属フォルダIDを使った一覧取得の実装・確認
- [ ] 一覧APIのレスポンス型とページネーション確認
- [ ] 一覧内アイテムの `mediaUrl` / `pageUrl` の対応確認
- [ ] Engine / Registryとの接続
