import {
  BottomSheet,
  Button,
  Form,
  Host,
  HStack,
  Image,
  Label,
  LabeledContent,
  Link,
  NavigationDestination,
  NavigationLink,
  NavigationStack,
  Picker,
  ProgressView,
  Section,
  Spacer,
  Text,
  VStack,
} from '@expo/ui/swift-ui';
import {
  accessibilityLabel,
  buttonBorderShape,
  buttonStyle,
  contentShape,
  controlSize,
  disabled,
  font,
  foregroundStyle,
  frame,
  labelsHidden,
  labelStyle,
  navigationBarTitleDisplayMode,
  navigationTitle,
  pickerStyle,
  presentationDetents,
  presentationDragIndicator,
  scrollContentBackground,
  shapes,
  tag,
  type PresentationDetent,
} from '@expo/ui/swift-ui/modifiers';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, PlatformColor } from 'react-native';

import {
  HEADER_ACTION_CELL_HEIGHT,
  HEADER_ACTION_CELL_WIDTH,
} from '@/components/home/header-action-capsule';
import { useDownloadQueue } from '@/contexts/DownloadQueueContext';
import { useSettings } from '@/contexts/SettingsContext';
import { clearAllCaches, getCacheStats, type CacheStats } from '@/lib/cache';
import { formatCacheStats } from '@/lib/cache-rules';
import Constants from 'expo-constants';

const { version, extra } = Constants.expoConfig ?? {};

const SAVE_DESTINATION_OPTIONS = [
  { value: 'app-library', label: 'アプリ内ライブラリ' },
  { value: 'photos', label: '写真アプリ' },
] as const;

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
  accessibilityLabel('設定'),
];

type Props = {
  variant?: 'standalone' | 'embedded';
};

