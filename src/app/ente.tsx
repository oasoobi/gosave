import { useFocusEffect } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { LibraryList } from '@/components/library-list';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { VideoPlayerModal } from '@/components/video-player-modal';
import { BottomTabInset, Spacing } from '@/constants/theme';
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
import { getShareVideoExtension } from '@/lib/share-filename';

export default function LibraryScreen() {
  const safeAreaInsets = useSafeAreaInsets();
  const bottomInset =
    safeAreaInsets.bottom + BottomTabInset + Spacing.three;

  const [entries, setEntries] = useState<LibraryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const loadRequestRef = useRef(0);

  const reload = useCallback(async () => {
    const requestId = ++loadRequestRef.current;

    try {
      const loaded = await loadLibraryEntries();
      if (requestId !== loadRequestRef.current) return;
      setEntries(loaded);
      setError(null);
    } catch (e) {
      if (requestId !== loadRequestRef.current) return;
      console.error('Failed to load library:', e);
      setError('ライブラリを読み込めませんでした。');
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

  const hasEntries = entries.length > 0;

  return (
    <ThemedView className="flex-1 items-center">
      <ThemedView className="w-[94%] pt-[16%] flex flex-row items-center justify-between">
        <ThemedText type="subtitle">ライブラリ</ThemedText>
        {hasEntries && (
          <ThemedText type="small" themeColor="textSecondary">
            {formatLibrarySummary(entries)}
          </ThemedText>
        )}
      </ThemedView>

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
          bottomInset={bottomInset}
          onOpen={handleOpen}
          onShare={handleShare}
          onSaveToPhotos={handleSaveToPhotos}
          onDelete={handleDelete}
        />
      )}

      {selectedIndex !== null && playableItems.length > 0 && (
        <VideoPlayerModal
          items={playableItems}
          index={selectedIndex}
          onIndexChange={setSelectedIndex}
          onClose={handleClosePlayer}
        />
      )}
    </ThemedView>
  );
}
