
import {
  StyleSheet,
  TextInput,
  type TextInputProps,
} from 'react-native';

import { ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

export type ThemedTextInputProps = TextInputProps & {
  themeColor?: ThemeColor;
};

export function ThemedTextInput({
  style,
  themeColor,
  placeholderTextColor,
  selectionColor,
  ...rest
}: ThemedTextInputProps) {
  const theme = useTheme();
  const color = theme[themeColor ?? 'text'];

  return (
    <TextInput
      style={[{ color }, styles.input, style]}
      placeholderTextColor={placeholderTextColor ?? theme.textSecondary}
      selectionColor={selectionColor ?? color}
      {...rest}
    />
  );
}

const styles = StyleSheet.create({
  input: {
    fontSize: 16,
  },
});
