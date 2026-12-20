import { View, type ViewProps } from 'react-native';

import { ThemeColor } from '@/constants/theme';

const BG_CLASSES: Record<ThemeColor, string> = {
  text: 'bg-text',
  background: 'bg-background',
  backgroundElement: 'bg-background-element',
  backgroundSelected: 'bg-background-selected',
  textSecondary: 'bg-text-secondary',
};

export type ThemedViewProps = ViewProps & {
  lightColor?: string;
  darkColor?: string;
  type?: ThemeColor;
};

export function ThemedView({
  className,
  style,
  lightColor,
  darkColor,
  type,
  ...otherProps
}: ThemedViewProps) {
  const bgClass = BG_CLASSES[type ?? 'background'];

  return (
    <View
      className={className ? `${bgClass} ${className}` : bgClass}
      style={style}
      {...otherProps}
    />
  );
}
