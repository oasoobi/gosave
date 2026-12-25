import {
  Background,
  Button,
  ControlGroup,
  Divider,
  Host,
  HStack,
  Image,
  Label,
  Menu,
  Picker,
  Text,
} from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  background,
  buttonBorderShape,
  buttonStyle,
  contentShape,
  disabled,
  font,
  foregroundStyle,
  frame,
  labelsHidden,
  labelStyle,
  padding,
  pickerStyle,
  shapes,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import React from "react";
import { PlatformColor, useColorScheme } from "react-native";

import {
  HEADER_ACTION_CELL_HEIGHT,
  HEADER_ACTION_CELL_WIDTH,
} from "@/components/home/header-action-capsule";
import { isViewMode, type ViewMode } from "@/lib/multi-select";

import { useAssets } from "expo-asset";

export type CollectionMenuAction = {
  key: string;
  label: string;
  systemImage: SFSymbol;
  onPress: () => void;
  disabled?: boolean;
};

type Props = {
  viewMode: ViewMode;
  onViewModeChange: (mode: ViewMode) => void;
  actions: CollectionMenuAction[];
  /**
   * "standalone"（既定）: 単体の丸ガラスボタン（ライブラリタブなど）。
   * "embedded": HeaderActionCapsule の中に並べる透明スタイル（ガラスはカプセル側が持つ）。
   */
  variant?: "standalone" | "embedded";
};

// useAssets に毎回新しい配列を渡すと再読み込みの原因になるためモジュール定数にする。
// 前半4枚がライトモード用、後半4枚がダークモード用（白線）。
const MENU_ICONS = [
  require("../../assets/icons/list-on.png"),
  require("../../assets/icons/list-off.png"),
  require("../../assets/icons/grid-on.png"),
  require("../../assets/icons/grid-off.png"),
  require("../../assets/icons/list-on-dark.png"),
  require("../../assets/icons/list-off-dark.png"),
  require("../../assets/icons/grid-on-dark.png"),
  require("../../assets/icons/grid-off-dark.png"),
];

// SettingsButton / DownloadQueueButton と同じ、丸いガラス調のアイコンボタン。
const TRIGGER_MODIFIERS = [
  buttonBorderShape("circle"),
  buttonStyle("glass"),
  foregroundStyle(PlatformColor("label")),
  accessibilityLabel("表示と操作"),
];

// カプセル内では個別のガラス丸を外し、plain スタイルでセル全体（40 × 48）をタップ領域にする。
const EMBEDDED_TRIGGER_MODIFIERS = [
  buttonStyle("plain"),
  foregroundStyle(PlatformColor("label")),
  frame({ width: HEADER_ACTION_CELL_WIDTH, height: HEADER_ACTION_CELL_HEIGHT }),
  contentShape(shapes.rectangle()),
  accessibilityLabel("表示と操作"),
];

/**
 * iPhone 純正「電話」アプリのフィルタボタン風メニュー。
 * 上部: リスト表示 / タイル表示の切り替え（パレットピッカーで選択中にチェック）
 * 下部: 一括ダウンロード・選択などの操作ボタン
 */
export function CollectionMenuButton({
  viewMode,
  onViewModeChange,
  actions,
  variant = "standalone",
}: Props) {
  const embedded = variant === "embedded";
  const colorScheme = useColorScheme();
  const isDark = colorScheme === "dark";
  const [assets] = useAssets(MENU_ICONS);
  const iconOffset = isDark ? 4 : 0;

  return (
    <Host
      style={
        embedded
          ? { width: HEADER_ACTION_CELL_WIDTH, height: HEADER_ACTION_CELL_HEIGHT }
          : { width: 44, height: 44 }
      }
      alignment={embedded ? "center" : undefined}
    >
      <Menu
        label={
          <Image
            systemName="ellipsis"
            modifiers={[
              font({ size: 20 }),
              frame({ width: 22, height: 22 }), // ここで丸の大きさを調整
            ]}
          />
        }
        systemImage="ellipsis"
        modifiers={embedded ? EMBEDDED_TRIGGER_MODIFIERS : TRIGGER_MODIFIERS}
      >
        <ControlGroup>
          {assets && (
            <>
              <Button onPress={() => onViewModeChange("list")}>
                <Image
                  key={`list-${isDark ? "dark" : "light"}`}
                  uiImage={assets[iconOffset + (viewMode === "list" ? 0 : 1)].localUri!}
                />
                <Text>リスト表示</Text>
              </Button>
              <Button onPress={() => onViewModeChange("grid")}>
                <Image
                  key={`grid-${isDark ? "dark" : "light"}`}
                  uiImage={assets[iconOffset + (viewMode === "grid" ? 2 : 3)].localUri!}
                />
                <Text>グリッド</Text>
              </Button>
            </>
          )}
        </ControlGroup>
        <Divider />

        {actions.map((action) => (
          <Button
            key={action.key}
            label={action.label}
            systemImage={action.systemImage}
            onPress={action.onPress}
            modifiers={action.disabled ? [disabled(true)] : undefined}
          />
        ))}
      </Menu>
    </Host>
  );
}
