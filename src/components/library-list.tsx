import {
  Button,
  ContextMenu,
  Host,
  HStack,
  LazyVStack,
  RNHostView,
  ScrollView,
  Spacer,
  Text as SwiftText,
  VStack,
} from "@expo/ui/swift-ui";
import {
  background,
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  onAppear,
  onDisappear,
  onTapGesture,
  opacity,
  padding,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import React, { memo, useCallback, useMemo, useState } from "react";
import {
  LayoutChangeEvent,
  StyleSheet,
  useColorScheme,
  useWindowDimensions,
  View,
} from "react-native";

import { SelectionBadge } from "@/components/selection/selection-badge";
import { VideoThumbnail } from "@/components/video-thumbnail";
import { useTheme } from "@/hooks/use-theme";
import { resolveLibraryEntryUri } from "@/lib/app-library";
import type { LibraryEntry } from "@/lib/app-library-rules";
import { formatBytes } from "@/lib/download-size";
import type { ViewMode } from "@/lib/multi-select";
import { getCachedThumbnail } from "@/lib/video-thumbnail-queue";

type Modifiers = ReturnType<typeof font>[];
type Size = { width: number; height: number };

// リスト行はホームの結果一覧（results-list.tsx）と同じ寸法・余白に揃える
const THUMBNAIL_SIZE = 56;
const ROW_ESTIMATED_HEIGHT = 80;
const LIST_ROW_GAP = 8;
const OVERSCAN = 3;

// タイル表示（ホームの結果一覧と同じ 2 列グリッド）
const GRID_GAP = 8;
const GRID_ROW_SPACING = 0;
const GRID_ROW_GAP = 8;
const TILE_PADDING = 8;
const GRID_SIDE_MARGIN = 0;
const CONTENT_WIDTH_RATIO = 0.94;

// コンテキストメニューのプレビュー（動画のミニプレビュー）のサイズ。
// サムネイルの縦横比に合わせて収め、分からなければ正方形にフォールバックする。
const PREVIEW_MAX_WIDTH = 300;
const PREVIEW_MAX_HEIGHT = 400;
const DEFAULT_PREVIEW_SIZE = { width: 300, height: 300 } as const;
const PREVIEW_PLACEHOLDER_BG = "#111";
const THUMBNAIL_PLACEHOLDER_BG = "rgba(128,128,128,0.2)";

const FILL = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
} as const;

const ROOT_FRAME = [
  frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "top" }),
];
const SCROLL_MODIFIERS = [frame({ maxWidth: Infinity, maxHeight: Infinity })];
const ROW_TEXT_COLUMN = [frame({ maxWidth: Infinity, alignment: "leading" })];
const LIST_ROW_STATIC = [
  padding({ horizontal: 8, vertical: 8 }),
  frame({ maxWidth: Infinity, alignment: "leading" }),
];
const GRID_ROW_STATIC = [
  padding({ bottom: GRID_ROW_GAP }),
  frame({ maxWidth: Infinity, alignment: "center" }),
];

// ホームの ItemThumbnail と同じ式で選択バッジの大きさを決める
function selectionBadgeSize(size: Size): number {
  return Math.min(
    28,
    Math.max(18, Math.round(Math.min(size.width, size.height) * 0.32)),
  );
}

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

  return parts.join(" ・ ");
}

function fitPreviewSize(width: number, height: number): {
  width: number;
  height: number;
} {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return DEFAULT_PREVIEW_SIZE;
  }

  const ratio = Math.min(
    PREVIEW_MAX_WIDTH / width,
    PREVIEW_MAX_HEIGHT / height,
  );
  return {
    width: Math.round(width * ratio),
    height: Math.round(height * ratio),
  };
}

// ----------------------------------------
// サムネイルとプレビュー寸法（行・タイル共通）
// ----------------------------------------

