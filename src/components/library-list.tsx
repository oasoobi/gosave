import {
  Button,
  ContextMenu,
  Host,
  HStack,
  LazyVStack,
  RNHostView,
  ScrollView,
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
  padding,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import { Image } from "expo-image";
import { VideoView, useVideoPlayer } from "expo-video";
import React, { memo, useCallback, useMemo, useState } from "react";
import { StyleSheet, useColorScheme, View } from "react-native";

import { VideoThumbnail } from "@/components/video-thumbnail";
import { useTheme } from "@/hooks/use-theme";
import { resolveLibraryEntryUri } from "@/lib/app-library";
import type { LibraryEntry } from "@/lib/app-library-rules";
import { formatBytes } from "@/lib/download-size";
import { getCachedThumbnail } from "@/lib/video-thumbnail-queue";

type Modifiers = ReturnType<typeof font>[];

const THUMBNAIL_SIZE = 64;
const ROW_ESTIMATED_HEIGHT = 84;
const ROW_SPACING = 8;
const OVERSCAN = 3;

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
// 行（SwiftUI の ContextMenu）
// ----------------------------------------

type LibraryRowProps = {
  entry: LibraryEntry;
  localUri: string | null;
  previewOpen: boolean;
  titleModifiers: Modifiers;
  metaModifiers: Modifiers;
  rowBackground: string;
  onOpen: (entry: LibraryEntry) => void;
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
  titleModifiers,
  metaModifiers,
  rowBackground,
  onOpen,
  onShare,
  onSaveToPhotos,
  onDelete,
  onPreviewOpen,
  onPreviewClose,
}: LibraryRowProps) {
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

  const meta = formatEntryMeta(entry);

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

  const rowModifiers = useMemo(
    () => [
      padding({ all: 10 }),
      frame({ maxWidth: Infinity, alignment: "leading" }),
      background(rowBackground, shapes.roundedRectangle({ cornerRadius: 16 })),
      contentShape(shapes.rectangle()),
      onTapGesture(() => onOpen(entry)),
    ],
    [rowBackground, onOpen, entry],
  );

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
      <ContextMenu.Trigger>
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
      </ContextMenu.Trigger>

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
});

// ----------------------------------------
// 一覧（results-list と同じ SwiftUI の Host + LazyVStack）
// ----------------------------------------

export type LibraryListProps = {
  entries: LibraryEntry[];
  bottomInset: number;
  onOpen: (entry: LibraryEntry) => void;
  onShare: (entry: LibraryEntry) => void;
  onSaveToPhotos: (entry: LibraryEntry) => void;
  onDelete: (entry: LibraryEntry) => void;
};

export function LibraryList({
  entries,
  bottomInset,
  onOpen,
  onShare,
  onSaveToPhotos,
  onDelete,
}: LibraryListProps) {
  const theme = useTheme();
  const colorScheme = useColorScheme();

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

  const titleModifiers = useMemo<Modifiers>(
    () => [
      font({ size: 16, weight: "semibold" }),
      foregroundStyle(theme.text),
      lineLimit(2),
    ],
    [theme.text],
  );

  const metaModifiers = useMemo<Modifiers>(
    () => [
      font({ size: 14, weight: "medium" }),
      foregroundStyle(theme.textSecondary),
      lineLimit(1),
    ],
    [theme.textSecondary],
  );

  const keyExtractor = useCallback((entry: LibraryEntry) => entry.id, []);

  const lazyStackModifiers = useMemo(
    () => [padding({ top: 8, bottom: bottomInset })],
    [bottomInset],
  );

  const renderRow = useCallback(
    ({ item }: { item: LibraryEntry }) => (
      <LibraryRow
        entry={item}
        localUri={resolveLibraryEntryUri(item)}
        previewOpen={previewEntryId === item.id}
        titleModifiers={titleModifiers}
        metaModifiers={metaModifiers}
        rowBackground={theme.backgroundElement}
        onOpen={handleOpen}
        onShare={handleShare}
        onSaveToPhotos={handleSaveToPhotos}
        onDelete={handleDelete}
        onPreviewOpen={handlePreviewOpen}
        onPreviewClose={handlePreviewClose}
      />
    ),
    [
      previewEntryId,
      titleModifiers,
      metaModifiers,
      theme.backgroundElement,
      handleOpen,
      handleShare,
      handleSaveToPhotos,
      handleDelete,
      handlePreviewOpen,
      handlePreviewClose,
    ],
  );

  return (
    <View className="mt-2 w-[94%] flex-1">
      <Host
        colorScheme={colorScheme === "dark" ? "dark" : "light"}
        style={{ flex: 1, width: "100%" }}
      >
        <VStack alignment="leading" spacing={0} modifiers={ROOT_FRAME}>
          <ScrollView showsIndicators={false} modifiers={SCROLL_MODIFIERS}>
            <LazyVStack
              alignment="leading"
              spacing={ROW_SPACING}
              modifiers={lazyStackModifiers}
            >
              <LazyVStack.ForEach
                data={entries}
                keyExtractor={keyExtractor}
                estimatedItemSize={ROW_ESTIMATED_HEIGHT}
                overscanCount={OVERSCAN}
              >
                {renderRow}
              </LazyVStack.ForEach>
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
    borderRadius: 12,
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
