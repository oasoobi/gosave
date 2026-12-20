import { Host, Image } from '@expo/ui/swift-ui';

export function Icon({ name, size = 24 }: { name: string; size?: number }) {
  return (
    <Host matchContents>
      <Image systemName={name as any} size={size} color="white" />
    </Host>
  );
}
