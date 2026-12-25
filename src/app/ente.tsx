import { useFocusEffect } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CollectionMenuButton, type CollectionMenuAction } from '@/components/collection-menu-button';
import { LibraryList } from '@/components/library-list';
import {
  SelectionBottomBar,
  type SelectionBarAction,
} from '@/components/selection/selection-bottom-bar';
import { SelectionTopBar } from '@/components/selection/selection-top-bar';
import { ShareProgressPill } from '@/components/selection/share-progress-pill';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { VideoPlayerModal } from '@/components/video-player-modal';
import { BottomTabInset, Spacing } from '@/constants/theme';
import { useSelectionMode } from '@/contexts/SelectionModeContext';
import {
  loadLibraryEntries,
  removeLibraryEntry,
  resolveLibraryEntryUri,
  saveLibraryEntryToPhotos,
} from '@/lib/app-library';
import {
  formatLibrarySummary,
  libraryEntryToPlayableItem,
  type LibraryEntry,
} from '@/lib/app-library-rules';
import {
  areAllSelected,
  clearSelectedIds,
  formatBulkDeleteConfirmMessage,
  pickSelectedEntries,
  pruneSelectedIds,
  selectAllIds,
  summarizeBulkDeleteResult,
  summarizePhotosSaveResult,
  toggleSelectedId,
  type ViewMode,
} from '@/lib/multi-select';
import {
  isBulkShareAvailable,
  shareLocalFilesInOneSheet,
  type LocalShareTarget,
} from '@/lib/multi-share';
import {
  summarizeMultiShareOutcome,
  type MultiShareProgressState,
} from '@/lib/multi-share-rules';
import { getShareVideoExtension } from '@/lib/share-filename';
import {
  getIndexAfterDelete,
  type PlayableScrapedItem,
} from '@/lib/swipe-navigation';

