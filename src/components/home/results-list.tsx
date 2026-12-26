import {
  Host,
  HStack,
  Image,
  LazyVStack,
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
  onTapGesture,
  opacity,
  padding,
  scrollDismissesKeyboard,
  shapes,
} from "@expo/ui/swift-ui/modifiers";
import React, { memo, useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  LayoutChangeEvent,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";

import { ItemThumbnail } from "@/components/home/item-thumbnail";
import { ThemedText } from "@/components/themed-text";
import type { ScrapedItem } from "@/engine/types";
import { useTheme } from "@/hooks/use-theme";
import {
  buildFolderBoard,
  buildGridRows,
  buildListRows,
  toggleFolderKey,
  type FolderGridRow,
  type FolderListRow,
  type FolderNode,
} from "@/lib/folder-groups";
import {
  getMediaIdentity,
  hasResolvableMedia,
} from "@/lib/media-source-rules";
import type { ViewMode } from "@/lib/multi-select";

type Size = { width: number; height: number };
type Entry = { key: string; item: ScrapedItem };
type Modifiers = ReturnType<typeof font>[];

const GRID_GAP = 8;
const CONTENT_WIDTH_RATIO = 0.94;
const LIST_THUMB_SIZE: Size = { width: 56, height: 56 };
const LIST_ROW_ESTIMATED_HEIGHT = 76;
const OVERSCAN = 3;
const TILE_PADDING = 8;
const GRID_SIDE_MARGIN = 0;
const GRID_ROW_SPACING = 0;   // 0のまま
const GRID_ROW_GAP = 8;      // 追加(好みで調整)
const LIST_ROW_GAP = 8;

const GRID_ROW_STATIC = [
  padding({ bottom: GRID_ROW_GAP }),
  frame({ maxWidth: Infinity, alignment: "center" }),
];

// ---- 静的 modifiers(モジュール外) ----
const LIST_ROW_STATIC = [
  padding({ horizontal: 8, vertical: 8 }),
  frame({ maxWidth: Infinity, alignment: "leading" }),
];
const LIST_TEXT_COLUMN = [frame({ maxWidth: Infinity, alignment: "leading" })];
const HEADER_PADDING = [padding({ bottom: 6, horizontal: 8 })];
const ROOT_FRAME = [
  frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "top" }),
];
const SCROLL_MODIFIERS = [
  frame({ maxWidth: Infinity, maxHeight: Infinity }),
  scrollDismissesKeyboard("interactively"),
];

// ---- キー付与:index に依存せず、重複だけ連番で区別 ----
const baseKey = (item: ScrapedItem) =>
  `${item.id}-${getMediaIdentity(item) ?? item.image ?? ""}`;

function assignKeys(items: ScrapedItem[]): Entry[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = baseKey(item);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { key: n === 0 ? base : `${base}#${n}`, item };
  });
}

const rowKeyExtractor = (row: { key: string }) => row.key;

// ---- フォルダ見出し(タップで開閉) ----
type FolderHeaderRowProps = {
  node: FolderNode<Entry>;
  collapsed: boolean;
  onToggle: (key: string) => void;
  titleModifiers: Modifiers;
  countModifiers: Modifiers;
  secondaryColor: string;
};

const FolderHeaderRow = memo(function FolderHeaderRow({
  node,
  collapsed,
  onToggle,
  titleModifiers,
  countModifiers,
  secondaryColor,
}: FolderHeaderRowProps) {
  const rowModifiers = useMemo(
    () => [
      padding({
        top: 6,
        bottom: 6,
        leading: 8 + Math.min(node.depth, 6) * 16,
        trailing: 8,
      }),
      frame({ maxWidth: Infinity, alignment: "leading" }),
      contentShape(shapes.rectangle()),
      onTapGesture(() => onToggle(node.key)),
    ],
    [node.key, node.depth, onToggle]
  );
  return (
    <HStack alignment="center" spacing={6} modifiers={rowModifiers}>
      <Image
        systemName={collapsed ? "chevron.right" : "chevron.down"}
        size={11}
        color={secondaryColor}
      />
      <Image systemName="folder.fill" size={16} color={secondaryColor} />
      <SwiftText modifiers={titleModifiers}>{node.name}</SwiftText>
      <Spacer />
      <SwiftText modifiers={countModifiers}>{node.count}</SwiftText>
    </HStack>
  );
});

