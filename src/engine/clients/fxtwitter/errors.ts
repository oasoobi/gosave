/** FxEmbed API v2 の取得失敗・応答異常を表すエラー */
export class FxTwitterApiError extends Error {
  readonly code?: number;

  constructor(message: string, options: { code?: number } = {}) {
    super(message);
    this.name = "FxTwitterApiError";
    this.code = options.code;
  }
}
