import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { SymbolView } from "expo-symbols";
import React from "react";
import {
  Platform,
  PlatformColor,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";

import { useTheme } from "@/hooks/use-theme";
import { formatSelectedCount, getSelectAllLabel } from "@/lib/multi-select";

const hasGlass =
  Platform.OS === "ios" &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

type Props = {
  selectedCount: number;
  allSelected: boolean;
  topInset: number;
  disabled?: boolean;
  onToggleSelectAll: () => void;
  onDone: () => void;
};

/**
 * 複数選択モードの上部バー（iOS ファイルアプリ風）。
 * 左: 「すべて選択」/「解除」ピル、中央: 「{N}項目」、右: 青い丸の完了ボタン。
 */
export function SelectionTopBar({
  selectedCount,
  allSelected,
  topInset,
  disabled = false,
  onToggleSelectAll,
  onDone,
}: Props) {
  const theme = useTheme();
  const selectAllLabel = getSelectAllLabel(allSelected);

  const pillText = (
    <Text style={[styles.pillText, { color: theme.text }]}>{selectAllLabel}</Text>
  );

  return (
    <View style={[styles.container, { paddingTop: topInset + 8 }]}>
      <View style={styles.row}>
        <Pressable
          onPress={onToggleSelectAll}
          disabled={disabled}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel={selectAllLabel}
          accessibilityState={{ disabled }}
          style={({ pressed }) => [
            disabled && styles.dim,
            !hasGlass && pressed && styles.pressed,
          ]}
        >
          {hasGlass ? (
            <GlassView
              glassEffectStyle="regular"
              isInteractive
              pointerEvents="none"
              style={styles.pill}
            >
              {pillText}
            </GlassView>
          ) : (
            <View style={[styles.pill, styles.pillFallback]}>{pillText}</View>
          )}
        </Pressable>

        <View pointerEvents="none" style={styles.center}>
          <Text style={[styles.countText, { color: theme.text }]}>
            {formatSelectedCount(selectedCount)}
          </Text>
        </View>

        <Pressable
          onPress={onDone}
          disabled={disabled}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="選択を完了"
          accessibilityState={{ disabled }}
          style={({ pressed }) => [
            disabled && styles.dim,
            pressed && styles.pressed,
          ]}
        >
          <View style={styles.doneButton}>
            <SymbolView
              name="checkmark"
              size={20}
              weight="semibold"
              tintColor="#FFFFFF"
              resizeMode="scaleAspectFit"
              style={{ width: 20, height: 20 }}
            />
          </View>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    width: "100%",
    paddingHorizontal: 16,
    paddingBottom: 8,
  },
  row: {
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  pill: {
    height: 38,
    paddingHorizontal: 16,
    borderRadius: 19,
    alignItems: "center",
    justifyContent: "center",
  },
  pillFallback: {
    backgroundColor: "rgba(120,120,128,0.28)",
  },
  pillText: {
    fontSize: 15,
    fontWeight: "500",
  },
  center: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  countText: {
    fontSize: 17,
    fontWeight: "600",
  },
  doneButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: PlatformColor("systemBlue"),
    alignItems: "center",
    justifyContent: "center",
  },
  pressed: {
    opacity: 0.65,
  },
  dim: {
    opacity: 0.4,
  },
});
