/**
 * Linkex クライアントのエラー型。
 *
 * 注意: トークン・リフレッシュトークン・署名キーの値は、ログやエラーメッセージに
 * 絶対に含めない。
 */

/** Linkex API がエラーを返したときの例外（メッセージは利用者向けの日本語） */
export class LinkexApiError extends Error {
  /** サーバーの code（通信自体に失敗したときは undefined） */
  readonly code?: number;
  /** サーバーが返した元の message（参考情報） */
  readonly serverMessage?: string;

  constructor(
    message: string,
    options: { code?: number; serverMessage?: string } = {},
  ) {
    super(message);
    this.name = "LinkexApiError";
    this.code = options.code;
    this.serverMessage = options.serverMessage;
  }
}

/**
 * `/file/get` が code: 0 でも url が空だったときのエラー。
 * 呼び出し側（resolveMediaSource）が「リフレッシュして再試行できる失敗」と
 * 判別できるよう、LinkexApiError のサブクラスにしている。
 */
export class LinkexEmptyUrlError extends LinkexApiError {
  constructor(message: string) {
    super(message);
    this.name = "LinkexEmptyUrlError";
  }
}

/** 署名キー（EXPO_PUBLIC_LINKEX_SIGN_KEY）が設定されていないときのメッセージ */
export const LINKEX_SIGN_KEY_MISSING_MESSAGE =
  "Linkexの署名キーが設定されていません（EXPO_PUBLIC_LINKEX_SIGN_KEY）。";

/**
 * 署名必須の API（`/file/get` と `/api/auth/v1/token/refresh`）を、
 * 署名キー未設定のまま呼んだときのエラー。LinkexApiError でもあるので、
 * 既存のエラーハンドリング（instanceof LinkexApiError）のまま扱える。
 */
export class LinkexSignKeyMissingError extends LinkexApiError {
  constructor() {
    super(LINKEX_SIGN_KEY_MISSING_MESSAGE);
    this.name = "LinkexSignKeyMissingError";
  }
}
