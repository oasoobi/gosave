
import React, { useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  VideoView,
  useVideoPlayer,
} from "expo-video";
import { File, Paths } from "expo-file-system";
import * as MediaLibrary from "expo-media-library/legacy";
import type { ScrapedItem } from "@/engine/types";
import { GlassView } from "expo-glass-effect";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ThemedText } from "./themed-text";

type Props = {
  item: ScrapedItem;
  onClose: () => void;
};

export function VideoPlayerModal({ item, onClose }: Props) {
  const [downloading, setDownloading] = useState(false);

  const player = useVideoPlayer({uri: item.mediaUrl!, headers: item.mediaHeaders}, (player) => {
    player.play();
  });

  const handleDownload = async () => {
    if (!item.mediaUrl || downloading) return;

    setDownloading(true);

    try {
      const pathname = new URL(item.mediaUrl).pathname;
      if (/\.m3u8$/i.test(pathname)) {
        Alert.alert("未対応の形式です", "m3u8形式の動画はまだ保存できません。");
        return;
      }
      const extension =
        pathname.match(/\.(mp4|mov|m4v|webm)$/i)?.[1] ?? "mp4";

      const safeId = item.id.replace(/[^A-Za-z0-9_-]/g, "_");

      const destination = new File(
        Paths.cache,
        `gosave-${safeId}.${extension}`
      );

      if (destination.exists) destination.delete();


      const file = await File.downloadFileAsync(
        item.mediaUrl,
        destination,
        { headers: item.mediaHeaders }
      );

      const permission =
        await MediaLibrary.requestPermissionsAsync(false, ["video"]);

      if (!permission.granted) {
        Alert.alert("権限が必要です", "動画の保存を許可してください。");
        return;
      }

      await MediaLibrary.createAssetAsync(file.uri);

      Alert.alert("保存完了", "動画を写真アプリに保存しました。");
    } catch (error) {
      console.error("Video download failed:", error);
      Alert.alert("ダウンロード失敗", "動画を保存できませんでした。");
    } finally {
      setDownloading(false);
    }
  };
  const insets = useSafeAreaInsets();

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View style={styles.container}>
        <View style={styles.videoContainer}>
          <VideoView
            player={player}
            style={styles.video}
            contentFit="contain"
            nativeControls
          />
        </View>

        <View
          pointerEvents="box-none"
          style={StyleSheet.absoluteFill}
        >
          <GlassView
            glassEffectStyle="regular"
            isInteractive
            style={[
              styles.header,
              { top: insets.top + 8 },
            ]}
          >
            <Pressable onPress={onClose} style={styles.headerButton}>
              <ThemedText style={styles.headerButtonText}>
                閉じる
              </ThemedText>
            </Pressable>

            <ThemedText numberOfLines={1} style={styles.headerTitle}>
              {item.title}
            </ThemedText>

            <Pressable
              onPress={handleDownload}
              disabled={downloading}
              style={styles.headerButton}
            >
              {downloading ? (
                <ActivityIndicator />
              ) : (
                <ThemedText>
                  保存
                </ThemedText>
              )}
            </Pressable>
          </GlassView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
  },
  videoContainer: {
    ...StyleSheet.absoluteFill,
    justifyContent: "center",
    alignItems: "center",
  },
  header: {
    position: "absolute",
    left: 16,
    right: 16,
    zIndex: 10,
    minHeight: 56,
    borderRadius: 28,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  headerButton: {
    minWidth: 48,
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
  },

  headerTitle: {
    flex: 1,
    textAlign: "center",
    marginHorizontal: 8,
  },

  video: {
    width: "100%",
    height: "100%",
  },
});
