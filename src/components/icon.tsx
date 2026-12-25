import { Host, Image } from '@expo/ui/swift-ui';
import type { ColorValue } from 'react-native';

export function Icon({
  name,
  size = 24,
  color = 'white',
}: {
  name: string;
  size?: number;
  color?: ColorValue;
}) {
  return (
    <Host matchContents>
      <Image systemName={name as any} size={size} color={color} />
    </Host>
  );
}
