import { GlassView } from "expo-glass-effect";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Image,
  StyleSheet,
  View,
  Pressable,
} from 'react-native';
import {
  Host,
  ContextMenu,
  Button,
} from "@expo/ui/swift-ui";
import { RNHostView } from "@expo/ui/swift-ui";
import React, { useState } from 'react';
import Animated, {
  useAnimatedKeyboard,
  useAnimatedStyle,
} from 'react-native-reanimated';
import { Spacing } from '@/constants/theme';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '@/hooks/use-theme';
import { ThemedView } from "@/components/themed-view";
import { ThemedText } from "@/components/themed-text";
import { ThemedTextInput } from "@/components/themed-text-input";
import type { ScrapedItem } from "@/engine/types";
import { engine, webViewLoader } from "@/scraper";
import { ScrapeWebViewHost } from "@/webview/ScrapeWebViewHost";
import { VideoThumbnail } from "@/components/video-thumbnail";
import { Alert } from "react-native";
import { File, Paths } from "expo-file-system";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import { VideoPlayerModal } from "@/components/video-player-modal";

const INPUT_HEIGHT = 44;

function fitImageSize(
  width: number,
  height: number,
  maxWidth = 300,
  maxHeight = 400
) {
  const ratio = Math.min(
    maxWidth / width,
    maxHeight / height
  );

  return {
    width: Math.round(width * ratio),
    height: Math.round(height * ratio),
  };
}

