import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import { SymbolView, type SFSymbol } from "expo-symbols";
import React from "react";
import { Platform, PlatformColor, Pressable, View } from "react-native";
import { styled } from "react-native-css";

const StyledGlassView = styled(GlassView, { className: "style" });

const hasGlass =
  Platform.OS === "ios" &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

// 2ボタン（ホームの共有・ダウンロード）で 84px。ボタンが1つ増えるごとに 48px 足す。
// ライブラリの3ボタン（共有・写真アプリに保存・削除）は 84 + 48 = 132px。
const CAPSULE = "h-[48px] flex-row items-center rounded-full px-[6px]";
const CAPSULE_BASE_WIDTH = 84;
const CAPSULE_WIDTH_PER_EXTRA_ACTION = 48;

function capsuleWidthFor(actionCount: number): number {
  return (
    CAPSULE_BASE_WIDTH +
    Math.max(0, actionCount - 2) * CAPSULE_WIDTH_PER_EXTRA_ACTION
  );
}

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
  const capsuleWidth = capsuleWidthFor(actions.length);
  const buttons = actions.map((action) => {
    const isDisabled = action.disabled ?? false;

    return (
      <Pressable
        key={action.key}
        onPress={action.onPress}
        disabled={isDisabled}
        hitSlop={6}
        accessibilityRole="button"
        accessibilityLabel={action.label}
        accessibilityState={{ disabled: isDisabled }}
        className={`h-[48px] flex-1 items-center justify-center ${
          isDisabled ? "opacity-35" : "active:opacity-55"
        }`}
      >
        <SymbolView
          name={action.icon}
          size={16}
          weight="medium"
          tintColor={PlatformColor(action.destructive ? "systemRed" : "label")}
          resizeMode="scaleAspectFit"
          style={{ width: 24, height: 24 }}
        />
      </Pressable>
    );
  });

  return (
    <View
      pointerEvents="box-none"
      className="absolute left-4 right-4 items-start"
      style={{ bottom }}
    >
      {hasGlass ? (
        <StyledGlassView
          glassEffectStyle="regular"
          isInteractive
          className={CAPSULE}
          style={{ width: capsuleWidth }}
        >
          {buttons}
        </StyledGlassView>
      ) : (
        <View className={`${CAPSULE} bg-[#78788052]`} style={{ width: capsuleWidth }}>
          {buttons}
        </View>
      )}
    </View>
  );
}
