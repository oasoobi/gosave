import {
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import React from "react";
import {
  ActivityIndicator,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";

import { GlassView } from "@/components/glass-view";
import {
  formatMultiShareProgressDetail,
  getMultiShareProgressTitle,
  type MultiShareProgressState,
} from "@/lib/multi-share-rules";

const hasGlass =
  Platform.OS === "ios" &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

const PILL = "flex-row items-center gap-[10px] max-w-full rounded-[22px] px-[14px] py-[10px]";

type Props = {
  progress: MultiShareProgressState;
  bottom: number;
  onCancel?: () => void;
};

/**
 * 一括共有の進捗表示と中止ボタン。
 * - ダウンロード中: タイトル + 「ダウンロード中 X/Y」+ 中止ボタン
 * - 共有シート表示中: 「共有シートを開いています…」（中止ボタンなし）
 * - フォールバックの順次共有中: タイトル + 「共有 X/Y」+ 中止ボタン
 * 下端の選択操作バーの上に浮かせる。
 */
export function ShareProgressPill({ progress, bottom, onCancel }: Props) {
  const title = getMultiShareProgressTitle(progress);
  const detail = formatMultiShareProgressDetail(progress);
  const showCancel = progress.phase !== "opening" && onCancel != null;

  const content = (
    <>
      <ActivityIndicator size="small" />
      <View className="shrink gap-[1px]">
        <Text
          className="text-[14px] font-semibold text-text"
          numberOfLines={1}
        >
          {title}
        </Text>
        {detail.length > 0 && (
          <Text className="text-[12px] font-medium text-text-secondary">
            {detail}
          </Text>
        )}
      </View>
      {showCancel && (
        <Pressable
          onPress={onCancel}
          hitSlop={10}
          accessibilityRole="button"
          accessibilityLabel="共有を中止"
          className="active:opacity-55"
        >
          <Text className="text-[15px] font-semibold text-[platformColor(systemRed)]">
            中止
          </Text>
        </Pressable>
      )}
    </>
  );

  return (
    <View
      pointerEvents="box-none"
      className="absolute left-[16px] right-[16px] items-start"
      style={{ bottom }}
    >
      {hasGlass ? (
        <GlassView glassEffectStyle="regular" className={PILL}>
          {content}
        </GlassView>
      ) : (
        <View className={`${PILL} bg-[rgba(120,120,128,0.32)]`}>{content}</View>
      )}
    </View>
  );
}
