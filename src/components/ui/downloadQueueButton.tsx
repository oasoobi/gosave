import {
  BottomSheet,
  Button,
  Form,
  Gauge,
  Host,
  HStack,
  Image,
  NavigationStack,
  ProgressView,
  RNHostView,
  Section,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  background,
  buttonBorderShape,
  buttonStyle,
  contentShape,
  controlSize,
  cornerRadius,
  font,
  foregroundStyle,
  frame,
  gaugeStyle,
  labelStyle,
  lineLimit,
  listRowInsets,
  navigationBarTitleDisplayMode,
  navigationTitle,
  presentationDetents,
  presentationDragIndicator,
  progressViewStyle,
  scaleEffect,
  scrollContentBackground,
  shapes,
  tint,
  type PresentationDetent,
} from '@expo/ui/swift-ui/modifiers';
import { useState } from 'react';
import { Image as RNImage, PlatformColor } from 'react-native';
import {
  HEADER_ACTION_CELL_HEIGHT,
  HEADER_ACTION_CELL_WIDTH,
} from '@/components/home/header-action-capsule';
import { useDownloadQueue, type QueueItem } from '@/contexts/DownloadQueueContext';
import { formatDownloadSize } from '@/lib/download-size';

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

function getStatusLabel(
  status: QueueItem['status'],
  progress: QueueItem['progress'],
): string {
  if (status === 'queued') return '待機中';
  if (status === 'completed') return '完了';
  if (status === 'failed') return 'ダウンロード失敗';
  if (status === 'cancelled') return 'キャンセル済み';

  // status === 'downloading'
  if (progress?.stage === 'converting') return '変換中';
  if (progress?.stage === 'saving') return '保存中';

  const ratio = progress?.progress;
  return typeof ratio === 'number' && Number.isFinite(ratio)
    ? `${Math.round(ratio * 100)}%`
    : 'ダウンロード中';
}

// 単体表示は丸ガラスボタン。カプセル内（embedded）では個別のガラスを外して plain。
const STANDALONE_TRIGGER_MODIFIERS = [
  labelStyle('iconOnly'),
  buttonBorderShape('circle'),
  buttonStyle('glass'),
  font({ size: 20 }),
  foregroundStyle(PlatformColor('label')),
];

const EMBEDDED_TRIGGER_MODIFIERS = [
  labelStyle('iconOnly'),
  buttonStyle('plain'),
  font({ size: 20 }),
  foregroundStyle(PlatformColor('label')),
  frame({ width: HEADER_ACTION_CELL_WIDTH, height: HEADER_ACTION_CELL_HEIGHT }),
  contentShape(shapes.rectangle()),
  accessibilityLabel('ダウンロードキュー'),
];

type Props = {
  variant?: 'standalone' | 'embedded';
};

export function DownloadQueueButton({ variant = 'standalone' }: Props = {}) {
  const embedded = variant === 'embedded';
  const [isPresented, setIsPresented] = useState(false);
  const [detent, setDetent] = useState<PresentationDetent>('medium');
  const { queue, cancelDownload } = useDownloadQueue();

  const open = () => {
    setDetent('medium');
    setIsPresented(true);
  };

  return (
    <Host
      style={
        embedded
          ? { width: HEADER_ACTION_CELL_WIDTH, height: HEADER_ACTION_CELL_HEIGHT }
          : { width: 44, height: 44 }
      }
      alignment={embedded ? 'center' : undefined}
      key="download-queue-sheet"
    >
      <VStack spacing={embedded ? 0 : undefined}>
        <Button
          label="ダウンロードキュー"
          systemImage="arrow.down.circle"
          onPress={open}
          modifiers={
            embedded
              ? EMBEDDED_TRIGGER_MODIFIERS
              : STANDALONE_TRIGGER_MODIFIERS
          }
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
              <Section
                footer={
                  queue.length === 0 ? <Text>キューは空です</Text> : undefined
                }
              >
                  {queue.length !== 0 && (
                    queue.toReversed().map((item) => {
                      const progress = item.progress?.progress;
                      const gaugeValue =
                        typeof progress === 'number' && Number.isFinite(progress)
                          ? Math.min(Math.max(progress, 0), 1)
                          : 0;
                      const sizeLabel = formatDownloadSize(item.progress);

                      return (
                        <HStack key={item.id} spacing={12}　modifiers={[listRowInsets({ top: 10, leading: 16, bottom: 10, trailing: 16 })]}>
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
                              {getStatusLabel(item.status, item.progress)}
                            </Text>

                            {sizeLabel ? (
                              <Text
                                modifiers={[
                                  font({ size: 11 }),
                                  foregroundStyle(PlatformColor('secondaryLabel')),
                                ]}
                              >
                                {sizeLabel}
                              </Text>
                            ) : null}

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
                              item.progress?.stage === 'saving' ? (
                                // 写真ライブラリへの保存は中断できないため、保存中は停止ボタンを出さない
                                <ProgressView
                                  modifiers={[
                                    controlSize('small'),
                                    accessibilityLabel('保存中'),
                                  ]}
                                />
                              ) : (
                                // 円形プログレスリングの中央に停止アイコンを表示し、タップでキャンセル
                                <Button
                                  onPress={() => cancelDownload(item.id)}
                                  modifiers={[
                                    buttonStyle('plain'),
                                    accessibilityLabel('ダウンロードをキャンセル'),
                                  ]}
                                >
                                  <Gauge
                                    value={gaugeValue}
                                    currentValueLabel={
                                      <Image
                                        systemName="stop.fill"
                                        size={18}
                                        color={PlatformColor('label')}
                                      />
                                    }
                                    modifiers={[
                                      gaugeStyle('circularCapacity'),
                                      scaleEffect(0.4),
                                      frame({ width: 28, height: 28, alignment: 'center' }),
                                      foregroundStyle(PlatformColor('label')),
                                    ]}
                                  />
                                </Button>
                              )
                            ) : item.status === 'queued' ? (
                              <Button
                                onPress={() => cancelDownload(item.id)}
                                modifiers={[
                                  buttonStyle('plain'),
                                  accessibilityLabel('待機中のダウンロードをキャンセル'),
                                ]}
                              >
                                {/* 不確定インジケータ。regular は約20ptで、
                                    他のアイコン（@expo/ui の Image は既定で 24pt フォント）と同じ
                                    24pt の枠に中央揃えで収め、行の高さや右端の位置を揃える */}
                                <ProgressView
                                  modifiers={[
                                    progressViewStyle('circular'),
                                    controlSize('regular'),
                                    frame({ width: 24, height: 24, alignment: 'center' }),
                                    tint(PlatformColor('secondaryLabel')),
                                  ]}
                                />
                              </Button>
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