export default function LibraryScreen() {
  const safeAreaInsets = useSafeAreaInsets();
  const bottomInset =
    safeAreaInsets.bottom + BottomTabInset + Spacing.three;
  const selectionBottomInset = safeAreaInsets.bottom + 96;

  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [isSelecting, setIsSelecting] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [sharing, setSharing] = useState(false);
  const [shareProgress, setShareProgress] = useState<MultiShareProgressState | null>(null);
  const [bulkBusy, setBulkBusy] = useState(false);
  const shareCancelRef = useRef(false);
  const loadRequestRef = useRef(0);

  const { setSelectionModeActive } = useSelectionMode();

  const entryIds = useMemo(() => entries.map((entry) => entry.id), [entries]);
  const allSelected = areAllSelected(selectedIds, entryIds);

  const reload = useCallback(async (): Promise<LibraryEntry[] | null> => {
    const requestId = ++loadRequestRef.current;

    try {
      const loaded = await loadLibraryEntries();
      if (requestId !== loadRequestRef.current) return null;
      setEntries(loaded);
      setError(null);
      return loaded;
    } catch (e) {
      if (requestId !== loadRequestRef.current) return null;
      console.error('Failed to load library:', e);
      setError('ライブラリを読み込めませんでした。');
      return null;
    } finally {
      if (requestId === loadRequestRef.current) {
        setLoading(false);
      }
    }
  }, []);

  // 画面に戻るたび（ダウンロード完了直後など）に最新の一覧を読み直す
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );

  // 画面のアンマウント時にタブバーを必ず戻す
  useEffect(
    () => () => {
      setSelectionModeActive(false);
    },
    [setSelectionModeActive],
  );

  // 一覧が入れ替わったら、存在しない選択を落とす
  useEffect(() => {
    setSelectedIds((prev) => pruneSelectedIds(prev, entryIds));
  }, [entryIds]);

  const playableItems = useMemo(
    () =>
      entries.flatMap((entry) => {
        const uri = resolveLibraryEntryUri(entry);
        return uri ? [libraryEntryToPlayableItem(entry, uri)] : [];
      }),
    [entries],
  );

  const handleOpen = useCallback(
    (entry: LibraryEntry) => {
      const index = playableItems.findIndex((item) => item.id === entry.id);
      if (index < 0) {
        Alert.alert('再生できません', '動画ファイルが見つかりません。');
        void reload();
        return;
      }
      setSelectedIndex(index);
    },
    [playableItems, reload],
  );

  const handleClosePlayer = useCallback(() => {
    setSelectedIndex(null);
    void reload();
  }, [reload]);

  // プレイヤーの「ライブラリから削除」ボタンから呼ばれる。
  // 開いている動画の実ファイルと index.json のエントリを削除し、一覧を再読み込みして
  // プレイヤーの選択位置も合わせる（失敗時は例外を投げ、プレイヤー側がエラー表示する）。
  const handleDeleteFromPlayer = useCallback(
    async (item: PlayableScrapedItem) => {
      await removeLibraryEntry(item.id);
      const loaded = await reload();
      if (!loaded) return;
      const remainingCount = loaded.length;
      setSelectedIndex((prev) => {
        if (prev === null) return prev;
        // 最後の1本だった場合は null にしてプレイヤーを閉じる
        if (remainingCount <= 0) return null;
        // 削除した位置に次の動画が繰り上がる。末尾なら1つ前に寄せる
        return getIndexAfterDelete(prev, remainingCount + 1);
      });
    },
    [reload],
  );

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

  const handleToggleSelect = useCallback((entry: LibraryEntry) => {
    setSelectedIds((prev) => toggleSelectedId(prev, entry.id));
  }, []);

  const handleToggleSelectAll = useCallback(() => {
    setSelectedIds((prev) =>
      areAllSelected(prev, entryIds) ? clearSelectedIds() : selectAllIds(entryIds),
    );
  }, [entryIds]);

  // ----------------------------------------
  // 単体操作（長押しメニュー）
  // ----------------------------------------

  const handleShare = useCallback(async (entry: LibraryEntry) => {
    const uri = resolveLibraryEntryUri(entry);
    if (!uri) {
      Alert.alert('共有できません', '動画ファイルが見つかりません。');
      return;
    }

    try {
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('共有できません', 'この端末では共有を利用できません。');
        return;
      }

      const ext = getShareVideoExtension(uri, entry.title);

      await Sharing.shareAsync(uri, {
        mimeType: ext === 'mov' ? 'video/quicktime' : 'video/mp4',
        UTI:
          ext === 'mov'
            ? 'com.apple.quicktime-movie'
            : 'public.mpeg-4',
        dialogTitle: entry.title,
      });
    } catch (e) {
      console.error('Share failed:', e);
      Alert.alert(
        '共有失敗',
        e instanceof Error ? e.message : 'ファイルを共有できませんでした。',
      );
    }
  }, []);

  const handleSaveToPhotos = useCallback(async (entry: LibraryEntry) => {
    try {
      await saveLibraryEntryToPhotos(entry);
      Alert.alert('保存完了', '写真アプリに保存しました。');
    } catch (e) {
      console.error('Save to photos failed:', e);
      Alert.alert(
        '保存できませんでした',
        e instanceof Error ? e.message : '写真アプリに保存できませんでした。',
      );
    }
  }, []);

  const handleDelete = useCallback(
    (entry: LibraryEntry) => {
      Alert.alert(
        '動画を削除しますか？',
        `「${entry.title || '動画'}」をライブラリから削除します。この操作は取り消せません。`,
        [
          { text: 'キャンセル', style: 'cancel' },
          {
            text: '削除',
            style: 'destructive',
            onPress: () => {
              void (async () => {
                try {
                  await removeLibraryEntry(entry.id);
                  await reload();
                } catch (e) {
                  console.error('Delete library entry failed:', e);
                  Alert.alert(
                    '削除できませんでした',
                    '動画を削除できませんでした。',
                  );
                }
              })();
            },
          },
        ],
      );
    },
    [reload],
  );

  // ----------------------------------------
  // 一括共有（ローカルの library ファイルをまとめて1回の共有シートで共有する。元ファイルは削除しない）
  // ----------------------------------------

  const handleShareSelected = useCallback(async () => {
    if (sharing) return;

    const targets = pickSelectedEntries(entries, selectedIds);
    const shareTargets: LocalShareTarget[] = [];
    let missing = 0;

    for (const entry of targets) {
      const uri = resolveLibraryEntryUri(entry);
      if (!uri) {
        missing += 1;
        continue;
      }
      // ローカルファイルはコピーも削除もせず、そのファイルを直接共有する。
      shareTargets.push({ title: entry.title || '動画', uri });
    }

    if (shareTargets.length === 0) {
      Alert.alert(
        '共有できません',
        missing > 0 ? '動画ファイルが見つかりません。' : '共有できる動画がありません。',
      );
      return;
    }

    if (!(await isBulkShareAvailable())) {
      Alert.alert('共有できません', 'この端末では共有を利用できません。');
      return;
    }

    shareCancelRef.current = false;
    setSharing(true);

    try {
      const result = await shareLocalFilesInOneSheet(shareTargets, {
        onProgress: setShareProgress,
        isCancelled: () => shareCancelRef.current,
      });

      exitSelectionMode();

      const message = summarizeMultiShareOutcome({
        shared: result.shared,
        failed: result.failed + missing,
        cancelled: result.cancelled,
        skippedHls: 0,
        skippedNoUrl: 0,
      });

      if (message) {
        Alert.alert('共有', message);
      }
    } catch (e) {
      console.error('Bulk share failed:', e);
      Alert.alert(
        '共有失敗',
        e instanceof Error ? e.message : '動画を共有できませんでした。',
      );
    } finally {
      setSharing(false);
      setShareProgress(null);
    }
  }, [entries, exitSelectionMode, selectedIds, sharing]);

  const handleCancelShare = useCallback(() => {
    shareCancelRef.current = true;
  }, []);

  // ----------------------------------------
  // 一括で写真アプリに保存
  // ----------------------------------------

  const runSaveEntriesToPhotos = useCallback(
    async (targets: LibraryEntry[]) => {
      if (targets.length === 0) {
        Alert.alert('写真アプリに保存', '保存できる動画がありません。');
        return;
      }
      if (bulkBusy) return;

      setBulkBusy(true);
      let saved = 0;
      let failed = 0;

      try {
        for (let i = 0; i < targets.length; i += 1) {
          const entry = targets[i];

          if (!resolveLibraryEntryUri(entry)) {
            failed += 1;
            continue;
          }

          try {
            await saveLibraryEntryToPhotos(entry);
            saved += 1;
          } catch (e) {
            console.error('Save to photos failed:', e);
            failed += 1;

            // 写真への追加が許可されていない場合は、残りも同じ失敗になるので中断する。
            if (e instanceof Error && e.message.includes('許可されていません')) {
              failed += targets.length - i - 1;
              break;
            }
          }
        }
      } finally {
        setBulkBusy(false);
      }

      exitSelectionMode();
      Alert.alert('写真アプリに保存', summarizePhotosSaveResult(saved, failed));
    },
    [bulkBusy, exitSelectionMode],
  );

  const handleMenuSaveAllToPhotos = useCallback(() => {
    if (bulkBusy) return;

    Alert.alert(
      'すべて写真アプリに保存',
      `${entries.length}件の動画を写真アプリに保存しますか？`,
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '保存',
          onPress: () => {
            void runSaveEntriesToPhotos(entries);
          },
        },
      ],
    );
  }, [bulkBusy, entries, runSaveEntriesToPhotos]);

  const handleSaveSelectedToPhotos = useCallback(() => {
    const targets = pickSelectedEntries(entries, selectedIds);
    if (targets.length === 0) return;
    void runSaveEntriesToPhotos(targets);
  }, [entries, runSaveEntriesToPhotos, selectedIds]);

  // ----------------------------------------
  // 一括削除
  // ----------------------------------------

  const runDeleteEntries = useCallback(
    async (targets: LibraryEntry[]) => {
      if (targets.length === 0 || bulkBusy) return;

      setBulkBusy(true);
      let deleted = 0;
      let failed = 0;

      try {
        for (const entry of targets) {
          try {
            await removeLibraryEntry(entry.id);
            deleted += 1;
          } catch (e) {
            console.error('Delete library entry failed:', e);
            failed += 1;
          }
        }
      } finally {
        setBulkBusy(false);
      }

      exitSelectionMode();
      await reload();
      Alert.alert('削除', summarizeBulkDeleteResult(deleted, failed));
    },
    [bulkBusy, exitSelectionMode, reload],
  );

  const handleDeleteSelected = useCallback(() => {
    if (bulkBusy) return;
    const targets = pickSelectedEntries(entries, selectedIds);
    if (targets.length === 0) return;

    Alert.alert(
      '動画を削除しますか？',
      formatBulkDeleteConfirmMessage(targets.length),
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '削除',
          style: 'destructive',
          onPress: () => {
            void runDeleteEntries(targets);
          },
        },
      ],
    );
  }, [bulkBusy, entries, runDeleteEntries, selectedIds]);

  // ----------------------------------------
  // メニュー・下部バーのアクション
  // ----------------------------------------

  const menuActions = useMemo<CollectionMenuAction[]>(
    () => [
      {
        key: 'save-all-photos',
        label: 'すべて写真アプリに保存',
        systemImage: 'square.and.arrow.down',
        onPress: handleMenuSaveAllToPhotos,
        disabled: entries.length === 0 || bulkBusy,
      },
      {
        key: 'select',
        label: '選択',
        systemImage: 'checkmark.circle',
        onPress: enterSelectionMode,
        disabled: entries.length === 0 || bulkBusy,
      },
    ],
    [bulkBusy, enterSelectionMode, entries.length, handleMenuSaveAllToPhotos],
  );

  const bottomActions = useMemo<SelectionBarAction[]>(
    () => [
      {
        key: 'share',
        icon: 'square.and.arrow.up',
        label: '選択した動画を共有',
        onPress: () => void handleShareSelected(),
        disabled: selectedIds.size === 0 || sharing || bulkBusy,
      },
      {
        key: 'save-photos',
        icon: 'square.and.arrow.down',
        label: '選択した動画を写真アプリに保存',
        onPress: handleSaveSelectedToPhotos,
        disabled: selectedIds.size === 0 || sharing || bulkBusy,
      },
      {
        key: 'delete',
        icon: 'trash',
        label: '選択した動画を削除',
        onPress: handleDeleteSelected,
        disabled: selectedIds.size === 0 || sharing || bulkBusy,
        destructive: true,
      },
    ],
    [
      bulkBusy,
      handleDeleteSelected,
      handleSaveSelectedToPhotos,
      handleShareSelected,
      selectedIds.size,
      sharing,
    ],
  );

  const hasEntries = entries.length > 0;

  return (
    <ThemedView className="flex-1 items-center">
      {isSelecting ? (
        <SelectionTopBar
          selectedCount={selectedIds.size}
          allSelected={allSelected}
          topInset={safeAreaInsets.top}
          disabled={sharing || bulkBusy}
          onToggleSelectAll={handleToggleSelectAll}
          onDone={exitSelectionMode}
        />
      ) : (
        <ThemedView className="w-[94%] pt-[16%] flex flex-row items-center justify-between">
          <ThemedText type="subtitle">ライブラリ</ThemedText>
          <View className="flex flex-row items-center gap-2">
            {hasEntries && (
              <ThemedText type="small" themeColor="textSecondary">
                {formatLibrarySummary(entries)}
              </ThemedText>
            )}
            {hasEntries && (
              <CollectionMenuButton
                viewMode={viewMode}
                onViewModeChange={setViewMode}
                actions={menuActions}
              />
            )}
          </View>
        </ThemedView>
      )}

      {loading ? (
        <View className="flex-1 items-center justify-center">
          <ActivityIndicator />
        </View>
      ) : error ? (
        <View className="flex-1 items-center justify-center px-6">
          <ThemedText themeColor="textSecondary">{error}</ThemedText>
        </View>
      ) : !hasEntries ? (
        <View className="flex-1 items-center justify-center px-8">
          <ThemedText themeColor="textSecondary" className="text-center">
            保存された動画はまだありません
          </ThemedText>
          <ThemedText
            type="small"
            themeColor="textSecondary"
            className="mt-2 text-center"
          >
            ダウンロードした動画は、保存先が「アプリ内ライブラリ」のときにここへ表示されます。
          </ThemedText>
        </View>
      ) : (
        <LibraryList
          entries={entries}
          bottomInset={isSelecting ? selectionBottomInset : bottomInset}
          viewMode={viewMode}
          selectionMode={isSelecting}
          selectedIds={selectedIds}
          onOpen={handleOpen}
          onToggleSelect={handleToggleSelect}
          onShare={handleShare}
          onSaveToPhotos={handleSaveToPhotos}
          onDelete={handleDelete}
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
          onCancel={shareProgress.phase === 'opening' ? undefined : handleCancelShare}
        />
      )}

      {selectedIndex !== null && playableItems.length > 0 && (
        <VideoPlayerModal
          items={playableItems}
          index={selectedIndex}
          onIndexChange={setSelectedIndex}
          onClose={handleClosePlayer}
          onDeleteItem={handleDeleteFromPlayer}
        />
      )}
    </ThemedView>
  );
}
