import { GlassView } from "expo-glass-effect";
import {
  ActivityIndicator,
  FlatList,
  Keyboard,
  Image,
  StyleSheet,
  View,
  Pressable,
  useWindowDimensions,
} from 'react-native';
import {
  Host,
  ContextMenu,
  Button,
  Picker,
  Text as SwiftText
} from "@expo/ui/swift-ui";
import { pickerStyle, tag } from "@expo/ui/swift-ui/modifiers";
import { RNHostView } from "@expo/ui/swift-ui";
import React, { useEffect, useState } from 'react';
import {
  addHistory,
  clearHistory,
  loadHistory,
  removeHistory,
} from "@/lib/link-history";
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
import type { ScrapedItem, ScraperAdapter } from "@/engine/types";
import { engine, webViewLoader } from "@/scraper";
import { ScrapeWebViewHost } from "@/webview/ScrapeWebViewHost";
import { VideoThumbnail } from "@/components/video-thumbnail";
import { Alert } from "react-native";
import { File, Paths } from "expo-file-system";
import { Asset, requestPermissionsAsync } from "expo-media-library";
import * as Sharing from "expo-sharing";
import { VideoPlayerModal } from "@/components/video-player-modal";
import { NoAdapterError } from "@/engine/errors";
import { chooseAdapter } from "@/lib/choose-adapter";

type ViewMode = "list" | "grid";

