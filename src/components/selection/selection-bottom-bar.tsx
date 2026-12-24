import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { SymbolView, type SFSymbol } from "expo-symbols";
import React from "react";
import {
  Platform,
  PlatformColor,
  Pressable,
  StyleSheet,
  View,
} from "react-native";

const hasGlass =
  Platform.OS === "ios" &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

export type SelectionBarAction = {
  key: string;
  icon: SFSymbol;
  label: string;
  onPress: () => void;
  disabled?: boolean;
  destructive?: boolean;
};

type Props = {
  actions: SelectionBarAction[];
  /** 画面下端からの余白（安全領域 + 余白） */
  bottom: number;
};

/**
 * 複数選択モードの左下に浮かぶガラス調カプセルの操作バー。
 * 選択数が 0 件のときは各ボタンが disabled（dim）になる。
 */
export function SelectionBottomBar({ actions, bottom }: Props) {
  const buttons = actions.map((action) => {
    const isDisabled = action.disabled ?? false;
    const tint = action.destructive
      ? PlatformColor("systemRed")
      : PlatformColor("label");

    return (
      <Pressable
        key={action.key}
        onPress={action.onPress}
        disabled={isDisabled}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={action.label}
        accessibilityState={{ disabled: isDisabled }}
        style={({ pressed }) => [
          styles.actionButton,
          isDisabled && styles.dim,
          pressed && !isDisabled && styles.pressed,
        ]}
      >
        <SymbolView
          name={action.icon}
          size={22}
          weight="medium"
          tintColor={tint}
          resizeMode="scaleAspectFit"
          style={styles.actionIcon}
        />
      </Pressable>
    );
  });

  return (
    <View pointerEvents="box-none" style={[styles.wrap, { bottom }]}>
      {hasGlass ? (
        <GlassView
          glassEffectStyle="regular"
          isInteractive
          style={styles.capsule}
        >
          {buttons}
        </GlassView>
      ) : (
        <View style={[styles.capsule, styles.capsuleFallback]}>{buttons}</View>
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
  capsule: {
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 6,
    borderRadius: 28,
  },
  capsuleFallback: {
    backgroundColor: "rgba(120,120,128,0.32)",
  },
  actionButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  actionIcon: {
    width: 24,
    height: 24,
  },
  pressed: {
    opacity: 0.55,
  },
  dim: {
    opacity: 0.35,
  },
});
