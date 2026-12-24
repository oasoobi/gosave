import { GlassView, isLiquidGlassAvailable } from 'expo-glass-effect';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useRef, useState } from 'react';
import { Animated, Image, PanResponder, PlatformColor, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FullWindowOverlay } from 'react-native-screens';
import { useDownloadQueue } from '@/contexts/DownloadQueueContext';

type Notice = { title: string; body: string; image?: string };

export function DownloadToast() {
  const { queue } = useDownloadQueue();
  const insets = useSafeAreaInsets();
  const [notice, setNotice] = useState<Notice | null>(null);
  const prev = useRef<Map<unknown, string> | null>(null);
  const y = useRef(new Animated.Value(-200)).current;

  const downloading = queue.some((i) => i.status === 'downloading' || i.status === 'queued');

  useEffect(() => {
    if (!downloading) return;
    activateKeepAwakeAsync('download');
    return () => {
      deactivateKeepAwake('download');
    };
  }, [downloading]);

  useEffect(() => {
    const before = prev.current;
    const current = new Map(queue.map((i) => [i.id, i.status]));

    // 初回だけ履歴を作る
    if (before === null) {
      prev.current = current;
      return;
    }

    // 新しく追加されたIDを検出
    const added = queue.filter((i) => !before.has(i.id));

    // 新しく完了したものを検出
    const done = queue.filter(
      (i) =>
        i.status === 'completed' &&
        before.get(i.id) !== 'completed'
    );

    // 次回比較用に更新
    prev.current = current;

    if (done.length > 0) {
      const destinations = new Set(done.map((i) => i.savedTo));
      const savedTo = destinations.size === 1 ? done[0].savedTo : undefined;
      const title =
        savedTo === 'app-library'
          ? 'ライブラリに保存しました'
          : savedTo === 'photos'
            ? '写真アプリに保存しました'
            : 'ダウンロード完了';
      setNotice({
        title,
        body:
          done.length === 1
            ? done[0].item.title ?? 'No Title'
            : `${done.length}件を保存しました`,
        image: done[0].item.image,
      });
      return;
    }

    if (added.length > 0) {
      setNotice({
        title: 'キューに追加しました',
        body:
          added.length === 1
            ? added[0].item.title ?? 'No Title'
            : `${added.length}件を追加しました`,
        image: added[0].item.image,
      });
    }
  }, [queue]);

  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopTimer = () => {
    if (timer.current) clearTimeout(timer.current);
  };

  const hide = () => {
    stopTimer();
    Animated.timing(y, { toValue: -200, duration: 180, useNativeDriver: true }).start(
      ({ finished }) => finished && setNotice(null)
    );
  };

  const show = () => {
    stopTimer();
    Animated.spring(y, { toValue: 0, damping: 18, stiffness: 180, useNativeDriver: true }).start();
    timer.current = setTimeout(hide, 3000);
  };

  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onPanResponderGrant: () => {
        stopTimer(); // 触っている間は消さない
        y.stopAnimation();
      },
      onPanResponderMove: (_, g) => {
        // 上には指についてくる、下には少しだけ
        y.setValue(g.dy < 0 ? g.dy : g.dy * 0.15);
      },
      onPanResponderRelease: (_, g) => (g.dy < -20 || g.vy < -0.5 ? hide() : show()),
      onPanResponderTerminate: () => show(),
    })
  ).current;

  useEffect(() => {
    if (!notice) return;
    show();
    return stopTimer;
  }, [notice]);

  if (!notice) return null;

  const glass = isLiquidGlassAvailable();
  const Card = glass ? GlassView : View;

  return (
    <FullWindowOverlay>
      <Animated.View
        {...pan.panHandlers}
        style={[styles.wrap, { top: insets.top + 4, transform: [{ translateY: y }] }]}
      >
        <Card style={[styles.card, !glass && styles.solid]}　isInteractive>
          {notice.image && <Image source={{ uri: notice.image }} style={styles.thumb} />}
          <View style={styles.texts}>
            <Text numberOfLines={1} style={styles.title}>{notice.title}</Text>
            <Text numberOfLines={1} style={styles.body}>{notice.body}</Text>
          </View>
        </Card>
      </Animated.View>
    </FullWindowOverlay>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 12, right: 12 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, padding: 14, borderRadius: 26 },
  solid: { backgroundColor: PlatformColor('secondarySystemBackground') },
  thumb: { width: 40, height: 40, borderRadius: 9 },
  texts: { flex: 1, gap: 2 },
  title: { fontSize: 15, fontWeight: '600', color: PlatformColor('label') },
  body: { fontSize: 14, color: PlatformColor('label') },
});
