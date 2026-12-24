import { NativeTabs } from 'expo-router/native-tabs';
import { useColorScheme } from 'react-native';

import { Colors } from '@/constants/theme';
import { useSelectionMode } from '@/contexts/SelectionModeContext';

export default function AppTabs() {
  const scheme = useColorScheme();
  const colors = Colors[scheme === 'dark' ? 'dark' : 'light'];
  // 複数選択モード中はファイルアプリのようにタブバーを隠す
  const { selectionModeActive } = useSelectionMode();

  return (
    <NativeTabs
      hidden={selectionModeActive}
      backgroundColor={colors.background}
      indicatorColor={colors.backgroundElement}
      labelStyle={{ selected: { color: colors.text } }}>
      <NativeTabs.Trigger name="index">
        <NativeTabs.Trigger.Label>ホーム</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
          src={require('../../assets/images/tabIcons/home-fill.png')}
          renderingMode="template"
        />
      </NativeTabs.Trigger>


      <NativeTabs.Trigger name="browse">
        <NativeTabs.Trigger.Label>ブラウズ</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
        sf={"network"}
          renderingMode="template"
        />
      </NativeTabs.Trigger>

      <NativeTabs.Trigger name="ente">
        <NativeTabs.Trigger.Label>ライブラリ</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon
        sf={"photo.on.rectangle.angled.fill"}
          renderingMode="template"
        />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
