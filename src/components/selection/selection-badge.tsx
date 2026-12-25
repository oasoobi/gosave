import { Host, Image } from "@expo/ui/swift-ui";
import { frame, glassEffect, padding } from "@expo/ui/swift-ui/modifiers";
import React from "react";
import { StyleSheet, View } from "react-native";

type Props = {
  selected: boolean;
  size?: number;
};

/**
 * 複数選択モードのアイテムに重ねる選択丸バッジ(リキッドガラス)。
 * 未選択: 透明なガラスの丸、選択中: 青いガラスに白チェック。
 * 親の View(relative)の中で bottom-center に絶対配置される。
 */
export function SelectionBadge({ selected, size = 22 }: Props) {
  const iconSize = Math.round(size * 0.5);

  return (
    <View pointerEvents="none" style={styles.row}>
      <Host style={{ width: size, height: size }}>
        <Image
          systemName="checkmark"
          size={iconSize}
          color={selected ? "#FFFFFF" : "#FFFFFF00"}
          modifiers={[
            frame({ width: size, height: size }),
            glassEffect({
              glass: {
                variant: selected ? "regular" : "clear",
                tint: selected ? "#0A84FF" : "#00000047",
              },
              shape: "circle",
            }),
          ]}
        />
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 4,
    alignItems: "center",
    padding: 4
  },
});
