import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import React from "react";
import { Platform, View } from "react-native";

const hasGlass =
  Platform.OS === "ios" &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

// SelectionBottomBar の3ボタン（132 × 48、左右パディング 6、各ボタン 40）と同じ寸法。
export const HEADER_ACTION_CELL_WIDTH = 40;
export const HEADER_ACTION_CELL_HEIGHT = 48;

const CAPSULE_PADDING = 6;
const CAPSULE_WIDTH = HEADER_ACTION_CELL_WIDTH * 3 + CAPSULE_PADDING * 2; // 132
const CAPSULE_HEIGHT = HEADER_ACTION_CELL_HEIGHT; // 48

const capsuleStyle = {
  width: CAPSULE_WIDTH,
  height: CAPSULE_HEIGHT,
  flexDirection: "row" as const,
  alignItems: "center" as const,
  borderRadius: CAPSULE_HEIGHT / 2,
  paddingHorizontal: CAPSULE_PADDING,
};

type Props = {
  children: React.ReactNode;
};

/**
 * ホーム右上の「表示と操作（⋯）」「ダウンロードキュー（↓）」「設定（⚙）」を
 * 1つの横長ガラスカプセルにまとめるコンテナ。
 *
 * 見た目・寸法は SelectionBottomBar のカプセルに揃えている。
 * カプセル自体がガラスを持つので、中に並べるボタン側は
 * variant="embedded" で個別のガラス丸を外す（二重ガラス防止）。
 */
export function HeaderActionCapsule({ children }: Props) {
  if (hasGlass) {
    return (
      <GlassView
        glassEffectStyle="regular"
        isInteractive
        style={capsuleStyle}
      >
        {children}
      </GlassView>
    );
  }

  return (
    <View style={[capsuleStyle, { backgroundColor: "#78788052" }]}>
      {children}
    </View>
  );
}
