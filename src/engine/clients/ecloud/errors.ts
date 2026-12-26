/**
 * Ecloud クライアントのエラー型。
 *
 * 注意: アクセストークン・ユーザーIDなどの値は、ログやエラーメッセージに
 * 絶対に含めない。
 */

/** Ecloud API がエラーを返したときの例外（メッセージは利用者向けの日本語） */
export class EcloudApiError extends Error {
  /** サーバーの code（通信自体に失敗したときは undefined） */
  readonly code?: number;
  /** サーバーが返した元の msg（参考情報） */
  readonly serverMessage?: string;

  constructor(
    message: string,
    options: { code?: number; serverMessage?: string } = {},
  ) {
    super(message);
    this.name = "EcloudApiError";
    this.code = options.code;
    this.serverMessage = options.serverMessage;
  }
}

/** 共有コードから共有リソースが見つからなかったとき（data: null） */
export class EcloudNotFoundError extends EcloudApiError {
  constructor(
    message = "Ecloudの共有リンクが見つかりませんでした。リンクが削除されたか、URLが正しいか確認してください。",
  ) {
    super(message);
    this.name = "EcloudNotFoundError";
  }
}

/**
 * 共有リソースは見つかったが動画 URL が取れなかったときのエラー。
 * 呼び出し側が EcloudApiError の一種として扱えるようサブクラスにしている。
 */
export class EcloudEmptyUrlError extends EcloudApiError {
  constructor(
    message = "Ecloudの動画URLを取得できませんでした。動画が削除された可能性があります。",
  ) {
    super(message);
    this.name = "EcloudEmptyUrlError";
  }
}
