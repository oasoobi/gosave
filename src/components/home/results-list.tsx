import {
  Host,
  HStack,
  LazyVStack,
  Picker,
  ScrollView,
  Spacer,
  Text as SwiftText,
  VStack,
} from "@expo/ui/swift-ui";
import {
  contentShape,
  font,
  foregroundStyle,
  frame,
  lineLimit,
  onTapGesture,
  opacity,
  padding,
  pickerStyle,
  scrollDismissesKeyboard,
  shapes,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import React, { memo, useCallback, useMemo, useState } from "react";
import {
  ActivityIndicator,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";

import { ItemThumbnail } from "@/components/home/item-thumbnail";
import { ThemedText } from "@/components/themed-text";
import type { ScrapedItem } from "@/engine/types";
import { useTheme } from "@/hooks/use-theme";

type ViewMode = "list" | "grid";
type Size = { width: number; height: number };
type Entry = { key: string; item: ScrapedItem };
type GridRow = { key: string; entries: Entry[] };
type Modifiers = ReturnType<typeof font>[];

const GRID_GAP = 8;
const GRID_ROW_SPACING = 16;
const CONTENT_WIDTH_RATIO = 0.94;
const LIST_THUMB_SIZE: Size = { width: 56, height: 56 };
const LIST_ROW_ESTIMATED_HEIGHT = 76;
const OVERSCAN = 3;

// ---- 静的 modifiers(モジュール外) ----
const LIST_ROW_STATIC = [
  padding({ vertical: 8 }),
  frame({ maxWidth: Infinity, alignment: "leading" }),
  contentShape(shapes.rectangle()),
];
const LIST_TEXT_COLUMN = [frame({ maxWidth: Infinity, alignment: "leading" })];
const HEADER_PADDING = [padding({ bottom: 6 })];
const PICKER_MODIFIERS = [pickerStyle("segmented"), frame({ width: 112, height: 32 })];
const ROOT_FRAME = [
  frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: "top" }),
];
const SCROLL_MODIFIERS = [
  frame({ maxWidth: Infinity, maxHeight: Infinity }),
  scrollDismissesKeyboard("interactively"),
];
const TAG_LIST = [tag("list")];
const TAG_GRID = [tag("grid")];

// ---- キー付与:index に依存せず、重複だけ連番で区別 ----
const baseKey = (item: ScrapedItem) =>
  `${item.id}-${item.mediaUrl ?? item.image ?? ""}`;

function assignKeys(items: ScrapedItem[]): Entry[] {
  const seen = new Map<string, number>();
  return items.map((item) => {
    const base = baseKey(item);
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return { key: n === 0 ? base : `${base}#${n}`, item };
  });
}

const entryKeyExtractor = (e: Entry) => e.key;
const gridRowKeyExtractor = (row: GridRow) => row.key;

// ---- 行コンポーネント(memo) ----
type ListRowProps = {
  item: ScrapedItem;
  onSelect: (item: ScrapedItem) => void;
  titleModifiers: Modifiers;
  subModifiers: Modifiers;
};

const ListRow = memo(
  function ListRow({ item, onSelect, titleModifiers, subModifiers }: ListRowProps) {
    const rowModifiers = useMemo(
      () => [...LIST_ROW_STATIC, onTapGesture(() => onSelect(item))],
      [item, onSelect]
    );
    return (
      <HStack alignment="center" spacing={12} modifiers={rowModifiers}>
        <ItemThumbnail item={item} size={LIST_THUMB_SIZE} radius={8} />
        <VStack alignment="leading" spacing={2} modifiers={LIST_TEXT_COLUMN}>
          <SwiftText modifiers={titleModifiers}>{item.title}</SwiftText>
          <SwiftText modifiers={subModifiers}>
            {item.mediaUrl ? "動画URLあり" : "動画URLなし"}
          </SwiftText>
        </VStack>
      </HStack>
    );
  },
  (prev, next) =>
    prev.item === next.item &&
    prev.onSelect === next.onSelect &&
    prev.titleModifiers === next.titleModifiers &&
    prev.subModifiers === next.subModifiers
);

type GridRowProps = {
  entries: Entry[];
  tileSize: Size;
  onSelect: (item: ScrapedItem) => void;
  tileTitleModifiers: Modifiers;
};

