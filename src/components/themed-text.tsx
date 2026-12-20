import { Text, type TextProps } from 'react-native';

import { ThemeColor } from '@/constants/theme';

const TEXT_COLOR_CLASSES: Record<ThemeColor, string> = {
  text: 'text-text',
  background: 'text-background',
  backgroundElement: 'text-background-element',
  backgroundSelected: 'text-background-selected',
  textSecondary: 'text-text-secondary',
};

const TYPE_CLASSES = {
  small: 'text-[14px] leading-[20px] font-medium',
  smallBold: 'text-[14px] leading-[20px] font-bold',
  default: 'text-[16px] leading-[24px] font-medium',
  title: 'text-[48px] leading-[52px] font-semibold',
  subtitle: 'text-[32px] leading-[44px] font-semibold',
  link: 'text-[14px] leading-[30px]',
  linkPrimary: 'text-[14px] leading-[30px] text-[#3c87f7]',
  code: 'font-mono text-[12px] font-medium android:font-bold',
} as const;

export type ThemedTextProps = TextProps & {
  type?: keyof typeof TYPE_CLASSES;
  themeColor?: ThemeColor;
};

export function ThemedText({
  className,
  style,
  type = 'default',
  themeColor,
  ...rest
}: ThemedTextProps) {
  const colorClass = type === 'linkPrimary' ? '' : TEXT_COLOR_CLASSES[themeColor ?? 'text'];
  const combined = [colorClass, TYPE_CLASSES[type], className].filter(Boolean).join(' ');

  return <Text className={combined} style={style} {...rest} />;
}