// ---- 行コンポーネント(memo) ----
type ListRowProps = {
  item: ScrapedItem;
  selected: boolean;
  selectionMode: boolean;
  highlightColor: string;
  onPress: (item: ScrapedItem) => void;
  onDownloadItem: (item: ScrapedItem) => void;
  titleModifiers: Modifiers;
  subModifiers: Modifiers;
};

const ListRow = memo(
  function ListRow({
    item,
    selected,
    selectionMode,
    highlightColor,
    onPress,
    onDownloadItem,
    titleModifiers,
    subModifiers,
  }: ListRowProps) {
    const rowModifiers = useMemo(
      () => [
        ...LIST_ROW_STATIC,
        ...(selectionMode && selected
          ? [background(highlightColor, shapes.roundedRectangle({ cornerRadius: 14 }))]
          : []),
        padding({ bottom: LIST_ROW_GAP }),
        contentShape(shapes.rectangle()),
        onTapGesture(() => onPress(item)),
      ],
      [item, onPress, selectionMode, selected, highlightColor]
    );
    return (
      <HStack alignment="center" spacing={12} modifiers={rowModifiers}>
        <ItemThumbnail
          item={item}
          size={LIST_THUMB_SIZE}
          radius={8}
          selectionMode={selectionMode}
          selected={selected}
          onDownloadItem={onDownloadItem}
        />
        <VStack alignment="leading" spacing={2} modifiers={LIST_TEXT_COLUMN}>
          <SwiftText modifiers={titleModifiers}>{item.title}</SwiftText>
          <SwiftText modifiers={subModifiers}>
            {hasResolvableMedia(item) ? "動画URLあり" : "動画URLなし"}
          </SwiftText>
        </VStack>
      </HStack>
    );
  },
  (prev, next) =>
    prev.item === next.item &&
    prev.selected === next.selected &&
    prev.selectionMode === next.selectionMode &&
    prev.highlightColor === next.highlightColor &&
    prev.onPress === next.onPress &&
    prev.onDownloadItem === next.onDownloadItem &&
    prev.titleModifiers === next.titleModifiers &&
    prev.subModifiers === next.subModifiers
);

type GridRowProps = {
  entries: Entry[];
  tileSize: Size;
  selectionMode: boolean;
  selectedIds: ReadonlySet<string>;
  highlightColor: string;
  onPress: (item: ScrapedItem) => void;
  onDownloadItem: (item: ScrapedItem) => void;
  tileTitleModifiers: Modifiers;
};

const GridRowView = memo(
  function GridRowView({
    entries,
    tileSize,
    selectionMode,
    selectedIds,
    highlightColor,
    onPress,
    onDownloadItem,
    tileTitleModifiers,
  }: GridRowProps) {
    const spacerModifiers = useMemo(
      () => [frame({ width: tileSize.width })],
      [tileSize.width]
    );
    return (
      <HStack alignment="top" spacing={GRID_GAP} modifiers={GRID_ROW_STATIC}>
        {entries.map((e) => (
          <GridTile
            key={e.key}
            item={e.item}
            tileSize={tileSize}
            selected={selectionMode && selectedIds.has(e.item.id)}
            selectionMode={selectionMode}
            highlightColor={highlightColor}
            onPress={onPress}
            onDownloadItem={onDownloadItem}
            titleModifiers={tileTitleModifiers}
          />
        ))}
        {entries.length === 1 && <Spacer modifiers={spacerModifiers} />}
      </HStack>
    );
  },
  (prev, next) =>
    prev.tileSize === next.tileSize &&
    prev.onPress === next.onPress &&
    prev.onDownloadItem === next.onDownloadItem &&
    prev.tileTitleModifiers === next.tileTitleModifiers &&
    prev.selectionMode === next.selectionMode &&
    prev.selectedIds === next.selectedIds &&
    prev.highlightColor === next.highlightColor &&
    prev.entries.length === next.entries.length &&
    prev.entries.every((e, i) => e.item === next.entries[i].item)
);

type GridTileProps = {
  item: ScrapedItem;
  tileSize: Size;
  selected: boolean;
  selectionMode: boolean;
  highlightColor: string;
  onPress: (item: ScrapedItem) => void;
  onDownloadItem: (item: ScrapedItem) => void;
  titleModifiers: Modifiers;
};

