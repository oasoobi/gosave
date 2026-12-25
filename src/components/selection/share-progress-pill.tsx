import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import React from "react";
import {
  ActivityIndicator,
  Platform,
  PlatformColor,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useTheme } from "@/hooks/use-theme";
import {
  formatMultiShareProgressDetail,
  getMultiShareProgressTitle,
  type MultiShareProgressState,
} from "@/lib/multi-share-rules";

const hasGlass =
  Platform.OS === "ios" &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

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
  const theme = useTheme();

  const title = getMultiShareProgressTitle(progress);
  const detail = formatMultiShareProgressDetail(progress);
  const showCancel = progress.phase !== "opening" && onCancel != null;

  const content = (
    <>
      <ActivityIndicator size="small" />
      <View style={styles.texts}>
        <Text
          style={[styles.title, { color: theme.text }]}
          numberOfLines={1}
        >
          {title}
        </Text>
        {detail.length > 0 && (
          <Text style={[styles.progress, { color: theme.textSecondary }]}>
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
          style={({ pressed }) => pressed && styles.pressed}
        >
          <Text style={styles.cancel}>中止</Text>
        </Pressable>
      )}
    </>
  );

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom }]}>
      {hasGlass ? (
        <GlassView glassEffectStyle="regular" style={styles.pill}>
          {content}
        </GlassView>
      ) : (
        <View style={[styles.pill, styles.pillFallback]}>{content}</View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: "absolute",
    left: 16,
    right: 16,
    alignItems: "flex-start",
  },
  pill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    maxWidth: "100%",
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 22,
  },
  pillFallback: {
    backgroundColor: "rgba(120,120,128,0.32)",
  },
  texts: {
    flexShrink: 1,
    gap: 1,
  },
  title: {
    fontSize: 14,
    fontWeight: "600",
  },
  progress: {
    fontSize: 12,
    fontWeight: "500",
  },
  cancel: {
    color: PlatformColor("systemRed"),
    fontSize: 15,
    fontWeight: "600",
  },
  pressed: {
    opacity: 0.55,
  },
});
