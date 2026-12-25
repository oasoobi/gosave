import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { SymbolView } from "expo-symbols";
import { styled } from "react-native-css";
import React from "react";
import { Platform, Pressable, Text, View } from "react-native";

import { useTheme } from "@/hooks/use-theme";
import { formatSelectedCount, getSelectAllLabel } from "@/lib/multi-select";

const StyledGlassView = styled(GlassView, { className: "style" });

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
  const dim = disabled ? "opacity-40" : "";

  const selectAllButton = (
    <Pressable
      onPress={onToggleSelectAll}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={selectAllLabel}
      accessibilityState={{ disabled }}
      className={`h-11 items-center justify-center rounded-full px-4 ${
        hasGlass ? "" : "bg-[#78788047] active:opacity-60"
      } ${dim}`}
    >
      <Text className="text-[15px] font-medium" style={{ color: theme.text }}>
        {selectAllLabel}
      </Text>
    </Pressable>
  );

  return (
    <View className="w-full px-4 pb-2" style={{ paddingTop: topInset + 8 }}>
      <View className="h-11 flex-row items-center justify-between">
        {hasGlass ? (
          <StyledGlassView glassEffectStyle="regular" isInteractive className="rounded-full">
            {selectAllButton}
          </StyledGlassView>
        ) : (
          selectAllButton
        )}

        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <Text className="text-[17px] font-semibold" style={{ color: theme.text }}>
            {formatSelectedCount(selectedCount)}
          </Text>
        </View>

        <StyledGlassView
          glassEffectStyle="regular"
          tintColor="#0A84FF"
          isInteractive
          className={`h-10 w-10 rounded-full ${hasGlass ? "" : "bg-[#0A84FF]"}`}
        >
          <Pressable
            onPress={onDone}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel="選択を完了"
            accessibilityState={{ disabled }}
            className={`h-10 w-10 items-center justify-center ${dim}`}
          >
            <SymbolView name="checkmark" size={20} weight="semibold" tintColor="#FFFFFF" />
          </Pressable>
        </StyledGlassView>
      </View>
    </View>
  );
}
