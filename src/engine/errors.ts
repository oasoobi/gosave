/** 対応するアダプタが登録されていないときに投げられる */
export class NoAdapterError extends Error {
  readonly hostname: string;

  constructor(hostname: string) {
    super(`No adapter found for ${hostname}`);
    this.name = "NoAdapterError";
    this.hostname = hostname;
  }
}
