import React, { useCallback, useEffect, useRef, useState } from "react";
import * as Sharing from "expo-sharing";
import { File, Paths } from "expo-file-system"; // SDK 54+ の新API
import {
  ActivityIndicator,
  Alert,
  Animated,
  Modal,
  PanResponder,
  Pressable,
  StatusBar,
  Text,
  View,
  useWindowDimensions,
  LayoutAnimation,
  StyleProp,
  ViewStyle,
} from "react-native";
import { GlassView } from "./glass-view";
import { Icon } from "./icon";

function GlassButton({
  onPress,
  disabled,
  className,
  style,
  children,
}: {
  onPress: () => void;
  disabled?: boolean;
  className?: string;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => ({
        opacity: pressed ? 0.7 : 1,
        transform: [{ scale: pressed ? 0.92 : 1 }],
      })}
    >
      <GlassView
        glassEffectStyle="regular"
        colorScheme="dark"
        className={className}
        style={style}
        pointerEvents="none"
      >
        <View className="flex-1 items-center justify-center">{children}</View>
      </GlassView>
    </Pressable>
  );
}

import { VideoView, useVideoPlayer } from "expo-video";
import * as ScreenOrientation from "expo-screen-orientation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDownloadQueue } from '@/contexts/DownloadQueueContext';
import {
  downloadMedia,
  DownloadCancelledError,
  getHlsQualities,
  type DownloadProgress,
  type DownloadQuality,
} from "@/engine/download";
import {
  getShareVideoExtension,
  getShareVideoFilename,
} from "@/lib/share-filename";
import {
  clampItemIndex,
  getSwipeDirection,
  getSwipeFeedbackOffset,
  resolveSwipeIndex,
  SWIPE_START_DISTANCE,
  type PlayableScrapedItem,
} from "@/lib/swipe-navigation";

type Props = {
  items: PlayableScrapedItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
};

type ContentProps = {
  item: PlayableScrapedItem;
  position: number;
  total: number;
  volume: number;
  onVolumeChange: (value: number) => void;
  onClose: () => void;
  onSliderActiveChange: (active: boolean) => void;
};

