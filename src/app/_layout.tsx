import '@/global.css';

import { DarkTheme, DefaultTheme, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useColorScheme } from 'react-native';

import { AnimatedSplashOverlay } from '@/components/animated-icon';
import AppTabs from '@/components/app-tabs';
import { DownloadQueueProvider } from '@/contexts/DownloadQueueContext';
import { DownloadToast } from '@/components/ui/downloadToast';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  const colorScheme = useColorScheme();
  return (
    <ThemeProvider value={colorScheme === 'dark' ? DarkTheme : DefaultTheme}>
      <DownloadQueueProvider>
        <AnimatedSplashOverlay />
        <AppTabs />
        <DownloadToast />
      </DownloadQueueProvider>
    </ThemeProvider>
  );
}