function useLibraryThumbnail(entry: LibraryEntry, localUri: string | null) {
  // 行は LazyVStack.ForEach でリサイクルされるため、生成したサムネイルの
  // 寸法はどの動画のものか（sourceUri）とセットで持ち、別の行に持ち越さない。
  const [generated, setGenerated] = useState<{
    sourceUri: string;
    uri: string;
    width: number;
    height: number;
  } | null>(null);

  const handleGenerated = useCallback(
    (sourceUri: string, uri: string, w: number, h: number) => {
      setGenerated({ sourceUri, uri, width: w, height: h });
    },
    [],
  );

  const cached = localUri ? getCachedThumbnail(localUri) : undefined;
  const generatedForEntry =
    generated && localUri && generated.sourceUri === localUri
      ? generated
      : null;
  const posterUri =
    cached?.uri ?? generatedForEntry?.uri ?? entry.thumbnailUrl ?? null;
  const dims = cached ?? generatedForEntry;
  const previewSize = useMemo(
    () => (dims ? fitPreviewSize(dims.width, dims.height) : DEFAULT_PREVIEW_SIZE),
    [dims],
  );

  return { posterUri, previewSize, handleGenerated };
}

// ----------------------------------------
// 長押しプレビュー内の動画（プレビュー表示中だけマウントする）
// ----------------------------------------
// 一覧の全行にプレイヤーを常時マウントしないよう、ContextMenu.Preview の
// onAppear / onDisappear を受けて、展開中だけこのコンポーネントをマウントする。
// アンマウントすると useVideoPlayer がプレイヤーを自動で release する。

const MiniVideoPreview = memo(function MiniVideoPreview({ uri }: { uri: string }) {
  const [firstFrameRendered, setFirstFrameRendered] = useState(false);

  const player = useVideoPlayer({ uri }, (p) => {
    // プレビューは無音・ループで自動再生する
    p.muted = true;
    p.volume = 0;
    p.loop = true;
    p.play();
  });

  const handleFirstFrameRender = useCallback(() => {
    setFirstFrameRendered(true);
  }, []);

  return (
    <View pointerEvents="none" style={FILL}>
      <VideoView
        player={player}
        // 最初のフレームが描画されるまでは下のポスター画像を見せる
        style={[FILL, { opacity: firstFrameRendered ? 1 : 0 }]}
        contentFit="contain"
        nativeControls={false}
        onFirstFrameRender={handleFirstFrameRender}
      />
    </View>
  );
});

type PreviewContentProps = {
  uri: string | null;
  posterUri: string | null;
  size: { width: number; height: number };
  active: boolean;
};

// RNHostView の中に置く React Native ビュー。
// コンテキストメニューを開く前から固定サイズでマウントしておき、
// プレビューの吹き出しサイズを最初から正しく測れるようにする。
const LibraryPreviewContent = memo(function LibraryPreviewContent({
  uri,
  posterUri,
  size,
  active,
}: PreviewContentProps) {
  return (
    <View
      pointerEvents="none"
      style={[styles.previewBox, { width: size.width, height: size.height }]}
    >
      {posterUri ? (
        <Image
          source={{ uri: posterUri }}
          style={FILL}
          contentFit="contain"
          transition={0}
        />
      ) : null}
      {active && uri ? <MiniVideoPreview uri={uri} /> : null}
    </View>
  );
});

// ----------------------------------------
// 長押しコンテキストメニュー（行・タイル共通）
// ----------------------------------------

type LibraryItemMenuProps = {
  entry: LibraryEntry;
  localUri: string | null;
  posterUri: string | null;
  previewSize: Size;
  previewOpen: boolean;
  children: React.ReactNode;
  onShare: (entry: LibraryEntry) => void;
  onSaveToPhotos: (entry: LibraryEntry) => void;
  onDelete: (entry: LibraryEntry) => void;
  onPreviewOpen: (entry: LibraryEntry) => void;
  onPreviewClose: (entry: LibraryEntry) => void;
};

