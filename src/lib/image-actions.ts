import { File, Paths } from "expo-file-system";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import { Alert } from "react-native";

const SUPPORTED_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif"];

type ResolvedImageFile = {
  file: File;
  /** Caches に新規ダウンロードした一時ファイルなら true（元の file:// は消さない） */
  temporary: boolean;
};

async function getImageFile(uri?: string | null): Promise<ResolvedImageFile> {
  if (!uri) {
    throw new Error("Image URI is undefined");
  }

  if (uri.startsWith("file://")) {
    return { file: new File(uri), temporary: false };
  }

  const pathname = new URL(uri).pathname;
  const extension = pathname.split(".").pop()?.toLowerCase();

  const ext = SUPPORTED_EXTENSIONS.includes(extension ?? "")
    ? extension!
    : "jpg";

  const file = await File.downloadFileAsync(
    uri,
    new File(Paths.cache, `gosave-${Date.now()}.${ext}`)
  );

  return { file, temporary: true };
}

async function deleteTemporaryImage(file: File | undefined, temporary: boolean) {
  if (!file || !temporary) return;

  try {
    if (file.exists) file.delete();
  } catch (error) {
    console.warn("Image temp file cleanup failed:", error);
  }
}

export async function saveImage(uri?: string | null) {
  if (!uri) {
    Alert.alert("画像がありません", "画像の生成が完了していません。");
    return;
  }

  let file: File | undefined;
  let temporary = false;

  try {
    const resolved = await getImageFile(uri);
    file = resolved.file;
    temporary = resolved.temporary;

    const permission = await requestPermissionsAsync();

    if (permission.status !== "granted") {
      Alert.alert("権限が必要です", "写真への保存を許可してください。");
      return;
    }

    await Asset.create(file.uri);
    Alert.alert("保存完了", "写真アプリに保存しました。");
  } catch (error) {
    console.error(error);
    Alert.alert("保存失敗", "画像を保存できませんでした。");
  } finally {
    await deleteTemporaryImage(file, temporary);
  }
}

export async function shareImage(uri?: string | null) {
  if (!uri) {
    Alert.alert("画像がありません", "画像の生成が完了していません。");
    return;
  }

  let file: File | undefined;
  let temporary = false;

  try {
    const resolved = await getImageFile(uri);
    file = resolved.file;
    temporary = resolved.temporary;

    if (!(await Sharing.isAvailableAsync())) return;

    await Sharing.shareAsync(file.uri, {
      mimeType: "image/jpeg",
      dialogTitle: "画像を共有",
    });
  } catch (error) {
    console.error(error);
    Alert.alert("共有失敗", "画像を共有できませんでした。");
  } finally {
    await deleteTemporaryImage(file, temporary);
  }
}
