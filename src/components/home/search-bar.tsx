import React, { useState } from "react";
import { FlatList, Keyboard, Pressable, View } from "react-native";
import Animated, {
  useAnimatedKeyboard,
  useAnimatedStyle,
} from "react-native-reanimated";

import { GlassView } from "@/components/glass-view";
import { ThemedText } from "@/components/themed-text";
import { ThemedTextInput } from "@/components/themed-text-input";
import { Spacing } from "@/constants/theme";

export const SEARCH_BAR_HEIGHT = 44;

type Props = {
  value: string;
  onChangeText: (text: string) => void;
  onSubmit: (override?: string) => void;
  history: string[];
  onRemoveHistory: (url: string) => void;
  onClearHistory: () => void;
  restingBottom: number;
};

export function SearchBar({
  value,
  onChangeText,
  onSubmit,
  history,
  onRemoveHistory,
  onClearHistory,
  restingBottom,
}: Props) {
  const [inputFocused, setInputFocused] = useState(false);
  const keyboard = useAnimatedKeyboard();

  const bottomStyle = useAnimatedStyle(() => ({
    // キーボードが出ている間は、キーボードの上に Spacing.two 空けて載せる。
    // 出ていない間は通常の位置。
    bottom: Math.max(restingBottom, keyboard.height.value + Spacing.two),
  }));

  const submit = (override?: string) => {
    setInputFocused(false);
    Keyboard.dismiss();
    onSubmit(override);
  };

  return (
    <Animated.View
      className="absolute left-0 right-0 items-center px-[3%]"
      style={bottomStyle}
    >
      {inputFocused && history.length > 0 && (
        <GlassView
          glassEffectStyle="regular"
          className="mb-2 w-full rounded-[18px] px-4 py-2.5"
        >
          <View className="flex-row justify-between pb-1.5">
            <ThemedText className="text-[12px] opacity-60">履歴</ThemedText>
            <Pressable hitSlop={8} onPress={onClearHistory}>
              <ThemedText className="text-[12px] opacity-60">
                すべて削除
              </ThemedText>
            </Pressable>
          </View>
          <FlatList
            data={history}
            keyExtractor={(url) => url}
            keyboardShouldPersistTaps="always"
            className="max-h-[220px]"
            renderItem={({ item: url }) => (
              <View className="flex-row items-center gap-3 py-2">
                <Pressable className="flex-1" onPress={() => submit(url)}>
                  <ThemedText numberOfLines={1} className="text-[14px]">
                    {url}
                  </ThemedText>
                </Pressable>
                <Pressable hitSlop={8} onPress={() => onRemoveHistory(url)}>
                  <ThemedText className="text-[12px] opacity-60">✕</ThemedText>
                </Pressable>
              </View>
            )}
          />
        </GlassView>
      )}
      <GlassView
        glassEffectStyle="regular"
        isInteractive
        className="w-full justify-center rounded-[22px] px-4"
        style={{ height: SEARCH_BAR_HEIGHT }}
      >
        <ThemedTextInput
          value={value}
          onChangeText={onChangeText}
          onSubmitEditing={() => submit()}
          placeholder="Gofileのリンクを入力..."
          clearButtonMode="while-editing"
          returnKeyType="done"
          autoCapitalize="none"
          autoCorrect={false}
          onFocus={() => setInputFocused(true)}
          onBlur={() => setInputFocused(false)}
          className="w-full flex-1 bg-transparent text-[16px]"
        />
      </GlassView>
    </Animated.View>
  );
}
