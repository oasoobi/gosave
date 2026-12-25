import { Platform } from "react-native";
import { requireOptionalNativeModule } from "expo-modules-core";

export type MultiShareNativeResult = {
  /** 共有シートで実際に共有操作が完了したか（キャンセルで閉じたときは false） */
  completed: boolean;
  /** 共有シートに渡したファイル数 */
  sharedCount: number;
  /** 存在しないなどで除外したファイル数 */
  skippedCount: number;
};

export type MultiShareNativeModule = {
  isAvailable(): boolean;
  shareMultipleFiles(uris: string[]): Promise<MultiShareNativeResult>;
};

/**
 * iOS 用のローカル Expo Module（modules/multi-share）。
 * ネイティブにリンクされていない環境（Web・Android・モジュール追加前にビルドしたバイナリ・Expo Go など）では null になる。
 */
const MultiShare: MultiShareNativeModule | null =
  Platform.OS === "ios"
    ? requireOptionalNativeModule<MultiShareNativeModule>("MultiShare")
    : null;

/** 複数 URL を1回の共有シートで共有するネイティブモジュールが使えるか。 */
export function isMultiShareNativeAvailable(): boolean {
  return (
    MultiShare !== null &&
    typeof MultiShare.shareMultipleFiles === "function"
  );
}

/**
 * 複数のローカルファイル URI を1回のネイティブ共有シートで共有する。
 * モジュールが使えない場合は例外を投げるので、呼び出し側でフォールバックすること。
 */
export async function shareMultipleFilesWithNativeSheet(
  uris: string[],
): Promise<MultiShareNativeResult> {
  if (!MultiShare || typeof MultiShare.shareMultipleFiles !== "function") {
    throw new Error("MultiShare native module is not available");
  }
  return MultiShare.shareMultipleFiles(uris);
}

export default MultiShare;