function LibraryItemMenu({
  entry,
  localUri,
  posterUri,
  previewSize,
  previewOpen,
  children,
  onShare,
  onSaveToPhotos,
  onDelete,
  onPreviewOpen,
  onPreviewClose,
}: LibraryItemMenuProps) {
  // コンテキストメニューのプレビューが開いたときだけ動画プレイヤーをマウントし、
  // 閉じたら即座にアンマウントして解放する。
  const previewModifiers = useMemo(
    () => [
      onAppear(() => onPreviewOpen(entry)),
      onDisappear(() => onPreviewClose(entry)),
    ],
    [entry, onPreviewOpen, onPreviewClose],
  );

  return (
    <ContextMenu>
      <ContextMenu.Trigger>{children}</ContextMenu.Trigger>

      <ContextMenu.Preview>
        <VStack spacing={0} modifiers={previewModifiers}>
          <RNHostView matchContents>
            <LibraryPreviewContent
              uri={localUri}
              posterUri={posterUri}
              size={previewSize}
              active={previewOpen}
            />
          </RNHostView>
        </VStack>
      </ContextMenu.Preview>

      <ContextMenu.Items>
        <Button
          label="共有"
          systemImage="square.and.arrow.up"
          onPress={() => onShare(entry)}
        />
        <Button
          label="写真アプリに保存"
          systemImage="square.and.arrow.down"
          onPress={() => onSaveToPhotos(entry)}
        />
        <Button
          label="削除"
          systemImage="trash"
          role="destructive"
          onPress={() => onDelete(entry)}
        />
      </ContextMenu.Items>
    </ContextMenu>
  );
}

// ----------------------------------------
// 行（リスト表示）
// ----------------------------------------

type LibraryRowProps = {
  entry: LibraryEntry;
  localUri: string | null;
  previewOpen: boolean;
  selectionMode: boolean;
  selected: boolean;
  highlightColor: string;
  titleModifiers: Modifiers;
  metaModifiers: Modifiers;
  onPress: (entry: LibraryEntry) => void;
  onShare: (entry: LibraryEntry) => void;
  onSaveToPhotos: (entry: LibraryEntry) => void;
  onDelete: (entry: LibraryEntry) => void;
  onPreviewOpen: (entry: LibraryEntry) => void;
  onPreviewClose: (entry: LibraryEntry) => void;
};

const LibraryRow = memo(function LibraryRow({
  entry,
  localUri,
  previewOpen,
  selectionMode,
  selected,
  highlightColor,
  titleModifiers,
  metaModifiers,
  onPress,
  onShare,
  onSaveToPhotos,
  onDelete,
  onPreviewOpen,
  onPreviewClose,
}: LibraryRowProps) {
  const { posterUri, previewSize, handleGenerated } = useLibraryThumbnail(
    entry,
    localUri,
  );
  const meta = formatEntryMeta(entry);
  const badgeSize = selectionBadgeSize({
    width: THUMBNAIL_SIZE,
    height: THUMBNAIL_SIZE,
  });

  // ホームの ListRow と同じ modifiers（常時のカード背景はなし、選択中だけハイライト）
  const rowModifiers = useMemo(
    () => [
      ...LIST_ROW_STATIC,
      ...(selectionMode && selected
        ? [background(highlightColor, shapes.roundedRectangle({ cornerRadius: 14 }))]
        : []),
      padding({ bottom: LIST_ROW_GAP }),
      contentShape(shapes.rectangle()),
      onTapGesture(() => onPress(entry)),
    ],
    [highlightColor, selectionMode, selected, onPress, entry],
  );

  const content = (
    <HStack alignment="center" spacing={12} modifiers={rowModifiers}>
      <RNHostView matchContents>
        <View pointerEvents="none" style={styles.thumbnailClip}>
          {entry.thumbnailUrl ? (
            <Image
              source={{ uri: entry.thumbnailUrl }}
              style={FILL}
              contentFit="cover"
              transition={0}
              recyclingKey={entry.id}
            />
          ) : localUri ? (
            <VideoThumbnail
              uri={localUri}
              width={THUMBNAIL_SIZE}
              height={THUMBNAIL_SIZE}
              onGenerated={handleGenerated}
            />
          ) : (
            <View style={styles.thumbnailPlaceholder} />
          )}
          {selectionMode ? (
            <SelectionBadge selected={selected} size={badgeSize} />
          ) : null}
        </View>
      </RNHostView>

      <VStack alignment="leading" spacing={2} modifiers={ROW_TEXT_COLUMN}>
        <SwiftText modifiers={titleModifiers}>
          {entry.title || "動画"}
        </SwiftText>
        {meta.length > 0 ? (
          <SwiftText modifiers={metaModifiers}>{meta}</SwiftText>
        ) : null}
      </VStack>
    </HStack>
  );

  // 複数選択モード中はタップで選択をトグルするため、長押しメニューは出さない。
  if (selectionMode) return content;

  return (
    <LibraryItemMenu
      entry={entry}
      localUri={localUri}
      posterUri={posterUri}
      previewSize={previewSize}
      previewOpen={previewOpen}
      onShare={onShare}
      onSaveToPhotos={onSaveToPhotos}
      onDelete={onDelete}
      onPreviewOpen={onPreviewOpen}
      onPreviewClose={onPreviewClose}
    >
      {content}
    </LibraryItemMenu>
  );
});

