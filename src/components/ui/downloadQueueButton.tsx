import {
  BottomSheet,
  Button,
  Form,
  Gauge,
  Host,
  HStack,
  Image,
  NavigationStack,
  RNHostView,
  Section,
  Spacer,
  Text,
  Toolbar,
  ToolbarItem,
  VStack,
} from '@expo/ui/swift-ui';
import {
  buttonBorderShape,
  buttonStyle,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  gaugeStyle,
  labelStyle,
  lineLimit,
  navigationBarTitleDisplayMode,
  navigationTitle,
  presentationDetents,
  presentationDragIndicator,
  scaleEffect,
  scrollContentBackground,
  type PresentationDetent,
} from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import { PlatformColor, View, Image as RNImage } from 'react-native';
import { useDownloadQueue } from '@/contexts/DownloadQueueContext';
import { Picker } from '@expo/ui/swift-ui';
import { tag } from '@expo/ui/swift-ui/modifiers';

function Thumbnail({ url }: { id: string; url?: string }) {
  return (
    <VStack modifiers={[frame({ width: 64, height: 64 }), cornerRadius(10)]}>
      {url ? (
        <RNHostView matchContents>
          <RNImage
            source={{ uri: url }}
            style={{
              width: 64,
              height: 64,
              borderRadius: 10,
            }}
            resizeMode="cover"
          />
        </RNHostView>
      ) : (
        <Image systemName="video.fill" />
      )}
    </VStack>
  );
}

export function DownloadQueueButton() {
  const [isPresented, setIsPresented] = useState(false);
  const [detent, setDetent] = useState<PresentationDetent>('medium');
  const [notifications, setNotifications] = useState(true);
  const [sound, setSound] = useState(true);
  const { queue, cancelDownload, maxConcurrentDownloads, setMaxConcurrentDownloads } = useDownloadQueue();

  const open = () => {
    setDetent('medium');
    setIsPresented(true);
  };

  return (
    <Host matchContents key="download-queue-sheet">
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
            <Form
                modifiers={[
                  navigationTitle('ダウンロード'),
                  navigationBarTitleDisplayMode('inline'),
                  scrollContentBackground(
                    detent === 'medium' ? 'hidden' : 'automatic'
                  ),
                ]}
              >
              <Section title="同時ダウンロード数">
                <Picker
                  label="同時ダウンロード数"
                  selection={String(maxConcurrentDownloads)}
                  onSelectionChange={v => setMaxConcurrentDownloads(Number(v))}
                >
                  {[1, 2, 3, 4, 5].map(n => (
                    <Text key={n} modifiers={[tag(String(n))]}>
                      {n} 件
                    </Text>
                  ))}
                </Picker>
              </Section>

              <Section footer={<Text>キューは空です</Text>}>
                  {queue.length !== 0 && (
                    queue.toReversed().map((item) => {
                      const progress = item.progress?.progress;
                      const percentage =
                        progress !== undefined ? Math.round(progress * 100) : 0;

                      return (
                        <HStack key={item.id} spacing={12}>
                          <Thumbnail id={String(item.id)} url={item.item.image} />

                          <VStack alignment="leading" spacing={4}>
                            <Text
                              modifiers={[
                                font({ size: 14, weight: 'semibold' }),
                                lineLimit(1),
                              ]}
                            >
                              {item.item.title ?? 'No Title'}
                            </Text>

                            <Text
                              modifiers={[
                                font({ size: 12 }),
                                foregroundStyle(PlatformColor('secondaryLabel')),
                              ]}
                            >
                              {item.status === 'queued'
                                ? '待機中'
                                : item.status === 'downloading'
                                  ? `${percentage}%`
                                  : item.status === 'completed'
                                    ? '完了'
                                    : item.status === 'failed'
                                      ? 'ダウンロード失敗'
                                      : 'キャンセル済み'}
                            </Text>

                            {item.status === 'failed' && item.error && (
                              <Text
                                modifiers={[
                                  font({ size: 11 }),
                                  foregroundStyle(PlatformColor('systemRed')),
                                ]}
                              >
                                {item.error}
                              </Text>
                            )}
                          </VStack>

                          <Spacer />

                          <HStack>
                            {item.status === 'downloading' ? (
                              <Gauge value={progress ?? 0} modifiers={[
                                gaugeStyle("circularCapacity"),
                                scaleEffect(0.4),
                                foregroundStyle(PlatformColor("label"))
                              ]} />
                            ) : item.status === 'queued' ? (
                              <Image systemName="clock" />
                            ) : item.status === 'completed' ? (
                              <Image
                                systemName="checkmark.circle.fill"
                                color={PlatformColor('systemGreen')}
                              />
                            ) : item.status === 'failed' ? (
                              <Image
                                systemName="exclamationmark.circle.fill"
                                color={PlatformColor('systemRed')}
                              />
                            ) : (
                              <Image systemName="xmark.circle" />
                            )}

                            {item.status === 'downloading' && (
                              <Button
                                label="キャンセル"
                                systemImage="xmark"
                                onPress={() => cancelDownload(item.id)}
                                modifiers={[labelStyle('iconOnly'),foregroundStyle(PlatformColor("label"))]}
                              />
                            )}
                          </HStack>
                        </HStack>
                      );
                    })
                  )}
                </Section>
              </Form>
          </NavigationStack>
        </BottomSheet>
      </VStack>
    </Host>
  );
}
