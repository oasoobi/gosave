import { Button, ContextMenu, RNHostView } from "@expo/ui/swift-ui";
import { Image } from "expo-image";
import React, { useCallback, useMemo, useState } from "react";
import { View, type ViewStyle, Linking } from "react-native";
import {setStringAsync} from "expo-clipboard"

import { SelectionBadge } from "@/components/selection/selection-badge";
import { VideoThumbnail } from "@/components/video-thumbnail";
import type { ScrapedItem } from "@/engine/types";
import { saveImage, shareImage } from "@/lib/image-actions";
import { hasPlayableMedia } from "@/lib/swipe-navigation";
import {
  getCachedThumbnail,
  type ThumbnailResult,
} from "@/lib/video-thumbnail-queue";

const DEFAULT_PREVIEW_SIZE = { width: 300, height: 300 };
const PLACEHOLDER_BG = "rgba(128,128,128,0.2)";

const FILL = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
} as const;

const PREVIEW_BASE: ViewStyle = {
  overflow: "hidden",
  borderRadius: 20,
  backgroundColor: "#111",
};

function fitImageSize(
  width: number,
  height: number,
  maxWidth = 300,
  maxHeight = 400
) {
  const ratio = Math.min(maxWidth / width, maxHeight / height);
  return {
    width: Math.round(width * ratio),
    height: Math.round(height * ratio),
  };
}

type Props = {
  item: ScrapedItem;
  size: { width: number; height: number };
  radius: number;
  /** 複数選択モード中は長押しメニューを出さず、選択丸バッジを重ねる */
  selectionMode?: boolean;
  selected?: boolean;
  /** 長押しメニューの「動画をダウンロード」（動画アイテムのみ表示） */
  onDownloadItem?: (item: ScrapedItem) => void;
};

export const ItemThumbnail = React.memo(function ItemThumbnail({
  item,
  size,
  radius,
  selectionMode = false,
  selected = false,
  onDownloadItem,
}: Props) {
  const [generated, setGenerated] = useState<{
    sourceUri: string;
    result: ThumbnailResult;
  } | null>(null);

  const handleGenerated = useCallback(
    (sourceUri: string, nextUri: string, w: number, h: number) => {
      setGenerated({
        sourceUri,
        result: { uri: nextUri, width: w, height: h },
      });
    },
    []
  );

  const currentResult =
    !item.image && item.mediaUrl
      ? getCachedThumbnail(item.mediaUrl) ??
        (generated?.sourceUri === item.mediaUrl ? generated.result : null)
      : null;

  const uri = item.image ?? currentResult?.uri ?? undefined;

  const thumbStyle = useMemo<ViewStyle>(
    () => ({
      width: size.width,
      height: size.height,
      borderRadius: radius,
      overflow: "hidden",
      backgroundColor: PLACEHOLDER_BG,
    }),
    [size.width, size.height, radius]
  );

  const previewStyle = useMemo<ViewStyle>(() => {
    const s = currentResult
      ? fitImageSize(currentResult.width, currentResult.height)
      : DEFAULT_PREVIEW_SIZE;
    return { ...PREVIEW_BASE, width: s.width, height: s.height };
  }, [currentResult]);

  // Linkex など遅延解決の項目は直リンクURLを持たないので、共有ページのURLをコピーする
  const copyTarget = item.mediaUrl ?? item.pageUrl;
  const onCopy = useCallback(
    () => setStringAsync(copyTarget),
    [copyTarget],
  );
  const onOpen = useCallback(() => Linking.openURL(item.pageUrl), [item.pageUrl]);
  const onSave = useCallback(() => void saveImage(uri), [uri]);
  const onShare = useCallback(() => void shareImage(uri), [uri]);
  const onDownload = useCallback(
    () => onDownloadItem?.(item),
    [onDownloadItem, item],
  );
  // 動画URLがあるアイテム（動画アイテム）だけダウンロードを出す
  const canDownload = onDownloadItem != null && hasPlayableMedia(item);

  const badgeSize = Math.min(
    28,
    Math.max(18, Math.round(Math.min(size.width, size.height) * 0.32)),
  );

  const thumbnail = (
    <RNHostView matchContents>
      {/* タッチは SwiftUI 側に任せる(スクロール/長押しを奪わない) */}
      <View pointerEvents="none" style={thumbStyle}>
        {item.image ? (
          <Image
            source={{ uri: item.image }}
            recyclingKey={item.image}
            transition={0}
            style={FILL}
            contentFit="cover"
          />
        ) : item.mediaUrl ? (
          <VideoThumbnail
            uri={item.mediaUrl}
            width={size.width}
            height={size.height}
            onGenerated={handleGenerated}
          />
        ) : null}
        {selectionMode ? (
          <SelectionBadge selected={selected} size={badgeSize} />
        ) : null}
      </View>
    </RNHostView>
  );

  // 選択モード中はタップで選択をトグルするため、長押しコンテキストメニューは出さない。
  if (selectionMode) {
    return thumbnail;
  }

  return (
    <ContextMenu>
      <ContextMenu.Trigger>{thumbnail}</ContextMenu.Trigger>

      <ContextMenu.Preview>
        <RNHostView matchContents>
          <View pointerEvents="none" style={previewStyle}>
            {uri ? (
              <Image
                source={{ uri }}
                recyclingKey={uri}
                transition={0}
                style={FILL}
                contentFit="contain"
              />
            ) : null}
          </View>
        </RNHostView>
      </ContextMenu.Preview>

      <ContextMenu.Items>
        {canDownload ? (
          <Button
            label="動画をダウンロード"
            systemImage="arrow.down.circle"
            onPress={onDownload}
          />
        ) : null}
        <Button label="リンクをコピー" systemImage="doc.on.doc" onPress={onCopy} />
        <Button label="ページを開く" systemImage="safari" onPress={onOpen} />
        <Button label="画像を保存" systemImage="square.and.arrow.down" onPress={onSave} />
        <Button label="共有" systemImage="square.and.arrow.up" onPress={onShare} />
      </ContextMenu.Items>
    </ContextMenu>
  );
});