const GridRowView = memo(
  function GridRowView({ entries, tileSize, onSelect, tileTitleModifiers }: GridRowProps) {
    const spacerModifiers = useMemo(
      () => [frame({ width: tileSize.width })],
      [tileSize.width]
    );
    return (
      <HStack alignment="top" spacing={GRID_GAP}>
        {entries.map((e) => (
          <GridTile
            key={e.key}
            item={e.item}
            tileSize={tileSize}
            onSelect={onSelect}
            titleModifiers={tileTitleModifiers}
          />
        ))}
        {entries.length === 1 && <Spacer modifiers={spacerModifiers} />}
      </HStack>
    );
  },
  (prev, next) =>
    prev.tileSize === next.tileSize &&
    prev.onSelect === next.onSelect &&
    prev.tileTitleModifiers === next.tileTitleModifiers &&
    prev.entries.length === next.entries.length &&
    prev.entries.every((e, i) => e.item === next.entries[i].item)
);

type GridTileProps = {
  item: ScrapedItem;
  tileSize: Size;
  onSelect: (item: ScrapedItem) => void;
  titleModifiers: Modifiers;
};

const GridTile = memo(function GridTile({
  item,
  tileSize,
  onSelect,
  titleModifiers,
}: GridTileProps) {
  const tileModifiers = useMemo(
    () => [
      frame({ width: tileSize.width, alignment: "leading" }),
      contentShape(shapes.rectangle()),
      onTapGesture(() => onSelect(item)),
    ],
    [tileSize.width, item, onSelect]
  );
  return (
    <VStack alignment="leading" spacing={6} modifiers={tileModifiers}>
      <ItemThumbnail item={item} size={tileSize} radius={14} />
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
  onSelectItem: (item: ScrapedItem) => void; // 親側で useCallback 推奨
};

export function ResultsList({
  items,
  loading,
  error,
  bottomInset,
  onSelectItem,
}: Props) {
  const [viewMode, setViewMode] = useState<ViewMode>("list");
  const { width: windowWidth } = useWindowDimensions();
  const colorScheme = useColorScheme();
  const theme = useTheme();

  const entries = useMemo(() => assignKeys(items), [items]);

  const tileSize = useMemo<Size>(() => {
    const width = Math.floor((windowWidth * CONTENT_WIDTH_RATIO - GRID_GAP) / 2);
    return { width, height: Math.round((width * 9) / 16) };
  }, [windowWidth]);

  const gridRows = useMemo<GridRow[]>(() => {
    const rows: GridRow[] = [];
    for (let i = 0; i < entries.length; i += 2) {
      const pair = entries.slice(i, i + 2);
      rows.push({ key: pair.map((e) => e.key).join("|"), entries: pair });
    }
    return rows;
  }, [entries]);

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

  const renderListRow = useCallback(
    ({ item: e }: { item: Entry }) => (
      <ListRow
        item={e.item}
        onSelect={onSelectItem}
        titleModifiers={titleModifiers}
        subModifiers={subModifiers}
      />
    ),
    [onSelectItem, titleModifiers, subModifiers]
  );

  const renderGridRow = useCallback(
    ({ item: row }: { item: GridRow }) => (
      <GridRowView
        entries={row.entries}
        tileSize={tileSize}
        onSelect={onSelectItem}
        tileTitleModifiers={tileTitleModifiers}
      />
    ),
    [onSelectItem, tileSize, tileTitleModifiers]
  );

  const lazyStackModifiers = useMemo(
    () => [padding({ top: 4, bottom: bottomInset })],
    [bottomInset]
  );

  return (
    <View className="mt-2 w-[94%] flex-1">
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
            <HStack alignment="center" modifiers={HEADER_PADDING}>
              <SwiftText modifiers={subModifiers}>{items.length}件</SwiftText>
              <Spacer />
              <Picker
                modifiers={PICKER_MODIFIERS}
                selection={viewMode}
                onSelectionChange={(s) => setViewMode(s as ViewMode)}
              >
                <SwiftText modifiers={TAG_LIST}>リスト</SwiftText>
                <SwiftText modifiers={TAG_GRID}>タイル</SwiftText>
              </Picker>
            </HStack>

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
                    estimatedItemSize={tileSize.height + 52}
                    overscanCount={OVERSCAN}
                  >
                    {renderGridRow}
                  </LazyVStack.ForEach>
                ) : (
                  <LazyVStack.ForEach
                    key="list"
                    data={entries}
                    keyExtractor={entryKeyExtractor}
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
