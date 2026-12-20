import { File, Paths } from "expo-file-system";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import { Alert } from "react-native";

const SUPPORTED_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "gif"];

async function getImageFile(uri?: string | null) {
  if (!uri) {
    throw new Error("Image URI is undefined");
  }

  if (uri.startsWith("file://")) {
    return new File(uri);
  }

  const pathname = new URL(uri).pathname;
  const extension = pathname.split(".").pop()?.toLowerCase();

  const ext = SUPPORTED_EXTENSIONS.includes(extension ?? "")
    ? extension!
    : "jpg";

  return File.downloadFileAsync(
    uri,
    new File(Paths.cache, `gosave-${Date.now()}.${ext}`)
  );
}

export async function saveImage(uri?: string | null) {
  if (!uri) {
    Alert.alert("画像がありません", "画像の生成が完了していません。");
    return;
  }

  try {
    const file = await getImageFile(uri);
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
  }
}

export async function shareImage(uri?: string | null) {
  if (!uri) {
    Alert.alert("画像がありません", "画像の生成が完了していません。");
    return;
  }

  try {
    const file = await getImageFile(uri);

    if (!(await Sharing.isAvailableAsync())) return;

    await Sharing.shareAsync(file.uri, {
      mimeType: "image/jpeg",
      dialogTitle: "画像を共有",
    });
  } catch (error) {
    console.error(error);
    Alert.alert("共有失敗", "画像を共有できませんでした。");
  }
}
