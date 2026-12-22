import {
  BottomSheet,
  Button,
  Form,
  Host,
  HStack,
  Image,
  Label,
  Link,
  NavigationDestination,
  NavigationLink,
  NavigationStack,
  Picker,
  Section,
  Spacer,
  Text,
  Toggle,
  Toolbar,
  ToolbarItem,
  VStack,
} from '@expo/ui/swift-ui';
import {
  buttonBorderShape,
  buttonStyle,
  font,
  foregroundStyle,
  labelsHidden,
  labelStyle,
  navigationBarTitleDisplayMode,
  navigationTitle,
  pickerStyle,
  presentationDetents,
  presentationDragIndicator,
  scrollContentBackground,
  tag,
  type PresentationDetent,
} from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import { PlatformColor } from 'react-native';

import { useDownloadQueue } from '@/contexts/DownloadQueueContext';
import { MenuPicker } from '@expo/ui/swift-ui';
import { tag } from '@expo/ui/swift-ui/modifiers';
import Constants from 'expo-constants';

const { version, extra } = Constants.expoConfig ?? {};

const options = ['アプリ内ライブラリ', '写真アプリ', 'クラウドストレージ'];

export function SettingsButton() {
  const [isPresented, setIsPresented] = useState(false);
  const [detent, setDetent] = useState<PresentationDetent>('medium');
  const [notifications, setNotifications] = useState(true);
  const [sound, setSound] = useState(true);

  const open = () => {
    setDetent('medium');
    setIsPresented(true);
  };

  return (
    <Host matchContents key="settings-sheet">
      <VStack>
        <Button
          label="設定"
          systemImage="gearshape"
          onPress={open}
          modifiers={[
            labelStyle('iconOnly'),
            buttonBorderShape('circle'),
            buttonStyle('glass'),
            font({ size: 20 }),
            foregroundStyle(PlatformColor('label')),
          ]}
        />
        <BottomSheet isPresented={isPresented} onIsPresentedChange={setIsPresented}>
          <NavigationStack
            modifiers={[
              presentationDetents(['medium', 'large'], {
                selection: detent,
                onSelectionChange: setDetent,
              }),
              presentationDragIndicator('visible'),
            ]}
          >
            <Form
                modifiers={[
                  navigationTitle('設定'),
                  navigationBarTitleDisplayMode('inline'),
                  scrollContentBackground(
                    detent === 'medium' ? 'hidden' : 'automatic'
                  ),
                ]}
              >
                <Section
                  header={<Text>デフォルトの保存先</Text>}
                >
                  <Picker label="選択肢" modifiers={[pickerStyle('inline'), labelsHidden()]}>
                    {options.map((option) => (
                      <Text key={option} modifiers={[tag(option)]}>
                        {option}
                      </Text>
                    ))}
                  </Picker>
                </Section>
                <Section>
                  <NavigationLink value="about-the-app">
                    <Text>このアプリについて</Text>
                  </NavigationLink>
                </Section>
              </Form>

            {/* ここ：NavigationStack の直接の子として配置 */}
            <NavigationDestination value="about-the-app">
              <Form modifiers={[navigationTitle("このアプリについて")]}>
                <Section title='外部リンク' footer={<Text>アプリバージョン {version} {extra?.branch}/{extra?.commit}</Text>}>
                  <Link destination="https://github.com/oasoobi/gosave"　modifiers={[foregroundStyle(PlatformColor("label"))]}>
                    <HStack spacing={8}>
                      <Label title="Githubリポジトリ"/>
                      <Spacer/>
                      <Image systemName="arrow.up.right" color="label" size={14}></Image>
                    </HStack>
                  </Link>
                  <Link destination="https://static.oasobi.me/imbitch/privacy" modifiers={[foregroundStyle(PlatformColor("label"))]}>
                    <HStack spacing={8}>
                      <Label title="プライバシーポリシー"/>
                      <Spacer/>
                      <Image systemName="arrow.up.right" color="label" size={14}></Image>
                    </HStack>
                  </Link>
                  <Link destination="https://static.oasobi.me/imbitch/privacy" modifiers={[foregroundStyle(PlatformColor("label"))]}>
                    <HStack spacing={8}>
                      <Label title="開発者のX"/>
                      <Spacer/>
                      <Image systemName="arrow.up.right" color="label" size={14}></Image>
                    </HStack>
                  </Link>
                </Section>
              </Form>
            </NavigationDestination>
          </NavigationStack>
        </BottomSheet>
      </VStack>
    </Host>
  );
}
