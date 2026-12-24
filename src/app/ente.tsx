import { Image } from 'expo-image';
import { useFocusEffect } from 'expo-router';
import * as Sharing from 'expo-sharing';
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { VideoPlayerModal } from '@/components/video-player-modal';
import { VideoThumbnail } from '@/components/video-thumbnail';
import { BottomTabInset, Spacing } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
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
import { formatBytes } from '@/lib/download-size';
import { getShareVideoExtension } from '@/lib/share-filename';

const THUMBNAIL_SIZE = 64;

function formatEntryMeta(entry: LibraryEntry): string {
  const parts: string[] = [];

  if (entry.qualityLabel) parts.push(entry.qualityLabel);

  const size = formatBytes(entry.size);
  if (size) parts.push(size);

  if (Number.isFinite(entry.createdAt) && entry.createdAt > 0) {
    const date = new Date(entry.createdAt);
    parts.push(
      `${date.getFullYear()}/${date.getMonth() + 1}/${date.getDate()}`,
    );
  }

  return parts.join(' ・ ');
}

export default function LibraryScreen() {
  const safeAreaInsets = useSafeAreaInsets();
  const bottomInset =
    safeAreaInsets.bottom + BottomTabInset + Spacing.three;
  const theme = useTheme();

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

  const showActions = useCallback(
    (entry: LibraryEntry) => {
      Alert.alert(entry.title || '動画', '操作を選択してください', [
        { text: '共有', onPress: () => void handleShare(entry) },
        {
          text: '写真アプリに保存',
          onPress: () => void handleSaveToPhotos(entry),
        },
        { text: '削除', style: 'destructive', onPress: () => handleDelete(entry) },
        { text: 'キャンセル', style: 'cancel' },
      ]);
    },
    [handleShare, handleSaveToPhotos, handleDelete],
  );

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<LibraryEntry>) => {
      const localUri = resolveLibraryEntryUri(item);
      const meta = formatEntryMeta(item);

      return (
        <Pressable
          onPress={() => handleOpen(item)}
          onLongPress={() => showActions(item)}
          delayLongPress={350}
          style={({ pressed }) => [
            styles.row,
            { backgroundColor: theme.backgroundElement },
            pressed && styles.pressed,
          ]}
        >
          {item.thumbnailUrl ? (
            <Image
              source={{ uri: item.thumbnailUrl }}
              style={styles.thumbnail}
              contentFit="cover"
              transition={0}
              recyclingKey={item.id}
            />
          ) : localUri ? (
            <VideoThumbnail
              uri={localUri}
              width={THUMBNAIL_SIZE}
              height={THUMBNAIL_SIZE}
            />
          ) : (
            <View style={[styles.thumbnail, styles.thumbnailPlaceholder]} />
          )}

          <View style={styles.rowText}>
            <ThemedText numberOfLines={2} style={styles.rowTitle}>
              {item.title || '動画'}
            </ThemedText>
            {meta.length > 0 && (
              <ThemedText
                type="small"
                themeColor="textSecondary"
                numberOfLines={1}
              >
                {meta}
              </ThemedText>
            )}
          </View>
        </Pressable>
      );
    },
    [handleOpen, showActions, theme.backgroundElement],
  );

  const separator = useCallback(() => <View style={styles.separator} />, []);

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
        <FlatList
          className="mt-2 w-[94%] flex-1"
          data={entries}
          keyExtractor={(entry) => entry.id}
          renderItem={renderItem}
          ItemSeparatorComponent={separator}
          contentContainerStyle={{ paddingTop: 8, paddingBottom: bottomInset }}
          showsVerticalScrollIndicator={false}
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

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 10,
    borderRadius: 16,
  },
  pressed: {
    opacity: 0.7,
  },
  thumbnail: {
    width: THUMBNAIL_SIZE,
    height: THUMBNAIL_SIZE,
    borderRadius: 12,
    overflow: 'hidden',
  },
  thumbnailPlaceholder: {
    backgroundColor: 'rgba(128,128,128,0.2)',
  },
  rowText: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontWeight: '600',
  },
  separator: {
    height: 8,
  },
});
