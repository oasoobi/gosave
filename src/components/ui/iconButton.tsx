import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import { SymbolView, type SymbolViewProps } from 'expo-symbols';
import {
  Platform,
  PlatformColor,
  Pressable,
  StyleSheet,
  View,
  type ColorValue,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

const hasGlass =
  Platform.OS === 'ios' && isLiquidGlassAvailable() && isGlassEffectAPIAvailable();

type Props = {
  icon: SymbolViewProps['name'];
  onPress?: () => void;
  accessibilityLabel: string;
  size?: number;
  iconSize?: number;
  iconColor?: ColorValue;
  tintColor?: string;
  variant?: 'regular' | 'clear';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function GlassIconButton({
  icon,
  onPress,
  accessibilityLabel,
  size = 44,
  iconSize = Math.round(size * 0.46),
  iconColor = PlatformColor('label'),
  tintColor,
  variant = 'regular',
  disabled = false,
  style,
}: Props) {
  const shape = { width: size, height: size, borderRadius: size / 2 };
  const hitSlop = Math.max(0, (44 - size) / 2);

  const button = (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      hitSlop={hitSlop}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      style={({ pressed }) => [
        styles.center,
        shape,
        // ガラスが使える端末では押下表現はisInteractiveに任せる
        !hasGlass && pressed && styles.pressed,
      ]}
    >
      <SymbolView
        name={icon}
        size={iconSize}
        tintColor={iconColor}
        resizeMode="scaleAspectFit"
        style={{ width: iconSize, height: iconSize, opacity: disabled ? 0.4 : 1 }}
      />
    </Pressable>
  );

  if (!hasGlass) {
    return (
      <View style={[shape, styles.fallback, tintColor != null && { backgroundColor: tintColor }, style]}>
        {button}
      </View>
    );
  }

  return (
    <GlassView
      // isInteractiveはマウント後に変更できないので、keyで作り直す
      key={disabled ? 'disabled' : 'enabled'}
      isInteractive={!disabled}
      glassEffectStyle={variant}
      tintColor={tintColor}
      style={[shape, style]}
    >
      {button}
    </GlassView>
  );
}

const styles = StyleSheet.create({
  center: { alignItems: 'center', justifyContent: 'center' },
  fallback: { backgroundColor: 'rgba(120,120,128,0.36)' },
  pressed: { opacity: 0.6 },
});