// ----------------------------------------
// タイル（タイル表示）
// ----------------------------------------

type LibraryTileProps = {
  entry: LibraryEntry;
  localUri: string | null;
  previewOpen: boolean;
  selectionMode: boolean;
  selected: boolean;
  highlightColor: string;
  tileSize: Size;
  titleModifiers: Modifiers;
  metaModifiers: Modifiers;
  onPress: (entry: LibraryEntry) => void;
  onShare: (entry: LibraryEntry) => void;
  onSaveToPhotos: (entry: LibraryEntry) => void;
  onDelete: (entry: LibraryEntry) => void;
  onPreviewOpen: (entry: LibraryEntry) => void;
  onPreviewClose: (entry: LibraryEntry) => void;
};

const LibraryTile = memo(function LibraryTile({
  entry,
  localUri,
  previewOpen,
  selectionMode,
  selected,
  highlightColor,
  tileSize,
  titleModifiers,
  metaModifiers,
  onPress,
  onShare,
  onSaveToPhotos,
  onDelete,
  onPreviewOpen,
  onPreviewClose,
}: LibraryTileProps) {
  const { posterUri, previewSize, handleGenerated } = useLibraryThumbnail(
    entry,
    localUri,
  );
  const meta = formatEntryMeta(entry);

  // ホームの GridTile と同じく、タイル幅の内側に 8px の余白を取った寸法を使う
  const thumbSize = useMemo<Size>(() => {
    const width = tileSize.width - TILE_PADDING * 2;
    return { width, height: Math.round((width * 9) / 16) };
  }, [tileSize.width]);
  const badgeSize = selectionBadgeSize(thumbSize);

  const tileModifiers = useMemo(
    () => [
      padding({ all: TILE_PADDING }), // background より前に置く（ホームと同じ）
      frame({ width: tileSize.width, alignment: "leading" }),
      ...(selectionMode && selected
        ? [background(highlightColor, shapes.roundedRectangle({ cornerRadius: 16 }))]
        : []),
      contentShape(shapes.rectangle()),
      onTapGesture(() => onPress(entry)),
    ],
    [tileSize.width, entry, onPress, selectionMode, selected, highlightColor],
  );

  const content = (
    <VStack alignment="leading" spacing={6} modifiers={tileModifiers}>
      <RNHostView matchContents>
        <View
          pointerEvents="none"
          style={[
            styles.tileThumbClip,
            { width: thumbSize.width, height: thumbSize.height },
          ]}
        >
          {entry.thumbnailUrl ? (
            <Image
              source={{ uri: entry.thumbnailUrl }}
              style={FILL}
              contentFit="cover"
              transition={0}
              recyclingKey={entry.id}
            />
          ) : localUri ? (
            <VideoThumbnail
              uri={localUri}
              width={thumbSize.width}
              height={thumbSize.height}
              onGenerated={handleGenerated}
            />
          ) : (
            <View
              style={[
                styles.thumbnailPlaceholder,
                { width: thumbSize.width, height: thumbSize.height },
              ]}
            />
          )}
          {selectionMode ? (
            <SelectionBadge selected={selected} size={badgeSize} />
          ) : null}
        </View>
      </RNHostView>

      <SwiftText modifiers={titleModifiers}>{entry.title || "動画"}</SwiftText>
      {meta.length > 0 ? (
        <SwiftText modifiers={metaModifiers}>{meta}</SwiftText>
      ) : null}
    </VStack>
  );

  if (selectionMode) return content;

  return (
    <LibraryItemMenu
      entry={entry}
      localUri={localUri}
      posterUri={posterUri}
      previewSize={previewSize}
      previewOpen={previewOpen}
      onShare={onShare}
      onSaveToPhotos={onSaveToPhotos}
      onDelete={onDelete}
      onPreviewOpen={onPreviewOpen}
      onPreviewClose={onPreviewClose}
    >
      {content}
    </LibraryItemMenu>
  );
});

