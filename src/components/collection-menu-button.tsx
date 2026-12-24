import {
  Button,
  Divider,
  Host,
  Label,
  Menu,
  Picker,
} from "@expo/ui/swift-ui";
import {
  buttonBorderShape,
  buttonStyle,
  disabled,
  font,
  foregroundStyle,
  labelsHidden,
  labelStyle,
  pickerStyle,
  tag,
} from "@expo/ui/swift-ui/modifiers";
import type { SFSymbol } from "expo-symbols";
import React from "react";
import { PlatformColor } from "react-native";

import { isViewMode, type ViewMode } from "@/lib/multi-select";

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
};

// SettingsButton / DownloadQueueButton と同じ、丸いガラス調のアイコンボタン。
const TRIGGER_MODIFIERS = [
  labelStyle("iconOnly"),
  buttonBorderShape("circle"),
  buttonStyle("glass"),
  font({ size: 20 }),
  foregroundStyle(PlatformColor("label")),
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
}: Props) {
  return (
    <Host matchContents>
      <Menu
        label="表示と操作"
        systemImage="line.3.horizontal.decrease"
        modifiers={TRIGGER_MODIFIERS}
      >
        <Picker
          label="表示"
          selection={viewMode}
          onSelectionChange={(value) => {
            if (isViewMode(value)) onViewModeChange(value);
          }}
          modifiers={[pickerStyle("palette"), labelsHidden()]}
        >
          <Label
            title="リスト表示"
            systemImage="list.bullet"
            modifiers={[tag("list")]}
          />
          <Label
            title="タイル表示"
            systemImage="square.grid.2x2"
            modifiers={[tag("grid")]}
          />
        </Picker>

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
