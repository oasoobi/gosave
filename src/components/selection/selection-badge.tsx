import { SymbolView } from "expo-symbols";
import React from "react";
import { StyleSheet, View } from "react-native";

type Props = {
  selected: boolean;
  size?: number;
};

/**
 * 複数選択モードのアイテムに重ねる選択丸バッジ。
 * 未選択: 白い枠の丸、選択中: 青い丸に白チェック。
 * 親の View（relative）の中で bottom-center に絶対配置される。
 */
export function SelectionBadge({ selected, size = 22 }: Props) {
  const iconSize = Math.round(size * 0.58);

  return (
    <View pointerEvents="none" style={styles.row}>
      <View
        style={[
          styles.badge,
          { width: size, height: size, borderRadius: size / 2 },
          selected ? styles.selected : styles.idle,
        ]}
      >
        {selected ? (
          <SymbolView
            name="checkmark"
            size={iconSize}
            weight="bold"
            tintColor="#FFFFFF"
            resizeMode="scaleAspectFit"
            style={{ width: iconSize, height: iconSize }}
          />
        ) : null}
      </View>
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
  },
  badge: {
    alignItems: "center",
    justifyContent: "center",
  },
  idle: {
    backgroundColor: "rgba(0,0,0,0.28)",
    borderWidth: 1.5,
    borderColor: "#FFFFFF",
  },
  selected: {
    backgroundColor: "#0A84FF",
  },
});