const INPUT_HEIGHT = 44;
const GRID_GAP = 8;
const CONTENT_WIDTH_RATIO = 0.94; // styles.results の width "94%" と合わせる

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
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const { width: windowWidth } = useWindowDimensions();

  const tileWidth = Math.floor(
    (windowWidth * CONTENT_WIDTH_RATIO - GRID_GAP) / 2
  );
  const tileHeight = Math.round((tileWidth * 9) / 16);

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
  const [history, setHistory] = useState<string[]>([]);
  const [inputFocused, setInputFocused] = useState(false);

  useEffect(() => {
    loadHistory().then(setHistory);
  }, []);

  const safeAreaInsets = useSafeAreaInsets();
  const theme = useTheme();

  const keyboard = useAnimatedKeyboard();

  const restingBottom = safeAreaInsets.bottom + Spacing.one + Spacing.two;

  const bottomStyle = useAnimatedStyle(() => ({
    // キーボードが出ている間は、キーボードの上に Spacing.two 空けて載せる。
    // 出ていない間は通常の位置。
    bottom: Math.max(restingBottom, keyboard.height.value + Spacing.two),
  }));

  const handleSubmit = async (override?: string) => {
    const input = (override ?? value).trim();

    if (!input || loading) return;

    setValue(input);
    setInputFocused(false);
    Keyboard.dismiss();
    setLoading(true);
    setError(null);
    setItems([]);

    try {
      let adapter: ScraperAdapter | undefined;
      let result;

      try {
        result = await engine.scrape(input);
      } catch (e) {
        if (!(e instanceof NoAdapterError)) throw e;

        const chosen = await chooseAdapter(e.hostname);
        if (!chosen) return; // キャンセル（finally で loading は戻る）

        adapter = chosen;
        result = await engine.scrape(input, { adapter });
      }

      setItems(result.items);

      if (result.items.length === 0) {
        setError("動画が見つかりませんでした");
      } else {
        // 手動選択で成功したアダプタは、アプリ起動中は使い回す
        if (adapter) engine.registerAdapter(adapter);
        // 成功したリンクだけ履歴に残す
        setHistory(await addHistory(history, input));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "取得に失敗しました");
    } finally {
      setLoading(false);
    }
  };

  const openItem = (item: ScrapedItem) => {
    if (item.mediaUrl) setSelectedItem(item);
  };

  const renderThumbnail = (
    item: ScrapedItem,
    size: { width: number; height: number },
    radius: number
  ) => {
    const thumbStyle = {
      width: size.width,
      height: size.height,
      borderRadius: radius,
      backgroundColor: "rgba(128,128,128,0.2)",
      overflow: "hidden" as const,
    };

    return (
      <Host matchContents>
        <ContextMenu>
          <ContextMenu.Trigger>
            <RNHostView matchContents>
              {item.image ? (
                <Image
                  source={{ uri: item.image }}
                  style={thumbStyle}
                  resizeMode="cover"
                />
              ) : item.mediaUrl ? (
                <VideoThumbnail
                  uri={item.mediaUrl}
                  style={thumbStyle}
                  onGenerated={(generatedUri, w, h) => {
                    setGeneratedImages((prev) => ({ ...prev, [item.id]: generatedUri }));
                    updatePreviewSize(item.id, w, h);
                  }}
                />
              ) : (
                <View style={thumbStyle} />
              )}
            </RNHostView>
          </ContextMenu.Trigger>

          <ContextMenu.Preview>
            <RNHostView matchContents>
              {(() => {
                const previewSize = previewSizes[item.id] ?? { width: 300, height: 300 };
                const uri = item.image ?? generatedImages[item.id];

                return (
                  <View
                    style={{
                      width: previewSize.width,
                      height: previewSize.height,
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
    );
  };

  const renderItem = ({ item }: { item: ScrapedItem }) => {
    if (viewMode === "grid") {
      return (
        <Pressable
          style={{ width: tileWidth, marginBottom: GRID_GAP * 2 }}
          onPress={() => openItem(item)}
        >
          {renderThumbnail(item, { width: tileWidth, height: tileHeight }, 14)}
          <ThemedText numberOfLines={2} style={styles.tileTitle}>
            {item.title}
          </ThemedText>
        </Pressable>
      );
    }

    return (
      <Pressable style={styles.row} onPress={() => openItem(item)}>
        {renderThumbnail(item, { width: 56, height: 56 }, 8)}
        <View style={styles.rowText}>
          <ThemedText numberOfLines={2}>{item.title}</ThemedText>
          <ThemedText style={styles.rowSub}>
            {item.mediaUrl ? "動画URLあり" : "動画URLなし"}
          </ThemedText>
        </View>
      </Pressable>
    );
  };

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
          <View style={styles.resultsHeader}>
            <ThemedText style={styles.rowSub}>{items.length}件</ThemedText>

            <Host style={styles.modePicker}>
              <Picker
                modifiers={[pickerStyle("segmented")]}
                selection={viewMode}
                onSelectionChange={(selection) => setViewMode(selection as ViewMode)}
              >
                <SwiftText modifiers={[tag("list")]}>リスト</SwiftText>
                <SwiftText modifiers={[tag("grid")]}>タイル</SwiftText>
              </Picker>
            </Host>
          </View>
        )}

        <FlatList
          key={viewMode}
          data={items}
          numColumns={viewMode === "grid" ? 2 : 1}
          columnWrapperStyle={viewMode === "grid" ? { gap: GRID_GAP } : undefined}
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
        {inputFocused && history.length > 0 && (
          <GlassView glassEffectStyle="regular" style={styles.historyPanel}>
            <View style={styles.historyHeader}>
              <ThemedText style={styles.rowSub}>履歴</ThemedText>
              <Pressable
                hitSlop={8}
                onPress={async () => setHistory(await clearHistory())}
              >
                <ThemedText style={styles.rowSub}>すべて削除</ThemedText>
              </Pressable>
            </View>
            <FlatList
              data={history}
              keyExtractor={(url) => url}
              keyboardShouldPersistTaps="always"
              style={{ maxHeight: 220 }}
              renderItem={({ item: url }) => (
                <View style={styles.historyRow}>
                  <Pressable
                    style={{ flex: 1 }}
                    onPress={() => handleSubmit(url)}
                  >
                    <ThemedText numberOfLines={1} style={styles.historyText}>
                      {url}
                    </ThemedText>
                  </Pressable>
                  <Pressable
                    hitSlop={8}
                    onPress={async () => setHistory(await removeHistory(history, url))}
                  >
                    <ThemedText style={styles.rowSub}>✕</ThemedText>
                  </Pressable>
                </View>
              )}
            />
          </GlassView>
        )}
        <GlassView
          glassEffectStyle="regular"
          isInteractive
          style={styles.glassContainer}
        >
          <ThemedTextInput
            value={value}
            onChangeText={setValue}
            onSubmitEditing={() => handleSubmit()}
            placeholder="Gofileのリンクを入力..."
            clearButtonMode="while-editing"
            returnKeyType="done"
            autoCapitalize="none"
            autoCorrect={false}
            onFocus={() => setInputFocused(true)}
            onBlur={() => setInputFocused(false)}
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
  resultsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 6,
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
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowSub: {
    fontSize: 12,
    opacity: 0.6,
  },
  tileTitle: {
    fontSize: 13,
    marginTop: 6,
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
  historyPanel: {
    width: "100%",
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 10,
    marginBottom: Spacing.two,
  },
  historyHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingBottom: 6,
  },
  historyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingVertical: 8,
  },
  historyText: {
    fontSize: 14,
  },
  modePicker: {
    width: 112,
    height: 32,
  },
});
