import '@/global.css';

import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useEffect } from 'react';
import { useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { DownloadQueueProvider } from '@/contexts/DownloadQueueContext';
import { SelectionModeProvider } from '@/contexts/SelectionModeContext';
import { SettingsProvider } from '@/contexts/SettingsContext';
import { DownloadToast } from '@/components/ui/downloadToast';
import { cleanupStaleCaches } from '@/lib/cache';
import { ensureLinkexAuthLoaded } from '@/lib/linkex-auth';

SplashScreen.preventAutoHideAsync();

let startupCacheCleanupRequested = false;

export default function RootLayout() {
  const colorScheme = useColorScheme();

  useEffect(() => {
    // 保存済みの Linkex ログイン情報を起動時にメモリへ読み込む。
    // 設定画面を開かずに動画を再生・ダウンロードしてもトークンが乗るようにするため。
    void ensureLinkexAuthLoaded().catch((error) => {
      console.warn('Linkex auth preload failed:', error);
    });

    // 前回のクラッシュ・強制終了で残った一時ファイルを、起動をブロックせずに一度だけ掃除する。
    if (startupCacheCleanupRequested) return;
    startupCacheCleanupRequested = true;

    void cleanupStaleCaches().catch((error) => {
      console.warn('Startup cache cleanup failed:', error);
    });
  }, []);

  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <SettingsProvider>
        <DownloadQueueProvider>
          <SelectionModeProvider>
            <AnimatedSplashOverlay />
            <AppTabs />
            <DownloadToast />
          </SelectionModeProvider>
        </DownloadQueueProvider>
      </SettingsProvider>
    </ThemeProvider>
  );
}