const GridTile = memo(function GridTile({
  item,
  tileSize,
  selected,
  selectionMode,
  highlightColor,
  onPress,
  onDownloadItem,
  titleModifiers,
}: GridTileProps) {
  const thumbSize = useMemo<Size>(() => {
    const width = tileSize.width - TILE_PADDING * 2;
    return { width, height: Math.round((width * 9) / 16) };
  }, [tileSize.width]);

  const tileModifiers = useMemo(
    () => [
      padding({ all: TILE_PADDING }), // background より前に置く
      frame({ width: tileSize.width, alignment: "leading" }),
      ...(selectionMode && selected
        ? [background(highlightColor, shapes.roundedRectangle({ cornerRadius: 16 }))]
        : []),
      contentShape(shapes.rectangle()),
      onTapGesture(() => onPress(item)),
    ],
    [tileSize.width, item, onPress, selectionMode, selected, highlightColor]
  );
  return (
    <VStack alignment="leading" spacing={6} modifiers={tileModifiers}>
      <ItemThumbnail
        item={item}
        size={thumbSize}
        radius={16}
        selectionMode={selectionMode}
        selected={selected}
        onDownloadItem={onDownloadItem}
      />
      <SwiftText modifiers={titleModifiers}>{item.title}</SwiftText>
    </VStack>
  );
});

// ---- 本体 ----
type Props = {
  items: ScrapedItem[];
  loading: boolean;
  error: string | null;
  bottomInset: number;
  /** 表示方法（画面ヘッダーのメニューから切り替える） */
  viewMode: ViewMode;
  /** 複数選択モード中か */
  selectionMode: boolean;
  /** 選択中のアイテム ID（item.id） */
  selectedIds: ReadonlySet<string>;
  onSelectItem: (item: ScrapedItem) => void; // 親側で useCallback 推奨
  onToggleSelect: (item: ScrapedItem) => void; // 選択モード中のタップ
  /** 長押しメニューの「動画をダウンロード」 */
  onDownloadItem: (item: ScrapedItem) => void;
};