// ----------------------------------------
// 一覧（results-list と同じ SwiftUI の Host + LazyVStack）
// ----------------------------------------

type Entry = { key: string; entry: LibraryEntry };
type GridRow = { key: string; entries: Entry[] };

const entryKeyExtractor = (e: Entry) => e.key;
const gridRowKeyExtractor = (row: GridRow) => row.key;

type GridRowProps = {
  entries: Entry[];
  tileSize: Size;
  previewEntryId: string | null;
  selectionMode: boolean;
  selectedIds: ReadonlySet<string>;
  highlightColor: string;
  titleModifiers: Modifiers;
  metaModifiers: Modifiers;
  onPress: (entry: LibraryEntry) => void;
  onShare: (entry: LibraryEntry) => void;
  onSaveToPhotos: (entry: LibraryEntry) => void;
  onDelete: (entry: LibraryEntry) => void;
  onPreviewOpen: (entry: LibraryEntry) => void;
  onPreviewClose: (entry: LibraryEntry) => void;
};

const LibraryGridRow = memo(function LibraryGridRow({
  entries,
  tileSize,
  previewEntryId,
  selectionMode,
  selectedIds,
  highlightColor,
  titleModifiers,
  metaModifiers,
  onPress,
  onShare,
  onSaveToPhotos,
  onDelete,
  onPreviewOpen,
  onPreviewClose,
}: GridRowProps) {
  const spacerModifiers = useMemo(
    () => [frame({ width: tileSize.width })],
    [tileSize.width],
  );

  return (
    <HStack alignment="top" spacing={GRID_GAP} modifiers={GRID_ROW_STATIC}>
      {entries.map(({ key, entry }) => (
        <LibraryTile
          key={key}
          entry={entry}
          localUri={resolveLibraryEntryUri(entry)}
          previewOpen={previewEntryId === entry.id}
          selectionMode={selectionMode}
          selected={selectionMode && selectedIds.has(entry.id)}
          highlightColor={highlightColor}
          tileSize={tileSize}
          titleModifiers={titleModifiers}
          metaModifiers={metaModifiers}
          onPress={onPress}
          onShare={onShare}
          onSaveToPhotos={onSaveToPhotos}
          onDelete={onDelete}
          onPreviewOpen={onPreviewOpen}
          onPreviewClose={onPreviewClose}
        />
      ))}
      {entries.length === 1 && <Spacer modifiers={spacerModifiers} />}
    </HStack>
  );
});

export type LibraryListProps = {
  entries: LibraryEntry[];
  bottomInset: number;
  viewMode: ViewMode;
  selectionMode: boolean;
  selectedIds: ReadonlySet<string>;
  onOpen: (entry: LibraryEntry) => void;
  onToggleSelect: (entry: LibraryEntry) => void;
  onShare: (entry: LibraryEntry) => void;
  onSaveToPhotos: (entry: LibraryEntry) => void;
  onDelete: (entry: LibraryEntry) => void;
};

