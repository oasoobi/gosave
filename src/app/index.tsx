import { Button, Host } from "@expo/ui/swift-ui";
import React, { useCallback, useState } from "react";
import { View } from "react-native";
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
import { webViewLoader } from "@/scraper";
import { ScrapeWebViewHost } from "@/webview/ScrapeWebViewHost";

export default function HomeScreen() {
  const [value, setValue] = useState("");
  const [selectedItem, setSelectedItem] = useState<ScrapedItem | null>(null);
  const {
    items,
    loading,
    error,
    history,
    scrape,
    removeHistoryItem,
    clearAllHistory,
  } = useScrape();

  const safeAreaInsets = useSafeAreaInsets();
  const restingBottom = safeAreaInsets.bottom + Spacing.one + Spacing.two;

  const handleSubmit = (override?: string) => {
    const input = (override ?? value).trim();
    if (!input || loading) return;

    setValue(input);
    void scrape(input);
  };

  const openItem = useCallback((item: ScrapedItem) => {
    if (item.mediaUrl) setSelectedItem(item);
  }, []);

  return (
    <View className="flex-1 items-center bg-background">
      <ThemedView className="w-[94%] pt-[16%]">
        <ThemedText type="subtitle">GoSave</ThemedText>
        <Host>
          <Button>
            <Icon name="gearshape" size={18} />
          </Button>
        </Host>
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