export function ResultsList({
  items,
  loading,
  error,
  bottomInset,
  viewMode,
  selectionMode,
  selectedIds,
  onSelectItem,
  onToggleSelect,
  onDownloadItem,
}: Props) {
  const { width: windowWidth } = useWindowDimensions();
  const colorScheme = useColorScheme();
  const theme = useTheme();

  const entries = useMemo(() => assignKeys(items), [items]);

  // folderPath を持つ項目があるときだけフォルダ分けする（無ければ従来どおり平坦な並び）
  const board = useMemo(() => buildFolderBoard(entries), [entries]);

  // 折りたたんだフォルダのキー。空 = すべて開いた状態（初期状態）
  const [collapsedFolders, setCollapsedFolders] = useState<ReadonlySet<string>>(
    () => new Set<string>()
  );

  // 新しい取得結果が来たら、すべて開いた状態に戻す
  useEffect(() => {
    setCollapsedFolders(new Set<string>());
  }, [items]);

  const toggleFolder = useCallback((key: string) => {
    setCollapsedFolders((prev) => toggleFolderKey(prev, key));
  }, []);

  const [contentWidth, setContentWidth] = useState(
    windowWidth * CONTENT_WIDTH_RATIO
  );
  const onContentLayout = useCallback((e: LayoutChangeEvent) => {
    setContentWidth(e.nativeEvent.layout.width);
  }, []);

  const tileSize = useMemo<Size>(() => {
    const width = Math.floor(
      (contentWidth - GRID_GAP - GRID_SIDE_MARGIN * 2) / 2
    );
    return { width, height: Math.round((width * 9) / 16) };
  }, [contentWidth]);

  const listRows = useMemo(
    () => buildListRows(board, collapsedFolders),
    [board, collapsedFolders]
  );
  const gridRows = useMemo(
    () => buildGridRows(board, collapsedFolders),
    [board, collapsedFolders]
  );

  // 選択モード中のタップは再生ではなく選択トグル
  const itemPress = useCallback(
    (item: ScrapedItem) => {
      if (selectionMode) {
        onToggleSelect(item);
      } else {
        onSelectItem(item);
      }
    },
    [selectionMode, onSelectItem, onToggleSelect]
  );

  // theme.text 依存の modifiers は色が変わるときだけ作り直す
  const titleModifiers = useMemo(
    () => [font({ size: 16, weight: "medium" }), foregroundStyle(theme.text), lineLimit(2)],
    [theme.text]
  );
  const subModifiers = useMemo(
    () => [font({ size: 12 }), foregroundStyle(theme.text), opacity(0.6)],
    [theme.text]
  );
  const tileTitleModifiers = useMemo(
    () => [font({ size: 13, weight: "medium" }), foregroundStyle(theme.text), lineLimit(2)],
    [theme.text]
  );
  const folderTitleModifiers = useMemo(
    () => [font({ size: 15, weight: "semibold" }), foregroundStyle(theme.text), lineLimit(1)],
    [theme.text]
  );

  const renderListRow = useCallback(
    ({ item: row }: { item: FolderListRow<Entry> }) => {
      if (row.kind === "folder") {
        return (
          <FolderHeaderRow
            node={row.node}
            collapsed={row.collapsed}
            onToggle={toggleFolder}
            titleModifiers={folderTitleModifiers}
            countModifiers={subModifiers}
            secondaryColor={theme.textSecondary}
          />
        );
      }

      const e = row.entry;
      return (
        <ListRow
          item={e.item}
          selected={selectionMode && selectedIds.has(e.item.id)}
          selectionMode={selectionMode}
          highlightColor={theme.backgroundSelected}
          onPress={itemPress}
          onDownloadItem={onDownloadItem}
          titleModifiers={titleModifiers}
          subModifiers={subModifiers}
        />
      );
    },
    [
      toggleFolder,
      folderTitleModifiers,
      itemPress,
      onDownloadItem,
      titleModifiers,
      subModifiers,
      selectionMode,
      selectedIds,
      theme.backgroundSelected,
      theme.textSecondary,
    ]
  );

  const renderGridRow = useCallback(
    ({ item: row }: { item: FolderGridRow<Entry> }) => {
      if (row.kind === "folder") {
        return (
          <FolderHeaderRow
            node={row.node}
            collapsed={row.collapsed}
            onToggle={toggleFolder}
            titleModifiers={folderTitleModifiers}
            countModifiers={subModifiers}
            secondaryColor={theme.textSecondary}
          />
        );
      }

      return (
        <GridRowView
          entries={row.entries}
          tileSize={tileSize}
          selectionMode={selectionMode}
          selectedIds={selectedIds}
          highlightColor={theme.backgroundSelected}
          onPress={itemPress}
          onDownloadItem={onDownloadItem}
          tileTitleModifiers={tileTitleModifiers}
        />
      );
    },
    [
      toggleFolder,
      folderTitleModifiers,
      itemPress,
      onDownloadItem,
      subModifiers,
      tileSize,
      tileTitleModifiers,
      selectionMode,
      selectedIds,
      theme.backgroundSelected,
      theme.textSecondary,
    ]
  );

  const lazyStackModifiers = useMemo(
    () => [padding({ top: 4, bottom: bottomInset })],
    [bottomInset]
  );

  return (
    <View className="mt-2 w-[94%] flex-1" onLayout={onContentLayout}>
      {loading && (
        <View className="py-2">
          <ActivityIndicator />
        </View>
      )}

      {!loading && error && <ThemedText className="py-2">{error}</ThemedText>}

      {!loading && !error && items.length > 0 && (
        <Host
          colorScheme={colorScheme === "dark" ? "dark" : "light"}
          style={{ flex: 1, width: "100%" }}
        >
          <VStack alignment="leading" spacing={0} modifiers={ROOT_FRAME}>
            {!selectionMode && (
              <HStack alignment="center" modifiers={HEADER_PADDING}>
                <SwiftText modifiers={subModifiers}>{items.length}件</SwiftText>
                <Spacer />
              </HStack>
            )}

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
                    keyExtractor={rowKeyExtractor}
                    estimatedItemSize={tileSize.height + 52 + GRID_ROW_GAP}
                    overscanCount={OVERSCAN}
                  >
                    {renderGridRow}
                  </LazyVStack.ForEach>
                ) : (
                  <LazyVStack.ForEach
                    key="list"
                    data={listRows}
                    keyExtractor={rowKeyExtractor}
                    estimatedItemSize={LIST_ROW_ESTIMATED_HEIGHT}
                    overscanCount={OVERSCAN}
                  >
                    {renderListRow}
                  </LazyVStack.ForEach>
                )}
              </LazyVStack>
            </ScrollView>
          </VStack>
        </Host>
      )}
    </View>
  );
}
