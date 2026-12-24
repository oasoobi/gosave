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
import { formatShareProgress } from "@/lib/multi-select";

const hasGlass =
  Platform.OS === "ios" &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

type Props = {
  current: number;
  total: number;
  title: string;
  bottom: number;
  onCancel: () => void;
};

/**
 * 複数件の共有を順番に進めている間の進捗表示（共有 2/3 など）と中止ボタン。
 * 下端の選択操作バーの上に浮かせる。
 */
export function ShareProgressPill({
  current,
  total,
  title,
  bottom,
  onCancel,
}: Props) {
  const theme = useTheme();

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
        <Text style={[styles.progress, { color: theme.textSecondary }]}>
          {formatShareProgress(current, total)}
        </Text>
      </View>
      <Pressable
        onPress={onCancel}
        hitSlop={10}
        accessibilityRole="button"
        accessibilityLabel="共有を中止"
        style={({ pressed }) => pressed && styles.pressed}
      >
        <Text style={styles.cancel}>中止</Text>
      </Pressable>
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