export default function HomeScreen() {
  const [value, setValue] = useState('');
  const [items, setItems] = useState<ScrapedItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [generatedImages, setGeneratedImages] = useState<
    Record<string, string>
    >({});
  const [previewSizes, setPreviewSizes] = useState<
    Record<string, { width: number; height: number }>
    >({});
  const updatePreviewSize = (
    id: string,
    width: number,
    height: number
  ) => {
    setPreviewSizes((prev) => ({
      ...prev,
      [id]: fitImageSize(width, height),
    }));
  };
  const [selectedItem, setSelectedItem] =
    useState<ScrapedItem | null>(null);

  const safeAreaInsets = useSafeAreaInsets();
  const theme = useTheme();

  const keyboard = useAnimatedKeyboard();

  const restingBottom = safeAreaInsets.bottom + Spacing.one + Spacing.two;

  const bottomStyle = useAnimatedStyle(() => ({
    // キーボードが出ている間は、キーボードの上に Spacing.two 空けて載せる。
    // 出ていない間は通常の位置。
    bottom: Math.max(restingBottom, keyboard.height.value + Spacing.two),
  }));

  const handleSubmit = async () => {
    const input = value.trim();

    if (!input || loading) return;

    Keyboard.dismiss();
    setLoading(true);
    setError(null);
    setItems([]);

    try {
      const result = await engine.scrape(input);

      setItems(result.items);

      if (result.items.length === 0) {
        setError("動画が見つかりませんでした");
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "取得に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const renderItem = ({ item }: { item: ScrapedItem }) => (
  <Pressable
      style={styles.row}
      onPress={() => {
        if (item.mediaUrl) {
          setSelectedItem(item);
        }
      }}
    ><View style={styles.row}>
      <Host matchContents>
        <ContextMenu>
          <ContextMenu.Trigger>
            <RNHostView matchContents>
              {item.image ? (
                <Image
                  source={{ uri: item.image }}
                  style={styles.thumb}
                />
              ) : item.mediaUrl ? (
                <VideoThumbnail uri={item.mediaUrl} />
              ) : (
                <View style={styles.thumb} />
              )}
            </RNHostView>
          </ContextMenu.Trigger>

          <ContextMenu.Preview>
            <RNHostView matchContents>
              {(() => {
                const size = previewSizes[item.id] ?? {
                  width: 300,
                  height: 300,
                };

                const uri = item.image ?? generatedImages[item.id];

                return (
                  <View
                    style={{
                      width: size.width,
                      height: size.height,
                      backgroundColor: "#111",
                      borderRadius: 20,
                      overflow: "hidden",
                    }}
                  >
                    {uri ? (
                      <Image
                        source={{ uri }}
                        style={StyleSheet.absoluteFill}
                        resizeMode="contain"
                      />
                    ) : item.mediaUrl ? (
                      <VideoThumbnail
                        uri={item.mediaUrl}
                        width={300}
                        height={400}
                        onGenerated={(generatedUri, width, height) => {
                          setGeneratedImages((prev) => ({
                            ...prev,
                            [item.id]: generatedUri,
                          }));

                          if (width && height) {
                            updatePreviewSize(item.id, width, height);
                          }
                        }}
                      />
                    ) : null}
                  </View>
                );
              })()}
            </RNHostView>
          </ContextMenu.Preview>

          <ContextMenu.Items>
            <Button
              label="リンクをコピー"
              systemImage="doc.on.doc"
              onPress={() => console.log(item.mediaUrl)}
            />

            <Button
              label="ページを開く"
              systemImage="safari"
              onPress={() => console.log(item.pageUrl)}
            />

            <Button
              label="画像を保存"
              systemImage="square.and.arrow.down"
              onPress={() => {
                const uri = item.image ?? generatedImages[item.id];
                void saveImage(uri);
              }}
            />

            <Button
              label="共有"
              systemImage="square.and.arrow.up"
              onPress={() => {
                const uri = item.image ?? generatedImages[item.id];
                void shareImage(uri);
              }}
            />
          </ContextMenu.Items>
        </ContextMenu>
      </Host>

      <View style={styles.rowText}>
        <ThemedText numberOfLines={2}>{item.title}</ThemedText>
        <ThemedText style={styles.rowSub}>
          {item.mediaUrl ? "動画URLあり" : "動画URLなし"}
        </ThemedText>
      </View>
      </View>
    </Pressable>
  );

  async function getImageFile(uri?: string | null) {
    if (!uri) {
      throw new Error("Image URI is undefined");
    }

    if (uri.startsWith("file://")) {
      return new File(uri);
    }

    const pathname = new URL(uri).pathname;
    const extension = pathname.split(".").pop()?.toLowerCase();

    const ext = ["jpg", "jpeg", "png", "webp", "gif"].includes(extension ?? "")
      ? extension!
      : "jpg";

    return File.downloadFileAsync(
      uri,
      new File(Paths.cache, `gosave-${Date.now()}.${ext}`)
    );
  }

  async function saveImage(uri?: string | null) {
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

  async function shareImage(uri?: string | null) {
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

  return (
    <View style={[styles.container, { backgroundColor: theme.background }]}>
      <ThemedView style={{ width: "94%", paddingTop: "16%" }}>
        <ThemedText type="subtitle">GoSave</ThemedText>
      </ThemedView>

      {/* Results */}
      <View style={styles.results}>
        {loading && (
          <View style={styles.status}>
            <ActivityIndicator />
          </View>
        )}

        {!loading && error && (
          <ThemedText style={styles.status}>{error}</ThemedText>
        )}

        {!loading && !error && items.length > 0 && (
          <ThemedText style={styles.rowSub}>{items.length}件</ThemedText>
        )}

        <FlatList
          data={items}
          keyExtractor={(item, index) => `${item.id}-${index}`}
          renderItem={renderItem}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="interactive"
          contentContainerStyle={{
            paddingBottom: restingBottom + INPUT_HEIGHT + Spacing.four,
          }}
        />
      </View>

      {/* Bottom Search */}
      <Animated.View style={[styles.bottomContainer, bottomStyle]}>
        <GlassView
          glassEffectStyle="regular"
          isInteractive
          style={styles.glassContainer}
        >
          <ThemedTextInput
            value={value}
            onChangeText={setValue}
            onSubmitEditing={handleSubmit}
            placeholder="Gofileのリンクを入力..."
            clearButtonMode="while-editing"
            returnKeyType="done"
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.input}
          />
        </GlassView>
      </Animated.View>

      {selectedItem && (
        <VideoPlayerModal
          key={selectedItem.id}
          item={selectedItem}
          onClose={() => setSelectedItem(null)}
        />
      )}
      {/* gofile.io などの webview モード用(非表示) */}
      <ScrapeWebViewHost loader={webViewLoader} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
  },
  results: {
    flex: 1,
    width: "94%",
    marginTop: Spacing.two,
  },
  status: {
    paddingVertical: Spacing.two,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
  thumb: {
    width: 56,
    height: 56,
    borderRadius: 8,
    backgroundColor: 'rgba(128,128,128,0.2)',
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowSub: {
    fontSize: 12,
    opacity: 0.6,
  },
  bottomContainer: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
    paddingHorizontal: '3%',
  },
  glassContainer: {
    borderRadius: 22,
    paddingHorizontal: 16,
    height: INPUT_HEIGHT,
    width: "100%",
    justifyContent: 'center',
  },
  input: {
    flex: 1,
    width: "100%",
    fontSize: 16,
    backgroundColor: 'transparent',
  },
});
