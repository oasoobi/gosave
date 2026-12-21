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

const options = ['アプリ内ライブラリ', '写真アプリ', 'クラウドストレージ'];

export function DownloadQueueButton() {
  const [isPresented, setIsPresented] = useState(false);
  const [detent, setDetent] = useState<PresentationDetent>('medium');
  const [notifications, setNotifications] = useState(true);
  const [sound, setSound] = useState(true);

  const open = () => {
    setDetent('medium');
    setIsPresented(true);
  };

  return (
    <Host matchContents>
      <VStack>
        <Button
          label="ダウンロードキュー"
          systemImage="arrow.down.circle"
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
            <Toolbar modifiers={[navigationTitle('キュー'), navigationBarTitleDisplayMode('inline')]}>
              <Form
                modifiers={[scrollContentBackground(detent === 'medium' ? 'hidden' : 'automatic')]}
              >
                <Section title="デフォルトの保存先">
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
              <Toolbar.Content>
                <ToolbarItem placement="topBarTrailing">
                  <Button
                    label="閉じる"
                    systemImage="xmark"
                    onPress={() => setIsPresented(false)}
                    modifiers={[labelStyle('iconOnly')]}
                  />
                </ToolbarItem>
              </Toolbar.Content>
            </Toolbar>

            {/* ここ：NavigationStack の直接の子として配置 */}
            <NavigationDestination value="about-the-app">
              <Form modifiers={[navigationTitle("このアプリについて")]}>
                <Section title='外部リンク' footer={<Text>アプリバージョン 0.1.0 main/bde0139</Text>}>
                  <Link destination="https://github.com/oasoobi/gofilesave"　modifiers={[foregroundStyle(PlatformColor("label"))]}>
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