const formatTime = (seconds: number) => {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${m}:${String(s).padStart(2, "0")}`;
};

// ----------------------------------------
// Slider (no thumb, grows while touched)
// ----------------------------------------

type SliderProps = {
  value: number;
  minimumValue?: number;
  maximumValue?: number;
  onValueChange: (value: number) => void;
  onSlidingStart?: () => void;
  onSlidingComplete?: () => void;
  height?: number;
  trackColor?: string;
  fillColor?: string;
};

function PlayerSlider({
  value,
  minimumValue = 0,
  maximumValue = 1,
  onValueChange,
  onSlidingStart,
  onSlidingComplete,
  height = 8,
  trackColor = "rgba(255,255,255,0.3)",
  fillColor = "rgba(255,255,255,0.92)",
}: SliderProps) {
  const containerRef = useRef<React.ComponentRef<typeof View>>(null);
  const widthRef = useRef(1);
  const pageXRef = useRef(0);
  const [active, setActive] = useState(false);

  const calculateValue = useCallback(
    (pageX: number) => {
      const position = Math.max(
        0,
        Math.min(widthRef.current, pageX - pageXRef.current),
      );
      const ratio = position / widthRef.current;
      onValueChange(minimumValue + ratio * (maximumValue - minimumValue));
    },
    [minimumValue, maximumValue, onValueChange],
  );

  const callbacksRef = useRef({ calculateValue, onSlidingStart, onSlidingComplete });

  useEffect(() => {
    callbacksRef.current = { calculateValue, onSlidingStart, onSlidingComplete };
  }, [calculateValue, onSlidingStart, onSlidingComplete]);

  const panResponder = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,

      onPanResponderGrant: (event) => {
        setActive(true);
        callbacksRef.current.onSlidingStart?.();
        containerRef.current?.measureInWindow((x, _y, width) => {
          pageXRef.current = x;
          widthRef.current = Math.max(width, 1);
          callbacksRef.current.calculateValue(event.nativeEvent.pageX);
        });
      },

      onPanResponderMove: (event) => {
        callbacksRef.current.calculateValue(event.nativeEvent.pageX);
      },

      onPanResponderRelease: (event) => {
        callbacksRef.current.calculateValue(event.nativeEvent.pageX);
        setActive(false);
        callbacksRef.current.onSlidingComplete?.();
      },

      onPanResponderTerminate: () => {
        setActive(false);
        callbacksRef.current.onSlidingComplete?.();
      },
    }),
  ).current;

  const ratio =
    maximumValue > minimumValue
      ? (value - minimumValue) / (maximumValue - minimumValue)
      : 0;

  const trackHeight = active ? height + 4 : height;

  return (
    <View
      ref={containerRef}
      className="h-8 w-full justify-center"
      {...panResponder.panHandlers}
    >
      <View
        className="w-full overflow-hidden"
        style={{
          height: trackHeight,
          borderRadius: trackHeight / 2,
          backgroundColor: trackColor,
        }}
      >
        <View
          className="h-full"
          style={{
            width: `${Math.max(0, Math.min(1, ratio)) * 100}%`,
            backgroundColor: fillColor,
          }}
        />
      </View>
    </View>
  );
}

// ----------------------------------------
// Icon helper moved to icon.tsx
// ----------------------------------------

// ----------------------------------------
// Player
// ----------------------------------------

function VideoPlayerContent({
  item,
  position,
  total,
  volume,
  onVolumeChange,
  onClose,
  onSliderActiveChange,
}: ContentProps) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const [playing, setPlaying] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);

  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] =
    useState<DownloadProgress | null>(null);
  const [sharing, setSharing] = useState(false);

  const seekingRef = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const controlsOpacity = useRef(new Animated.Value(1)).current;

  const player = useVideoPlayer(
    { uri: item.mediaUrl, headers: item.mediaHeaders },
    (p) => {
      p.volume = volume;
      p.play();
      p.timeUpdateEventInterval = 0.25;
    },
  );

  // Fade controls
  useEffect(() => {
    Animated.timing(controlsOpacity, {
      toValue: controlsVisible ? 1 : 0,
      duration: 220,
      useNativeDriver: true,
    }).start();
  }, [controlsVisible, controlsOpacity]);

  // スワイプで切り替わるときに、ドラッグ中のスライダー状態を残さない
  useEffect(() => {
    return () => onSliderActiveChange(false);
  }, [onSliderActiveChange]);

  // Player events
  useEffect(() => {
    const playingSub = player.addListener("playingChange", (e) => {
      setPlaying(e.isPlaying);
    });

    const timeSub = player.addListener("timeUpdate", (e) => {
      if (!seekingRef.current) setCurrentTime(e.currentTime);
      setDuration(player.duration || 0);
    });

    return () => {
      playingSub.remove();
      timeSub.remove();
    };
  }, [player]);

  // Auto hide
  const clearHideTimer = useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    if (!playing) return;
    hideTimer.current = setTimeout(() => setControlsVisible(false), 3500);
  }, [playing, clearHideTimer]);

  const showControls = useCallback(() => {
    setControlsVisible(true);
    scheduleHide();
  }, [scheduleHide]);

  useEffect(() => {
    if (playing) {
      scheduleHide();
    } else {
      clearHideTimer();
      setControlsVisible(true);
    }
    return clearHideTimer;
  }, [playing, scheduleHide, clearHideTimer]);

  // Playback controls
  const togglePlayback = () => {
    if (playing) {
      player.pause();
    } else {
      // 終端にいる場合は最初に戻す(誤差があるので少し余裕を持たせる)
      const isEnded =
        player.duration > 0 && player.currentTime >= player.duration - 0.5;

      if (isEnded) {
        player.replay();
        setCurrentTime(0); // シークバーをすぐ0に戻す
      }
      player.play();
    }
    showControls();
  };

  const seekBy = (seconds: number) => {
    player.seekBy(seconds);
    showControls();
  };

  const handleSeek = (value: number) => setCurrentTime(value);

  const handleSeekStart = () => {
    seekingRef.current = true;
    clearHideTimer();
    onSliderActiveChange(true);
  };

  const handleSeekComplete = () => {
    player.currentTime = currentTime;
    seekingRef.current = false;
    onSliderActiveChange(false);
    scheduleHide();
  };

  const handleVolumeChange = (value: number) => {
    onVolumeChange(value);
    player.volume = value;
  };

  // Download
  const progressLabel = () => {
    if (!downloadProgress) return "準備中";
    switch (downloadProgress.stage) {
      case "downloading":
        return "ダウンロード中";
      case "converting":
        return "動画を変換中";
      case "saving":
        return "写真ライブラリに保存中";
      case "completed":
        return "完了";
      default:
        return "処理中";
    }
  };

  const { addDownload } = useDownloadQueue();

  const handleDownload = async () => {
    if (!item.mediaUrl) return;

    try {
      const isHls = /\.m3u8(?:$|[?#])/i.test(item.mediaUrl);
      if (!isHls) {
        addDownload(item);
        return;
      }

      const result = await getHlsQualities(item.mediaUrl, item.mediaHeaders);

      if (result.length <= 1) {
        addDownload(item, result[0]);
        return;
      }

      Alert.alert(
        "ダウンロード画質",
        "保存する画質を選択してください。",
        [
          ...result.map((quality) => ({
            text: [
              quality.label,
              quality.resolution,
              quality.bandwidth
                ? `${(quality.bandwidth / 1_000_000).toFixed(2)} Mbps`
                : "",
              quality.isDefault ? "（最高画質）" : "",
            ]
              .filter(Boolean)
              .join(" · "),
            onPress: () => addDownload(item, quality),
          })),
          { text: "キャンセル", style: "cancel" as const },
        ],
        { cancelable: true },
      );
    } catch (error) {
      console.error("[Download]", error);
      Alert.alert(
        "ダウンロード失敗",
        error instanceof Error ? error.message : "動画情報を取得できませんでした。",
      );
    }
  };

  // 横画面 / 縦画面の手動切り替え
  const toggleOrientation = async () => {
    try {
      if (isLandscape) {
        await ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.PORTRAIT_UP,
        );
      } else {
        await ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.LANDSCAPE,
        );
      }
    } catch (error) {
      console.warn("Orientation toggle error:", error);
    }
    showControls();
  };

  // ファイル直接共有
  const handleShare = async () => {
    if (!item.mediaUrl || sharing || downloading) return;

    const isHls = /\.m3u8(?:$|[?#])/i.test(item.mediaUrl);
    if (isHls) {
      Alert.alert(
        "共有できません",
        "HLS形式の動画は、先にダウンロードして写真アプリから共有してください。",
      );
      return;
    }

    setSharing(true);
    try {
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert("共有できません", "この端末では共有を利用できません。");
        return;
      }

      const filename = getShareVideoFilename(item.mediaUrl, item.title);
      const ext = getShareVideoExtension(item.mediaUrl, item.title);
      const dest = new File(Paths.cache, filename);
      if (dest.exists) dest.delete();

      const file = await File.downloadFileAsync(item.mediaUrl, dest, {
        headers: item.mediaHeaders,
      });

      await Sharing.shareAsync(file.uri, {
        mimeType: ext === "mov" ? "video/quicktime" : "video/mp4",
        UTI: ext === "mov" ? "com.apple.quicktime-movie" : "public.mpeg-4",
      });
    } catch (error) {
      console.error("Share failed:", error);
      Alert.alert(
        "共有失敗",
        error instanceof Error ? error.message : "ファイルを共有できませんでした。",
      );
    } finally {
      setSharing(false);
    }
  };

  // ----------------------------------------
  // UI
  // ----------------------------------------

  const sidePadding = isLandscape ? Math.max(insets.left, 28) : 20;
  const topOffset = isLandscape ? 12 : Math.max(insets.top, 12) + 8;
  const bottomOffset = isLandscape ? 24 : Math.max(insets.bottom) + 8;
  const volumeBarWidth = isLandscape ? 180 : 190; // ← 追加

  const [volumeOpen, setVolumeOpen] = useState(false);
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearVolumeTimer = useCallback(() => {
    if (volumeTimer.current) {
      clearTimeout(volumeTimer.current);
      volumeTimer.current = null;
    }
  }, []);

  const closeVolume = useCallback(() => {
    clearVolumeTimer();
    LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
    setVolumeOpen(false);
    scheduleHide();
  }, [clearVolumeTimer, scheduleHide]);

  const scheduleVolumeClose = useCallback(() => {
    clearVolumeTimer();
    volumeTimer.current = setTimeout(closeVolume, 3000);
  }, [clearVolumeTimer, closeVolume]);

  const toggleVolume = () => {
    if (volumeOpen) {
      closeVolume();
    } else {
      clearHideTimer(); // 開いている間は操作UIを消さない
      LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
      setVolumeOpen(true);
      scheduleVolumeClose();
    }
  };

  // 操作UIが消えたら音量も閉じる / アンマウント時にタイマー解除
  useEffect(() => {
    if (!controlsVisible) setVolumeOpen(false);
  }, [controlsVisible]);

  useEffect(() => clearVolumeTimer, [clearVolumeTimer]);

  return (
    <View className="flex-1 justify-center bg-black">
        <VideoView
          player={player}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
          contentFit="contain"
          nativeControls={false}
        />

        {/* Tap background */}
        <Pressable
          className="absolute inset-0"
          onPress={() => {
            if (controlsVisible) {
              if (playing) {
                setControlsVisible(false);
                clearHideTimer();
              }
            } else {
              showControls();
            }
          }}
        />

        {/* Controls */}
        <Animated.View
          className="absolute inset-0"
          style={{ opacity: controlsOpacity }}
          pointerEvents={controlsVisible ? "box-none" : "none"}
        >
          <View pointerEvents="none" className="absolute inset-0 bg-black/30" />

          {/* Top left: close + action pill */}
          {!volumeOpen && (
            <View
              className="absolute flex-row items-center gap-3"
              style={{ top: topOffset, left: sidePadding }}
            >
              <GlassView
                glassEffectStyle="regular"
                isInteractive
                colorScheme="dark"
                className="h-12 w-12 rounded-3xl"
              >
                <Pressable
                  onPress={onClose}
                  className="flex-1 flex-row items-center justify-center"
                >
                  <View className="h-4.5 w-4.5 items-center justify-center">
                    <View className="absolute h-[1.8px] w-4.5 rotate-45 rounded-xs bg-white" />
                    <View className="absolute h-[1.8px] w-4.5 -rotate-45 rounded-xs bg-white" />
                  </View>
                </Pressable>
              </GlassView>

              <GlassView
                glassEffectStyle="regular"
                isInteractive
                colorScheme="dark"
                className="h-12 w-24 rounded-3xl"
              >
                <View className="flex-1 flex-row">
                  <Pressable
                    onPress={handleDownload}
                    disabled={downloading}
                    className="flex-1 items-center justify-center"
                  >
                    {downloading ? (
                      <ActivityIndicator color="white" />
                    ) : (
                      <Icon name="arrow.down.to.line" size={18} />
                    )}
                  </Pressable>

                  <Pressable
                    onPress={handleShare}
                    disabled={sharing || downloading}
                    className="flex-1 items-center justify-center"
                  >
                    {sharing ? (
                      <ActivityIndicator color="white" />
                    ) : (
                      <Icon name="square.and.arrow.up" size={18} />
                    )}
                  </Pressable>
                </View>
              </GlassView>
            </View>
          )
          }


          {/* Top right: volume pill */}
          <GlassView
            glassEffectStyle="regular"
            colorScheme="dark"
            isInteractive
            className="absolute h-12 w-12 rounded-3xl"
            style={{
              top: topOffset,
              right: sidePadding + (volumeOpen ? (isLandscape ? 180 : 190) : 48) + 12,
            }}
            >
            <Pressable
              onPress={toggleOrientation}
              className="flex-1 items-center justify-center"
            >
              <Icon
                name={
                  isLandscape
                    ? "arrow.down.right.and.arrow.up.left"
                    : "arrow.up.left.and.arrow.down.right"
                }
                size={18}
              />
            </Pressable>
          </GlassView>

          <GlassView
            glassEffectStyle="regular"
            colorScheme="dark"
            isInteractive
            className="absolute h-12 flex-row items-center gap-3 rounded-3xl"
            style={{
              top: topOffset,
              right: sidePadding,
              width: volumeOpen ? volumeBarWidth : 48,
              paddingHorizontal: volumeOpen ? 18 : 0,
              justifyContent: volumeOpen ? "flex-start" : "center",
            }}
          >
            {volumeOpen && (
              <View className="flex-1">
                <PlayerSlider
                  value={volume}
                  onValueChange={handleVolumeChange}
                  onSlidingStart={() => {
                    clearVolumeTimer();
                    clearHideTimer();
                    onSliderActiveChange(true);
                  }}
                  onSlidingComplete={() => {
                    onSliderActiveChange(false);
                    scheduleVolumeClose();
                  }}
                  height={10}
                />
              </View>
            )}

            <Pressable onPress={toggleVolume} hitSlop={10}>
              <Icon
                name={
                  volume === 0
                    ? "speaker.slash.fill"
                    : volume < 0.5
                      ? "speaker.wave.1.fill"
                      : "speaker.wave.3.fill"
                }
                size={18}
              />
            </Pressable>
          </GlassView>

          {/* Center controls */}
          <View
            pointerEvents="box-none"
            className="absolute inset-0 flex-row items-center justify-center"
            style={{ gap: isLandscape ? 120 : 44 }}
          >
            <GlassView
              glassEffectStyle="regular"
              colorScheme="dark"
              isInteractive
              className="h-16 w-16 rounded-4xl"
            >
              <Pressable
                onPress={() => seekBy(-10)}
                className="flex-1 items-center justify-center"
              >
                <Icon name="gobackward.10" size={30} />
              </Pressable>
            </GlassView>

            <GlassView
              glassEffectStyle="regular"
              colorScheme="dark"
              isInteractive
              className="h-22 w-22 rounded-[44px]"
            >
              <Pressable
                onPress={togglePlayback}
                className="flex-1 items-center justify-center"
              >
                <Icon name={playing ? "pause.fill" : "play.fill"} size={40} />
              </Pressable>
            </GlassView>

            <GlassView
              glassEffectStyle="regular"
              colorScheme="dark"
              isInteractive
              className="h-16 w-16 rounded-4xl"
            >
              <Pressable
                onPress={() => seekBy(10)}
                className="flex-1 items-center justify-center"
              >
                <Icon name="goforward.10" size={30} />
              </Pressable>
            </GlassView>
          </View>

          {/* Bottom: title + seek row */}
          <View
            pointerEvents="box-none"
            className="absolute"
            style={{ left: sidePadding, right: sidePadding, bottom: bottomOffset }}
          >
            {total > 1 && (
              <Text className="mb-1 text-[12px] font-medium text-white/55 tabular-nums">
                {position + 1} / {total}
              </Text>
            )}

            <Text
              numberOfLines={2}
              className="mb-2.5 text-[26px] font-bold text-white"
            >
              {item.title}
            </Text>

            <View className="flex-row items-center">
              <Text className="min-w-12 text-[13px] font-medium text-white/65 tabular-nums">
                {formatTime(currentTime)}
              </Text>

              <View className="flex-1">
                <PlayerSlider
                  value={currentTime}
                  maximumValue={Math.max(duration, 1)}
                  onValueChange={handleSeek}
                  onSlidingStart={handleSeekStart}
                  onSlidingComplete={handleSeekComplete}
                  height={8}
                  trackColor="rgba(255,255,255,0.25)"
                />
              </View>

              <Text className="min-w-14 text-right text-[13px] font-medium text-white/65 tabular-nums">
                -{formatTime(Math.max(0, duration - currentTime))}
              </Text>
            </View>
          </View>
        </Animated.View>

        {/* Download progress */}
        {downloading && (
          <GlassView
            glassEffectStyle="regular"
            className="absolute left-5 right-5 rounded-[20px] p-4"
            style={{ top: topOffset + 60 }}
          >
            <View className="mb-2.5 flex-row items-center justify-between">
              <Text className="text-[13px] text-white">{progressLabel()}</Text>
              {/* ダウンロード進捗表示はグローバルキューで管理するようになったため削除 */}
            </View>

            {/* ダウンロード進捗バーもグローバルキューで管理するようになったため削除 */}
          </GlassView>
        )}
    </View>
  );
}

export function VideoPlayerModal({ items, index, onIndexChange, onClose }: Props) {
  const { width } = useWindowDimensions();
  const total = items.length;
  const currentIndex = clampItemIndex(index, total);
  const item = currentIndex >= 0 ? items[currentIndex] : null;

  const [volume, setVolume] = useState(1);
  const sliderActiveRef = useRef(false);
  const handleSliderActiveChange = useCallback((active: boolean) => {
    sliderActiveRef.current = active;
  }, []);

  // 開いている間にリストが変わって index がはみ出したら親のインデックスを合わせる
  useEffect(() => {
    if (total > 0 && currentIndex !== index) onIndexChange(currentIndex);
  }, [total, currentIndex, index, onIndexChange]);

  // Orientation
  const previousOrientation =
    useRef<ScreenOrientation.OrientationLock | null>(null);

  useEffect(() => {
    let mounted = true;

    (async () => {
      try {
        const previous = await ScreenOrientation.getOrientationLockAsync();
        if (!mounted) return;
        previousOrientation.current = previous;
        await ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.ALL);
      } catch (error) {
        console.warn("Orientation error:", error);
      }
    })();

    return () => {
      mounted = false;
      if (previousOrientation.current !== null) {
        ScreenOrientation.lockAsync(previousOrientation.current).catch(
          console.warn,
        );
      }
    };
  }, []);

  const handleClose = useCallback(async () => {
    try {
      await ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.PORTRAIT_UP,
      );
    } catch (error) {
      console.warn("Orientation reset error:", error);
    }
    onClose();
  }, [onClose]);

  // Swipe between files
  const currentIndexRef = useRef(currentIndex);
  const totalRef = useRef(total);
  const viewportWidthRef = useRef(width);
  const onIndexChangeRef = useRef(onIndexChange);
  useEffect(() => {
    currentIndexRef.current = currentIndex;
    totalRef.current = total;
    viewportWidthRef.current = width;
    onIndexChangeRef.current = onIndexChange;
  }, [currentIndex, total, width, onIndexChange]);

  const dragX = useRef(new Animated.Value(0)).current;
  // PanResponder は responder 取得時に dx をリセットするので、取得前の移動量を足す
  const claimDxRef = useRef(0);
  const claimDyRef = useRef(0);

  const resetDrag = useCallback(() => {
    Animated.timing(dragX, {
      toValue: 0,
      duration: 160,
      useNativeDriver: false,
    }).start();
  }, [dragX]);

  const swipePanResponder = useRef(
    PanResponder.create({
      // タップ（背景の再生/停止・各ボタン）やスライダー操作は奪わない。
      // 横方向にはっきり動いたときだけ responder を引き継ぐ。
      onMoveShouldSetPanResponder: (_event, gesture) => {
        if (sliderActiveRef.current) return false;
        if (totalRef.current <= 1) return false;
        if (
          getSwipeDirection(gesture.dx, gesture.dy, SWIPE_START_DISTANCE) ===
          null
        ) {
          return false;
        }
        claimDxRef.current = gesture.dx;
        claimDyRef.current = gesture.dy;
        return true;
      },
      onPanResponderGrant: () => {
        dragX.stopAnimation();
      },
      onPanResponderMove: (_event, gesture) => {
        const dx = claimDxRef.current + gesture.dx;
        const dy = claimDyRef.current + gesture.dy;
        dragX.setValue(
          getSwipeFeedbackOffset(
            dx,
            dy,
            currentIndexRef.current,
            totalRef.current,
            viewportWidthRef.current,
          ),
        );
      },
      onPanResponderRelease: (_event, gesture) => {
        const dx = claimDxRef.current + gesture.dx;
        const dy = claimDyRef.current + gesture.dy;
        claimDxRef.current = 0;
        claimDyRef.current = 0;
        const current = currentIndexRef.current;
        const next = resolveSwipeIndex(current, dx, dy, totalRef.current);
        if (next >= 0 && next !== current) {
          dragX.setValue(0);
          onIndexChangeRef.current(next);
        } else {
          resetDrag();
        }
      },
      onPanResponderTerminate: () => {
        claimDxRef.current = 0;
        claimDyRef.current = 0;
        resetDrag();
      },
    }),
  ).current;

  if (!item) return null;

  return (
    <Modal
      visible
      animationType="fade"
      presentationStyle="fullScreen"
      supportedOrientations={[
        "portrait",
        "landscape",
        "landscape-left",
        "landscape-right",
      ]}
      onRequestClose={handleClose}
    >
      <StatusBar hidden />

      <Animated.View
        className="flex-1 justify-center bg-black"
        style={{ transform: [{ translateX: dragX }] }}
        {...swipePanResponder.panHandlers}
      >
        <VideoPlayerContent
          key={`${currentIndex}:${item.id}:${item.mediaUrl}`}
          item={item}
          position={currentIndex}
          total={total}
          volume={volume}
          onVolumeChange={setVolume}
          onClose={handleClose}
          onSliderActiveChange={handleSliderActiveChange}
        />
      </Animated.View>
    </Modal>
  );
}
