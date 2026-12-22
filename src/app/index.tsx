import { Button, Host, Image } from "@expo/ui/swift-ui";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { PlatformColor, Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ResultsList } from "@/components/home/results-list";
import {
  SEARCH_BAR_HEIGHT,
  SearchBar,
} from "@/components/home/search-bar";
import { Icon } from "@/components/icon";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { VideoPlayerModal } from "@/components/video-player-modal";
import { Spacing } from "@/constants/theme";
import type { ScrapedItem } from "@/engine/types";
import { useScrape } from "@/hooks/use-scrape";
import { filterPlayableItems, findItemIndex } from "@/lib/swipe-navigation";
import { webViewLoader } from "@/scraper";
import { ScrapeWebViewHost } from "@/webview/ScrapeWebViewHost";
import { GlassView } from "expo-glass-effect";
import { GlassIconButton } from "@/components/ui/iconButton";
import { Link } from "expo-router";
import { SettingsButton } from "@/components/ui/settingsButton";
import { DownloadQueueButton } from "@/components/ui/downloadQueueButton";

function GlassButton({
  onPress,
  disabled,
  className,
  children,
}: {
  onPress?: () => void;
  disabled?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        transform: [{ scale: pressed ? 0.92 : 1 }],
      })}
    >
      <GlassView
        glassEffectStyle="regular"
        className={className}
        pointerEvents="none"
        isInteractive
      >
        <View className="flex-1 items-center justify-center">{children}</View>
      </GlassView>
    </Pressable>
  );
}

export default function HomeScreen() {
  const [value, setValue] = useState("");
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const {
    items,
    loading,
    error,
    history,
    scrape,
    removeHistoryItem,
    clearAllHistory,
  } = useScrape();

  // 再生できる動画だけをスワイプの対象にする（写真のみのアイテムは飛ばす）
  const playableItems = useMemo(() => filterPlayableItems(items), [items]);

  const safeAreaInsets = useSafeAreaInsets();
  const restingBottom = safeAreaInsets.bottom + Spacing.one + Spacing.two;

  const handleSubmit = (override?: string) => {
    const input = (override ?? value).trim();
    if (!input || loading) return;

    setValue(input);
    void scrape(input);
  };

  const openItem = useCallback(
    (item: ScrapedItem) => {
      if (!item.mediaUrl) return;
      const index = findItemIndex(playableItems, item);
      if (index >= 0) setSelectedIndex(index);
    },
    [playableItems],
  );

  const closePlayer = useCallback(() => setSelectedIndex(null), []);

  // 再生中に検索結果が入れ替わったときは、選択位置を範囲内/閉じるに寄せる
  useEffect(() => {
    if (selectedIndex === null) return;
    if (playableItems.length === 0) {
      setSelectedIndex(null);
    } else if (selectedIndex >= playableItems.length) {
      setSelectedIndex(playableItems.length - 1);
    }
  }, [playableItems.length, selectedIndex]);

  return (
    <View className="flex-1 items-center bg-background">
      <ThemedView className="w-[94%] pt-[16%] flex flex-row items-center justify-between">
        <ThemedText type="subtitle">GoSave</ThemedText>
        <View className="flex flex-row items-center gap-2">
          <DownloadQueueButton />
          <SettingsButton />
        </View>
      </ThemedView>

      <ResultsList
        items={items}
        loading={loading}
        error={error}
        bottomInset={restingBottom + SEARCH_BAR_HEIGHT + Spacing.four}
        onSelectItem={openItem}
      />

      <SearchBar
        value={value}
        onChangeText={setValue}
        onSubmit={handleSubmit}
        history={history}
        onRemoveHistory={(url) => void removeHistoryItem(url)}
        onClearHistory={() => void clearAllHistory()}
        restingBottom={restingBottom}
      />

      {selectedIndex !== null && playableItems.length > 0 && (
        <VideoPlayerModal
          items={playableItems}
          index={selectedIndex}
          onIndexChange={setSelectedIndex}
          onClose={closePlayer}
        />
      )}

      {/* gofile.io などの webview モード用(非表示) */}
      <ScrapeWebViewHost loader={webViewLoader} />
    </View>
  );
}
