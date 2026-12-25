import {
  GlassView,
  isGlassEffectAPIAvailable,
  isLiquidGlassAvailable,
} from "expo-glass-effect";
import React, { useEffect } from "react";
import { Platform, View } from "react-native";
import Animated, {
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from "react-native-reanimated";

import {
  HEADER_ACTION_CELL_HEIGHT,
  HEADER_CAPSULE_PADDING,
  calcHeaderCapsuleWidthAt,
  calcMenuSlotScaleAt,
  calcMenuSlotWidthAt,
} from "@/lib/header-action-capsule-rules";

// 他のボタン（collection-menu-button / downloadQueueButton / settingsButton）も参照する。
export {
  HEADER_ACTION_CELL_HEIGHT,
  HEADER_ACTION_CELL_WIDTH,
} from "@/lib/header-action-capsule-rules";

const hasGlass =
  Platform.OS === "ios" &&
  isLiquidGlassAvailable() &&
  isGlassEffectAPIAvailable();

const CAPSULE_HEIGHT = HEADER_ACTION_CELL_HEIGHT; // 48

// ⋯ の畳み方:
// - SwiftUI の Menu はアンマウントすると再マウント時に表示が飛ぶ（useAssets も再読み込みされる）ため、
//   常にマウントしたまま幅・不透明度・スケールだけを 0 ↔ 1 の進捗で往復させる。
// - 進捗はカプセル幅（92 ↔ 132）と同じ shared value を使うので、伸縮とアイコンの出入りが完全に同期する。
// - カプセル本体（GlassView）の不透明度は 1 のまま。expo-glass-effect は祖先の alpha が 0.02 以下だと
//   ガラス効果を二度と張り付けない実装なので、外枠は幅だけを動かす。
const CAPSULE_SPRING_CONFIG = {
  // duration は体感時間（実時間は約1.5倍）。SearchBar の開閉（withTiming 250ms）と近いテンポにしている。
  duration: 220,
  // 臨界減衰（バネらしい減速感は残しつつ行き過ぎない）。
  dampingRatio: 1,
  // 念のためオーバーシュートは禁止（幅が超えると ⋯ の隙間やカプセルの端がはみ出すため）。
  overshootClamping: true,
  reduceMotion: ReduceMotion.System,
};

// 外枠（幅はアニメーション）。ガラス本体はこの内側で flex:1 で追従する。
const capsuleFrameStyle = {
  height: CAPSULE_HEIGHT,
};

// ガラス/半透明背景の面。内側の幅いっぱいに伸び、中身は右詰めで並べる
// （右端にアンカーされるので、幅が変わっても ↓ と ⚙ は画面に対して動かない）。
const capsuleSurfaceStyle = {
  flex: 1,
  flexDirection: "row" as const,
  alignItems: "center" as const,
  justifyContent: "flex-end" as const,
  borderRadius: CAPSULE_HEIGHT / 2,
  paddingHorizontal: HEADER_CAPSULE_PADDING,
};

// ⋯ のスロット。幅 0..40 で伸縮し、40 未満の間は overflow hidden で中身（40×48 の Host）をクリップする。
const menuSlotStyle = {
  height: CAPSULE_HEIGHT,
  alignItems: "center" as const,
  justifyContent: "center" as const,
  overflow: "hidden" as const,
};

type Props = {
  /** 先頭に置く「表示と操作（⋯）」ボタン。showMenu=false の間は幅0へ畳んで隠す。 */
  menu: React.ReactNode;
  /** ⋯ を表示するか（ホームでは一覧が1件以上あるとき true）。 */
  showMenu: boolean;
  /** ⋯ の右に並べるボタン（↓ / ⚙）。折りたたみ中もアンマウントせず右端に固定する。 */
  children: React.ReactNode;
};

/**
 * ホーム右上の「表示と操作（⋯）」「ダウンロードキュー（↓）」「設定（⚙）」を
 * 1つの横長ガラスカプセルにまとめるコンテナ。
 *
 * 見た目・寸法は SelectionBottomBar のカプセルに揃えている（3ボタン: 132 × 48）。
 * ⋯ を隠すときは 2ボタン分（92 × 48）へ左側だけを縮め、↓ と ⚙ は右端のまま静止させる。
 * カプセル自体がガラスを持つので、中に並べるボタン側は
 * variant="embedded" で個別のガラス丸を外す（二重ガラス防止）。
 */
export function HeaderActionCapsule({ menu, showMenu, children }: Props) {
  // 1 = ⋯ あり（132幅）、0 = ⋯ なし（92幅）。初期値から正しい状態で描画し、初回マウントでは動かさない。
  const progress = useSharedValue(showMenu ? 1 : 0);

  useEffect(() => {
    progress.value = withSpring(showMenu ? 1 : 0, CAPSULE_SPRING_CONFIG);
  }, [progress, showMenu]);

  const capsuleFrameAnimatedStyle = useAnimatedStyle(() => ({
    width: calcHeaderCapsuleWidthAt(progress.value),
  }));

  const menuSlotAnimatedStyle = useAnimatedStyle(() => {
    const p = progress.value;
    return {
      width: calcMenuSlotWidthAt(p),
      opacity: p,
      transform: [{ scale: calcMenuSlotScaleAt(p) }],
    };
  });

  const content = (
    <>
      <Animated.View
        style={[menuSlotStyle, menuSlotAnimatedStyle]}
        // 畳みきる前からフェード中の ⋯ は触れない・読み上げない。
        pointerEvents={showMenu ? "auto" : "none"}
        accessibilityElementsHidden={!showMenu}
        importantForAccessibility={showMenu ? "auto" : "no-hide-descendants"}
      >
        {menu}
      </Animated.View>
      {children}
    </>
  );

  return (
    <Animated.View style={[capsuleFrameStyle, capsuleFrameAnimatedStyle]}>
      {hasGlass ? (
        <GlassView
          glassEffectStyle="regular"
          isInteractive
          style={capsuleSurfaceStyle}
        >
          {content}
        </GlassView>
      ) : (
        <View style={[capsuleSurfaceStyle, { backgroundColor: "#78788052" }]}>
          {content}
        </View>
      )}
    </Animated.View>
  );
}