export function LibraryList({
  entries,
  bottomInset,
  viewMode,
  selectionMode,
  selectedIds,
  onOpen,
  onToggleSelect,
  onShare,
  onSaveToPhotos,
  onDelete,
}: LibraryListProps) {
  const theme = useTheme();
  const colorScheme = useColorScheme();
  const { width: windowWidth } = useWindowDimensions();

  // どの行のプレビューが開いているか。行はリサイクルされるため、行内の
  // useState ではなく一覧側で持つ。
  const [previewEntryId, setPreviewEntryId] = useState<string | null>(null);

  const handlePreviewOpen = useCallback((entry: LibraryEntry) => {
    setPreviewEntryId(entry.id);
  }, []);

  const handlePreviewClose = useCallback((entry: LibraryEntry) => {
    setPreviewEntryId((current) => (current === entry.id ? null : current));
  }, []);

  // 行のタップ・メニュー操作では、動画プレイヤーを開く前にプレビューを解放する
  const closePreview = useCallback(() => setPreviewEntryId(null), []);

  const handleOpen = useCallback(
    (entry: LibraryEntry) => {
      closePreview();
      onOpen(entry);
    },
    [closePreview, onOpen],
  );

  // 選択モード中のタップは再生ではなく選択トグル
  const handlePress = useCallback(
    (entry: LibraryEntry) => {
      if (selectionMode) {
        closePreview();
        onToggleSelect(entry);
      } else {
        handleOpen(entry);
      }
    },
    [closePreview, handleOpen, onToggleSelect, selectionMode],
  );

  const handleShare = useCallback(
    (entry: LibraryEntry) => {
      closePreview();
      onShare(entry);
    },
    [closePreview, onShare],
  );

  const handleSaveToPhotos = useCallback(
    (entry: LibraryEntry) => {
      closePreview();
      onSaveToPhotos(entry);
    },
    [closePreview, onSaveToPhotos],
  );

  const handleDelete = useCallback(
    (entry: LibraryEntry) => {
      closePreview();
      onDelete(entry);
    },
    [closePreview, onDelete],
  );

  // 文字はホームの results-list.tsx と同じ組み合わせに揃える
  // （タイトル: リスト16/medium・タイル13/medium、サブ: 12/本文色60%）
  const titleModifiers = useMemo<Modifiers>(
    () => [
      font({ size: 16, weight: "medium" }),
      foregroundStyle(theme.text),
      lineLimit(2),
    ],
    [theme.text],
  );

  const metaModifiers = useMemo<Modifiers>(
    () => [
      font({ size: 12 }),
      foregroundStyle(theme.text),
      opacity(0.6),
      lineLimit(1),
    ],
    [theme.text],
  );

  const tileTitleModifiers = useMemo<Modifiers>(
    () => [
      font({ size: 13, weight: "medium" }),
      foregroundStyle(theme.text),
      lineLimit(2),
    ],
    [theme.text],
  );

  const tileMetaModifiers = useMemo<Modifiers>(
    () => [
      font({ size: 12 }),
      foregroundStyle(theme.text),
      opacity(0.6),
      lineLimit(1),
    ],
    [theme.text],
  );

  const decoratedEntries = useMemo<Entry[]>(
    () => entries.map((entry) => ({ key: entry.id, entry })),
    [entries],
  );

  // ホームと同じく、実際のコンテナ幅を測ってタイル寸法を出す
  const [contentWidth, setContentWidth] = useState(
    windowWidth * CONTENT_WIDTH_RATIO,
  );
  const onContentLayout = useCallback((e: LayoutChangeEvent) => {
    setContentWidth(e.nativeEvent.layout.width);
  }, []);

  const tileSize = useMemo<Size>(() => {
    const width = Math.floor(
      (contentWidth - GRID_GAP - GRID_SIDE_MARGIN * 2) / 2,
    );
    return { width, height: Math.round((width * 9) / 16) };
  }, [contentWidth]);

  const gridRows = useMemo<GridRow[]>(() => {
    const rows: GridRow[] = [];
    for (let i = 0; i < decoratedEntries.length; i += 2) {
      const pair = decoratedEntries.slice(i, i + 2);
      rows.push({ key: pair.map((e) => e.key).join("|"), entries: pair });
    }
    return rows;
  }, [decoratedEntries]);

  const lazyStackModifiers = useMemo(
    () => [padding({ top: 4, bottom: bottomInset })],
    [bottomInset],
  );

  const renderRow = useCallback(
    ({ item }: { item: Entry }) => (
      <LibraryRow
        entry={item.entry}
        localUri={resolveLibraryEntryUri(item.entry)}
        previewOpen={previewEntryId === item.entry.id}
        selectionMode={selectionMode}
        selected={selectionMode && selectedIds.has(item.entry.id)}
        highlightColor={theme.backgroundSelected}
        titleModifiers={titleModifiers}
        metaModifiers={metaModifiers}
        onPress={handlePress}
        onShare={handleShare}
        onSaveToPhotos={handleSaveToPhotos}
        onDelete={handleDelete}
        onPreviewOpen={handlePreviewOpen}
        onPreviewClose={handlePreviewClose}
      />
    ),
    [
      previewEntryId,
      selectionMode,
      selectedIds,
      theme.backgroundSelected,
      titleModifiers,
      metaModifiers,
      handlePress,
      handleShare,
      handleSaveToPhotos,
      handleDelete,
      handlePreviewOpen,
      handlePreviewClose,
    ],
  );

  const renderGridRow = useCallback(
    ({ item }: { item: GridRow }) => (
      <LibraryGridRow
        entries={item.entries}
        tileSize={tileSize}
        previewEntryId={previewEntryId}
        selectionMode={selectionMode}
        selectedIds={selectedIds}
        highlightColor={theme.backgroundSelected}
        titleModifiers={tileTitleModifiers}
        metaModifiers={tileMetaModifiers}
        onPress={handlePress}
        onShare={handleShare}
        onSaveToPhotos={handleSaveToPhotos}
        onDelete={handleDelete}
        onPreviewOpen={handlePreviewOpen}
        onPreviewClose={handlePreviewClose}
      />
    ),
    [
      tileSize,
      previewEntryId,
      selectionMode,
      selectedIds,
      theme.backgroundSelected,
      tileTitleModifiers,
      tileMetaModifiers,
      handlePress,
      handleShare,
      handleSaveToPhotos,
      handleDelete,
      handlePreviewOpen,
      handlePreviewClose,
    ],
  );

  return (
    <View className="mt-2 w-[94%] flex-1" onLayout={onContentLayout}>
      <Host
        colorScheme={colorScheme === "dark" ? "dark" : "light"}
        style={{ flex: 1, width: "100%" }}
      >
        <VStack alignment="leading" spacing={0} modifiers={ROOT_FRAME}>
          <ScrollView modifiers={SCROLL_MODIFIERS}>
            <LazyVStack
              alignment="leading"
              spacing={viewMode === "grid" ? GRID_ROW_SPACING : 0}
              modifiers={lazyStackModifiers}
            >
              {viewMode === "grid" ? (
                <LazyVStack.ForEach
                  key="grid"
                  data={gridRows}
                  keyExtractor={gridRowKeyExtractor}
                  estimatedItemSize={tileSize.height + 60 + GRID_ROW_GAP}
                  overscanCount={OVERSCAN}
                >
                  {renderGridRow}
                </LazyVStack.ForEach>
              ) : (
                <LazyVStack.ForEach
                  key="list"
                  data={decoratedEntries}
                  keyExtractor={entryKeyExtractor}
                  estimatedItemSize={ROW_ESTIMATED_HEIGHT}
                  overscanCount={OVERSCAN}
                >
                  {renderRow}
                </LazyVStack.ForEach>
              )}
            </LazyVStack>
          </ScrollView>
        </VStack>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  thumbnailClip: {
    width: THUMBNAIL_SIZE,
    height: THUMBNAIL_SIZE,
    borderRadius: 8,
    overflow: "hidden",
    backgroundColor: THUMBNAIL_PLACEHOLDER_BG,
  },
  tileThumbClip: {
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: THUMBNAIL_PLACEHOLDER_BG,
  },
  thumbnailPlaceholder: {
    width: THUMBNAIL_SIZE,
    height: THUMBNAIL_SIZE,
  },
  previewBox: {
    overflow: "hidden",
    borderRadius: 20,
    backgroundColor: PREVIEW_PLACEHOLDER_BG,
  },
});
