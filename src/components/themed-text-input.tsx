import { TextInput, type TextInputProps } from 'react-native';

import { ThemeColor } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';

const TEXT_COLOR_CLASSES: Record<ThemeColor, string> = {
  text: 'text-text',
  background: 'text-background',
  backgroundElement: 'text-background-element',
  backgroundSelected: 'text-background-selected',
  textSecondary: 'text-text-secondary',
};

export type ThemedTextInputProps = TextInputProps & {
  themeColor?: ThemeColor;
};

export function ThemedTextInput({
  className,
  style,
  themeColor,
  placeholderTextColor,
  selectionColor,
  ...rest
}: ThemedTextInputProps) {
  const theme = useTheme();
  const colorKey = themeColor ?? 'text';
  const color = theme[colorKey];
  const combined = ['text-[16px]', TEXT_COLOR_CLASSES[colorKey], className]
    .filter(Boolean)
    .join(' ');

  return (
    <TextInput
      className={combined}
      style={style}
      placeholderTextColor={placeholderTextColor ?? theme.textSecondary}
      selectionColor={selectionColor ?? color}
      {...rest}
    />
  );
}
