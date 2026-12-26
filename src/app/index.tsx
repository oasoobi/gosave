import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, Keyboard, View } from "react-native";
import { useNavigation } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { CollectionMenuButton, type CollectionMenuAction } from "@/components/collection-menu-button";
import { HeaderActionCapsule } from "@/components/home/header-action-capsule";
import { ResultsList } from "@/components/home/results-list";
import {
  SEARCH_BAR_HEIGHT,
  SearchBar,
} from "@/components/home/search-bar";
import {
  SelectionBottomBar,
  type SelectionBarAction,
} from "@/components/selection/selection-bottom-bar";
import { SelectionTopBar } from "@/components/selection/selection-top-bar";
import { ShareProgressPill } from "@/components/selection/share-progress-pill";
import { ThemedText } from "@/components/themed-text";
import { ThemedView } from "@/components/themed-view";
import { VideoPlayerModal } from "@/components/video-player-modal";
import { Spacing } from "@/constants/theme";
import { useDownloadQueue } from "@/contexts/DownloadQueueContext";
import { useSelectionMode } from "@/contexts/SelectionModeContext";
import type { ScrapedItem } from "@/engine/types";
import { useScrape } from "@/hooks/use-scrape";
import {
  initialHomeTabTapState,
  registerHomeTabTap,
} from "@/lib/home-tab-reset";
import { hasResolvableMedia } from "@/lib/media-source-rules";
import {
  areAllSelected,
  clearSelectedIds,
  formatBulkDownloadConfirmMessage,
  formatShareSkipNotice,
  getActiveDownloadUrls,
  planHomeDownload,
  planHomeShare,
  pruneSelectedIds,
  selectAllIds,
  toggleSelectedId,
  type ViewMode,
} from "@/lib/multi-select";
import {
  isBulkShareAvailable,
  shareHomeTargets,
} from "@/lib/multi-share";
import {
  createHomeShareTargets,
  summarizeMultiShareOutcome,
  type MultiShareProgressState,
} from "@/lib/multi-share-rules";
import { filterPlayableItems, findItemIndex } from "@/lib/swipe-navigation";
import { webViewLoader } from "@/scraper";
import { ScrapeWebViewHost } from "@/webview/ScrapeWebViewHost";
import { DownloadQueueButton } from "@/components/ui/downloadQueueButton";
import { SettingsButton } from "@/components/ui/settingsButton";

/**
 * NativeTabs のタブ画面用の最小限の navigation 型。
 * expo-router の NativeTabs は NativeTabNavigationEventMap で `tabPress` を
 * emit するが、useNavigation() の既定の型（RootParamList）には出てこないため。
 */
type NativeTabScreenNavigation = {
  addListener: (type: "tabPress", callback: () => void) => () => void;
  isFocused: () => boolean;
};

