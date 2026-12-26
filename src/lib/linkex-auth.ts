import {
  LINKEX_USER_CACHE_KEY,
  LinkexAuthSchema,
  getLinkexAuthStatus,
  parseLinkexAuthJson,
  parseLinkexUserCache,
  toBearerHeader,
  type LinkexAuth,
  type LinkexAuthStatus,
} from "./linkex-auth-rules";

export type { LinkexAuth, LinkexAuthStatus } from "./linkex-auth-rules";
export { LINKEX_USER_CACHE_KEY } from "./linkex-auth-rules";

/**
 * Linkex のログイン情報（トークン）の保存先。
 *
 * - 保存先: `Paths.document/linkex-auth.json`（expo-file-system の File API）
 * - メモリキャッシュを持ち、同期の `auth: () => ...` コールバックから即座に参照できる
 * - アプリ起動時（`_layout.tsx`）と再生・ダウンロード解決の直前
 *   （`resolveMediaSource`）に `ensureLinkexAuthLoaded()` でファイルから読み込む
 * - expo-secure-store は未導入のため、新規ネイティブ依存を足さずドキュメント配下に保存する
 *   （ログアウトでファイルを削除する）
 *
 * 注意: トークン文字列は絶対にログ・エラーメッセージ・UI にそのまま出さない。
 */

const LINKEX_AUTH_FILE_NAME = "linkex-auth.json";

type ExpoFileSystemModule = typeof import("expo-file-system");

declare const require: ((id: string) => unknown) | undefined;

let fileSystemModule: ExpoFileSystemModule | null | undefined;

/**
 * expo-file-system を遅延ロードする。
 *
 * このファイルは bun のテストスクリプトからも import されるため、静的 import にすると
 * react-native の評価で失敗する。Metro は文字列リテラルの require をバンドルに含める。
 * RN 以外（bun 等）では require が失敗するので null を返し、ディスクI/Oは何もしない。
 */
function getFileSystem(): ExpoFileSystemModule | null {
  if (fileSystemModule !== undefined) return fileSystemModule;

  try {
    const loaded =
      typeof require === "function"
        ? (require("expo-file-system") as ExpoFileSystemModule)
        : null;
    fileSystemModule = loaded && loaded.File && loaded.Paths ? loaded : null;
  } catch {
    fileSystemModule = null;
  }

  return fileSystemModule;
}

function getAuthFile(): InstanceType<ExpoFileSystemModule["File"]> | null {
  const fs = getFileSystem();
  if (!fs) return null;

  try {
    return new fs.File(fs.Paths.document, LINKEX_AUTH_FILE_NAME);
  } catch {
    return null;
  }
}

let cachedAuth: LinkexAuth | null = null;
let loadPromise: Promise<void> | null = null;
/** save / clear が走るたびに増やし、読み込み結果での上書きを防ぐ */
let mutationVersion = 0;

/** 同期的に現在の保存済み認証を返す（クライアントの `auth: () => ...` 用） */
export function getCachedLinkexAuth(): LinkexAuth | null {
  return cachedAuth;
}

/** `Authorization: Bearer <token>` のヘッダ値。未ログインなら undefined */
export function getLinkexAuthorizationHeader(): string | undefined {
  if (!cachedAuth) return undefined;
  const header = toBearerHeader(cachedAuth.token);
  return header.length > 0 ? header : undefined;
}

/** メモリ上の認証状態（未ログイン / 期限切れ / 有効） */
export function getCachedLinkexAuthStatus(
  nowMs: number = Date.now(),
): LinkexAuthStatus {
  return getLinkexAuthStatus(cachedAuth, nowMs);
}

/**
 * Linkex クライアントへ渡す認証コールバック一式。
 * Linkex クライアントを生成するすべての箇所（media-resolver / adapter）で同じ設定を使う。
 */
export function createLinkexAuthConfig(): {
  auth: () => { authorization: string } | undefined;
  authStatus: () => LinkexAuthStatus;
} {
  return {
    auth: () => {
      const authorization = getLinkexAuthorizationHeader();
      return authorization ? { authorization } : undefined;
    },
    authStatus: () => getCachedLinkexAuthStatus(),
  };
}

async function readAuthFromDisk(): Promise<LinkexAuth | null> {
  const file = getAuthFile();
  if (!file) return null;

  try {
    if (!file.exists) return null;
    return parseLinkexAuthJson(await file.text());
  } catch (error) {
    console.warn(
      "Linkexのログイン情報の読み込みに失敗:",
      error instanceof Error ? error.name : typeof error,
    );
    return null;
  }
}

/**
 * 保存ファイルからメモリキャッシュへ認証を読み込む（初回のみディスクを見る）。
 * ファイル無し・破損時は未ログイン（null）として扱う。
 */
export function ensureLinkexAuthLoaded(): Promise<void> {
  if (!loadPromise) {
    loadPromise = (async () => {
      // すでに save / clear 済みならメモリ上の値が正（読み込み結果で上書きしない）
      if (mutationVersion > 0) return;

      const loaded = await readAuthFromDisk();

      // 読み込み中に save / clear されていたら、そちらの値を優先する
      if (mutationVersion > 0) return;

      cachedAuth = loaded;
    })();
  }

  return loadPromise;
}

let writeQueue: Promise<void> = Promise.resolve();

function enqueueWrite(task: () => Promise<void>): Promise<void> {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => undefined);
  return next;
}

async function writeAuthFile(auth: LinkexAuth): Promise<void> {
  const file = getAuthFile();
  if (!file) return;

  try {
    if (!file.exists) {
      file.create({ intermediates: true });
    }
    await file.write(JSON.stringify(auth));
  } catch (error) {
    console.warn(
      "Linkexのログイン情報の保存に失敗:",
      error instanceof Error ? error.name : typeof error,
    );
  }
}

async function deleteAuthFile(): Promise<void> {
  const file = getAuthFile();
  if (!file) return;

  try {
    if (file.exists) file.delete();
  } catch (error) {
    console.warn(
      "Linkexのログイン情報の削除に失敗:",
      error instanceof Error ? error.name : typeof error,
    );
  }
}

/**
 * 認証情報をメモリに反映し、linkex-auth.json へ直列に書き込む。
 * 連続で呼ばれても書き込みが衝突しないよう Promise チェーンで順番に書く。
 */
export function saveLinkexAuth(auth: LinkexAuth): Promise<void> {
  const parsed = LinkexAuthSchema.safeParse(auth);
  if (!parsed.success) {
    return Promise.reject(new Error("Linkexのログイン情報が正しくありません。"));
  }

  const snapshot: LinkexAuth = { ...parsed.data };
  mutationVersion += 1;
  cachedAuth = snapshot;

  return enqueueWrite(() => writeAuthFile(snapshot));
}

/** 保存済みの認証情報を消す（メモリは即時、ファイルは直列に削除） */
export function clearLinkexAuth(): Promise<void> {
  mutationVersion += 1;
  cachedAuth = null;

  return enqueueWrite(() => deleteAuthFile());
}

/**
 * localStorage `linkex_user_cache_v1` の生JSONを取り込み、保存用の LinkexAuth にして返す。
 * 取り出せなければ null（保存しない）。
 */
export async function saveLinkexAuthFromUserCache(
  raw: string | null | undefined,
  nowMs: number = Date.now(),
): Promise<LinkexAuth | null> {
  const parsed = parseLinkexUserCache(raw);
  if (!parsed) return null;

  const auth: LinkexAuth = { ...parsed, savedAtMs: nowMs };
  await saveLinkexAuth(auth);
  return auth;
}