export function SettingsButton({ variant = 'standalone' }: Props = {}) {
  const embedded = variant === 'embedded';
  const [isPresented, setIsPresented] = useState(false);
  const [detent, setDetent] = useState<PresentationDetent>('medium');
  const { maxConcurrentDownloads, setMaxConcurrentDownloads, queue } = useDownloadQueue();
  const { saveDestination, setSaveDestination, isLoaded } = useSettings();
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
  const [cacheLoading, setCacheLoading] = useState(false);
  const [clearingCache, setClearingCache] = useState(false);
  const statsRequestRef = useRef(0);
  const clearingRef = useRef(false);
  const hasActiveDownloads = queue.some(
    item => item.status === 'downloading' || item.status === 'queued',
  );
  const hasActiveDownloadsRef = useRef(hasActiveDownloads);

  useEffect(() => {
    hasActiveDownloadsRef.current = hasActiveDownloads;
  }, [hasActiveDownloads]);

  const refreshCacheStats = useCallback(async () => {
    const requestId = ++statsRequestRef.current;
    setCacheLoading(true);
    try {
      const stats = await getCacheStats();
      if (statsRequestRef.current === requestId) {
        setCacheStats(stats);
      }
    } catch (error) {
      console.warn('Failed to measure cache size:', error);
      if (statsRequestRef.current === requestId) {
        setCacheStats(null);
      }
    } finally {
      if (statsRequestRef.current === requestId) {
        setCacheLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (isPresented) {
      void refreshCacheStats();
    }
  }, [isPresented, refreshCacheStats]);

  const runClearCache = useCallback(async () => {
    if (clearingRef.current) return;
    if (hasActiveDownloadsRef.current) {
      Alert.alert(
        'キャッシュを削除できません',
        'ダウンロードや保存の処理が完了してからもう一度お試しください。',
      );
      return;
    }

    clearingRef.current = true;
    setClearingCache(true);
    try {
      const result = await clearAllCaches();
      // clearAllCaches は削除後に再計測した結果を返す
      setCacheStats(result.remaining);

      const summary = formatCacheStats({
        bytes: result.freedBytes,
        entries: result.removedFiles,
      });

      if (result.failedFiles > 0) {
        Alert.alert(
          'キャッシュを削除しました',
          `${summary}を削除しました。${result.failedFiles}件は削除できませんでした。`,
        );
      } else if (result.freedBytes <= 0 && result.removedFiles <= 0) {
        Alert.alert('キャッシュを削除しました', '削除できるキャッシュはありませんでした。');
      } else {
        Alert.alert('キャッシュを削除しました', `${summary}を削除しました。`);
      }
    } catch (error) {
      console.error('Cache cleanup failed:', error);
      Alert.alert('削除失敗', 'キャッシュを削除できませんでした。');
      await refreshCacheStats();
    } finally {
      clearingRef.current = false;
      setClearingCache(false);
    }
  }, [refreshCacheStats]);

  const handleClearCache = () => {
    if (cacheLoading || clearingCache || clearingRef.current) return;

    if (hasActiveDownloadsRef.current) {
      Alert.alert(
        'キャッシュを削除できません',
        'ダウンロードや保存の処理が完了してからもう一度お試しください。',
      );
      return;
    }

    const detail = cacheStats
      ? `${formatCacheStats(cacheStats)}のキャッシュを削除します。`
      : 'キャッシュを削除します。';

    Alert.alert(
      'キャッシュを削除しますか？',
      `${detail}写真アプリや「ライブラリ」に保存済みの動画、アプリの設定は削除されません。`,
      [
        { text: 'キャンセル', style: 'cancel' },
        {
          text: '削除',
          style: 'destructive',
          onPress: () => {
            void runClearCache();
          },
        },
      ],
    );
  };

  const isClearDisabled =
    cacheLoading ||
    clearingCache ||
    hasActiveDownloads ||
    cacheStats === null ||
    (cacheStats.bytes === 0 && cacheStats.entries === 0);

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
      key="settings-sheet"
    >
      <VStack spacing={embedded ? 0 : undefined}>
        <Button
          label="設定"
          systemImage="gearshape"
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
                  navigationTitle('設定'),
                  navigationBarTitleDisplayMode('inline'),
                  scrollContentBackground(
                    detent === 'medium' ? 'hidden' : 'automatic'
                  ),
                ]}
              >
                <Section
                  header={<Text>デフォルトの保存先</Text>}
                  footer={
                    <VStack alignment="leading" spacing={2}>
                      {isLoaded && (
                        <Text>
                          {saveDestination === 'app-library'
                            ? 'ダウンロードした動画はアプリ内の「ライブラリ」タブに保存されます（アプリを削除すると消えます）。'
                            : '端末の写真アプリに保存します（初回に写真への追加の許可が必要です）。'}
                        </Text>
                      )}
                      <Text>クラウドストレージへの保存は今後対応予定です。</Text>
                    </VStack>
                  }
                >
                  {isLoaded ? (
                    <Picker
                      label="デフォルトの保存先"
                      selection={saveDestination}
                      onSelectionChange={value => {
                        if (value === 'app-library' || value === 'photos') {
                          setSaveDestination(value);
                        }
                      }}
                      modifiers={[pickerStyle('inline'), labelsHidden()]}
                    >
                      {SAVE_DESTINATION_OPTIONS.map(option => (
                        <Text key={option.value} modifiers={[tag(option.value)]}>
                          {option.label}
                        </Text>
                      ))}
                    </Picker>
                  ) : (
                    <Text modifiers={[foregroundStyle(PlatformColor('secondaryLabel'))]}>
                      読み込み中…
                    </Text>
                  )}
                </Section>
                <Section title="同時ダウンロード数">
                  {isLoaded ? (
                    <Picker
                      label="同時ダウンロード数"
                      selection={String(maxConcurrentDownloads)}
                      onSelectionChange={value => setMaxConcurrentDownloads(Number(value))}
                      modifiers={[pickerStyle('menu')]}
                    >
                      {[1, 2, 3, 4, 5].map(count => (
                        <Text key={count} modifiers={[tag(String(count))]}>
                          {count} 件
                        </Text>
                      ))}
                    </Picker>
                  ) : (
                    <Text modifiers={[foregroundStyle(PlatformColor('secondaryLabel'))]}>
                      読み込み中…
                    </Text>
                  )}
                </Section>
                <Section
                  title="ストレージ"
                  footer={
                    <Text>
                      {hasActiveDownloads
                        ? 'ダウンロード中はキャッシュを削除できません。完了してからもう一度お試しください。'
                        : '写真アプリや「ライブラリ」に保存済みの動画と設定は削除されません。'}
                    </Text>
                  }
                >
                  <LabeledContent label="キャッシュ">
                    {cacheLoading ? (
                      <HStack spacing={6}>
                        <ProgressView modifiers={[controlSize('small')]} />
                        <Text
                          modifiers={[
                            foregroundStyle(PlatformColor('secondaryLabel')),
                          ]}
                        >
                          計測中…
                        </Text>
                      </HStack>
                    ) : (
                      <Text
                        modifiers={[
                          foregroundStyle(PlatformColor('secondaryLabel')),
                        ]}
                      >
                        {cacheStats ? formatCacheStats(cacheStats) : '計測できません'}
                      </Text>
                    )}
                  </LabeledContent>
                  <Button
                    label={clearingCache ? '削除中…' : 'キャッシュを削除'}
                    role="destructive"
                    onPress={handleClearCache}
                    modifiers={[disabled(isClearDisabled)]}
                  />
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