export default function HomeScreen() {
  const [value, setValue] = useState("");
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sharing, setSharing] = useState(false);
  const [shareProgress, setShareProgress] = useState<MultiShareProgressState | null>(null);
  const shareCancelRef = useRef(false);
  const shareAbortRef = useRef<AbortController | null>(null);

  const { addDownloads, queue } = useDownloadQueue();
  const { setSelectionModeActive } = useSelectionMode();

  const {
    items,
    loading,
    error,
    history,
    scrape,
    reset: resetScrape,
    removeHistoryItem,
    clearAllHistory,
  } = useScrape();
  const navigation = useNavigation();
  const homeTabTapStateRef = useRef(initialHomeTabTapState);

  // 再生できる動画だけをスワイプの対象にする（写真のみのアイテムは飛ばす）
  const playableItems = useMemo(() => filterPlayableItems(items), [items]);
  const itemIds = useMemo(() => items.map((item) => item.id), [items]);
  const allSelected = areAllSelected(selectedIds, itemIds);

  const safeAreaInsets = useSafeAreaInsets();
  const restingBottom = safeAreaInsets.bottom + Spacing.one + Spacing.two;
  const selectionBottomInset = safeAreaInsets.bottom + 96;

  // 画面のアンマウント時にタブバーを必ず戻す
  useEffect(
    () => () => {
      setSelectionModeActive(false);
    },
    [setSelectionModeActive],
  );

  // 結果が入れ替わったら、一覧に存在しない選択を落とす
  useEffect(() => {
    setSelectedIds((prev) => pruneSelectedIds(prev, itemIds));
  }, [itemIds]);

  const handleSubmit = (override?: string) => {
    const input = (override ?? value).trim();
    if (!input || loading) return;

    setValue(input);
    void scrape(input);
  };

  const openItem = useCallback(
    (item: ScrapedItem) => {
      // mediaUrl が空でも mediaSource（Linkex など）があれば再生できる
      if (!hasResolvableMedia(item)) return;
      const index = findItemIndex(playableItems, item);
      if (index >= 0) setSelectedIndex(index);
    },
    [playableItems],
  );

  const closePlayer = useCallback(() => setSelectedIndex(null), []);

  // ----------------------------------------
  // 複数選択モード
  // ----------------------------------------

  const enterSelectionMode = useCallback(() => {
    setSelectedIds(clearSelectedIds());
    setIsSelecting(true);
    setSelectionModeActive(true);
  }, [setSelectionModeActive]);

  const exitSelectionMode = useCallback(() => {
    setIsSelecting(false);
    setSelectionModeActive(false);
    setSelectedIds(clearSelectedIds());
  }, [setSelectionModeActive]);

  // ----------------------------------------
  // ホームタブ2連打リセット
  // ----------------------------------------

  // 一覧の表示と検索欄のリンクを初期状態に戻す。
  // 履歴・ダウンロードキュー・ライブラリ保存済み動画には触らない。
  const resetHome = useCallback(() => {
    // 共有処理中は進行中の共有を壊さないようリセットしない
    if (sharing) return;
    resetScrape();
    setValue("");
    setSelectedIndex(null);
    exitSelectionMode();
    Keyboard.dismiss();
  }, [exitSelectionMode, resetScrape, sharing]);

  // NativeTabs は「すでに選択中のタブの再タップ」でもネイティブから onTabSelected が飛び、
  // expo-router が対象タブへ tabPress を emit する（再タップとタブ切り替えは JS では
  // 同じ tabPress として届く）。タップ時点で既にホームにいるかどうかで判定し、
  // 他タブからホームへ戻る1タップ目ではリセットしない。
  useEffect(() => {
    const tabNavigation = navigation as unknown as NativeTabScreenNavigation;
    return tabNavigation.addListener("tabPress", () => {
      const wasHomeFocused = tabNavigation.isFocused();
      const result = registerHomeTabTap(homeTabTapStateRef.current, {
        wasHomeFocused,
        now: Date.now(),
      });
      homeTabTapStateRef.current = result.state;
      if (result.shouldReset) {
        resetHome();
      }
    });
  }, [navigation, resetHome]);

  const handleToggleSelect = useCallback((item: ScrapedItem) => {
    setSelectedIds((prev) => toggleSelectedId(prev, item.id));
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    setSelectedIds((prev) =>
      areAllSelected(prev, itemIds) ? clearSelectedIds() : selectAllIds(itemIds),
    );
  }, [itemIds]);

  // ----------------------------------------
  // 一括ダウンロード
  // ----------------------------------------

  const handleMenuBulkDownload = useCallback(() => {
    const plan = planHomeDownload(
      items,
      new Set(itemIds),
      getActiveDownloadUrls(queue),
    );
    const message = formatBulkDownloadConfirmMessage(plan);

    if (plan.targets.length === 0) {
      Alert.alert("一括ダウンロード", message);
      return;
    }

    Alert.alert("一括ダウンロード", message, [
      { text: "キャンセル", style: "cancel" },
      {
        text: "ダウンロード",
        onPress: () => {
          addDownloads(plan.targets);
        },
      },
    ]);
  }, [addDownloads, itemIds, items, queue]);

  const handleDownloadSelected = useCallback(() => {
    const plan = planHomeDownload(items, selectedIds, getActiveDownloadUrls(queue));

    if (plan.targets.length === 0) {
      Alert.alert("一括ダウンロード", formatBulkDownloadConfirmMessage(plan));
      return;
    }

    addDownloads(plan.targets);
    exitSelectionMode();
  }, [addDownloads, exitSelectionMode, items, queue, selectedIds]);

  // 長押しメニューからの単体ダウンロード。一括ダウンロードと同じ対象判定・重複チェックを通す。
  const handleDownloadItem = useCallback(
    (item: ScrapedItem) => {
      const plan = planHomeDownload(
        [item],
        new Set([item.id]),
        getActiveDownloadUrls(queue),
      );

      if (plan.targets.length === 0) {
        Alert.alert(
          "ダウンロード",
          plan.skippedAlreadyQueued > 0
            ? "すでにダウンロードキューにあります。"
            : formatBulkDownloadConfirmMessage(plan),
        );
        return;
      }

      addDownloads(plan.targets);
    },
    [addDownloads, queue],
  );

  // ----------------------------------------
  // 一括共有（全件ダウンロードしてから共有シートを1回だけ開く。
  // 一時ファイルはこのセッションの一時ディレクトリだけ必ず削除する）
  // ----------------------------------------

  const handleShareSelected = useCallback(async () => {
    if (sharing) return;

    const plan = planHomeShare(items, selectedIds);
    const targets = createHomeShareTargets(plan.jobs);

    if (targets.length === 0) {
      Alert.alert(
        "共有できません",
        formatShareSkipNotice(plan) ?? "共有できる動画がありません。",
      );
      return;
    }

    if (!(await isBulkShareAvailable())) {
      Alert.alert("共有できません", "この端末では共有を利用できません。");
      return;
    }

    shareCancelRef.current = false;
    const controller = new AbortController();
    shareAbortRef.current = controller;
    setSharing(true);

    try {
      const result = await shareHomeTargets(targets, {
        onProgress: setShareProgress,
        isCancelled: () => shareCancelRef.current,
        signal: controller.signal,
      });

      const message = summarizeMultiShareOutcome({
        shared: result.shared,
        failed: result.failed,
        cancelled: result.cancelled,
        skippedHls: plan.skippedHls,
        skippedNoUrl: plan.skippedNoUrl,
      });

      exitSelectionMode();

      if (message) {
        Alert.alert("共有", message);
      }
    } catch (error) {
      console.error("Bulk share failed:", error);
      Alert.alert(
        "共有失敗",
        error instanceof Error ? error.message : "動画を共有できませんでした。",
      );
    } finally {
      shareAbortRef.current = null;
      setSharing(false);
      setShareProgress(null);
    }
  }, [exitSelectionMode, items, selectedIds, sharing]);

  const handleCancelShare = useCallback(() => {
    shareCancelRef.current = true;
    shareAbortRef.current?.abort();
  }, []);

  const menuActions = useMemo<CollectionMenuAction[]>(
    () => [
      {
        key: "select",
        label: "選択",
        systemImage: "checkmark.circle",
        onPress: enterSelectionMode,
        disabled: items.length === 0,
      },
      {
        key: "bulk-download",
        label: "一括ダウンロード",
        systemImage: "arrow.down.circle",
        onPress: handleMenuBulkDownload,
        disabled: items.length === 0,
      }
    ],
    [enterSelectionMode, handleMenuBulkDownload, items.length],
  );

  const bottomActions = useMemo<SelectionBarAction[]>(
    () => [
      {
        key: "share",
        icon: "square.and.arrow.up",
        label: "選択した動画を共有",
        onPress: () => void handleShareSelected(),
        disabled: selectedIds.size === 0 || sharing,
      },
      {
        key: "download",
        icon: "arrow.down.to.line",
        label: "選択した動画をダウンロード",
        onPress: handleDownloadSelected,
        disabled: selectedIds.size === 0 || sharing,
      },
    ],
    [handleDownloadSelected, handleShareSelected, selectedIds.size, sharing],
  );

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
      {isSelecting ? (
        <SelectionTopBar
          selectedCount={selectedIds.size}
          allSelected={allSelected}
          topInset={safeAreaInsets.top}
          disabled={sharing}
          onToggleSelectAll={handleToggleSelectAll}
          onDone={exitSelectionMode}
        />
      ) : (
        <ThemedView className="w-[94%] pt-[16%] flex flex-row items-center justify-between">
          <ThemedText type="subtitle">GoSave</ThemedText>
          <HeaderActionCapsule
            showMenu={items.length > 0}
            menu={
              <CollectionMenuButton
                variant="embedded"
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                actions={menuActions}
              />
            }
          >
            <DownloadQueueButton variant="embedded" />
            <SettingsButton variant="embedded" />
          </HeaderActionCapsule>
        </ThemedView>
      )}

      <ResultsList
        items={items}
        loading={loading}
        error={error}
        bottomInset={
          isSelecting
            ? selectionBottomInset
            : restingBottom + SEARCH_BAR_HEIGHT + Spacing.four
        }
        viewMode={viewMode}
        selectionMode={isSelecting}
        selectedIds={selectedIds}
        onSelectItem={openItem}
        onToggleSelect={handleToggleSelect}
        onDownloadItem={handleDownloadItem}
      />

      {!isSelecting && (
        <SearchBar
          value={value}
          onChangeText={setValue}
          onSubmit={handleSubmit}
          history={history}
          onRemoveHistory={(url) => void removeHistoryItem(url)}
          onClearHistory={() => void clearAllHistory()}
          restingBottom={restingBottom}
        />
      )}

      {isSelecting && (
        <SelectionBottomBar
          bottom={safeAreaInsets.bottom + 12}
          actions={bottomActions}
        />
      )}

      {isSelecting && shareProgress && (
        <ShareProgressPill
          progress={shareProgress}
          bottom={safeAreaInsets.bottom + 12 + 56 + 10}
          onCancel={shareProgress.phase === "opening" ? undefined : handleCancelShare}
        />
      )}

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
