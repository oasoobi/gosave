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
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  LayoutAnimation,
  StyleProp,
  ViewStyle
} from "react-native";

function GlassButton({
  onPress,
  disabled,
  style,
  children,
}: {
  onPress: () => void;
  disabled?: boolean;
  style: StyleProp<ViewStyle>;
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
        style={style}
        pointerEvents="none"
      >
        <View style={styles.fill}>{children}</View>
      </GlassView>
    </Pressable>
  );
}

import { VideoView, useVideoPlayer } from "expo-video";
import * as ScreenOrientation from "expo-screen-orientation";
import { GlassView } from "expo-glass-effect";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Host, Image } from "@expo/ui/swift-ui";

import type { ScrapedItem } from "@/engine/types";
import {
  downloadMedia,
  DownloadCancelledError,
  getHlsQualities,
  type DownloadProgress,
  type DownloadQuality,
} from "@/engine/download";

type Props = {
  item: ScrapedItem;
  onClose: () => void;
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
      style={styles.sliderContainer}
      {...panResponder.panHandlers}
    >
      <View
        style={{
          width: "100%",
          height: trackHeight,
          borderRadius: trackHeight / 2,
          backgroundColor: trackColor,
          overflow: "hidden",
        }}
      >
        <View
          style={{
            height: "100%",
            width: `${Math.max(0, Math.min(1, ratio)) * 100}%`,
            backgroundColor: fillColor,
          }}
        />
      </View>
    </View>
  );
}

// ----------------------------------------
// Icon helper
// ----------------------------------------

function Icon({ name, size = 24 }: { name: string; size?: number }) {
  return (
    <Host matchContents>
      <Image systemName={name as any} size={size} color="white" />
    </Host>
  );
}

// ----------------------------------------
// Player
// ----------------------------------------

export function VideoPlayerModal({ item, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;

  const [playing, setPlaying] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);

  const [downloading, setDownloading] = useState(false);
  const [downloadProgress, setDownloadProgress] =
    useState<DownloadProgress | null>(null);
  const [sharing, setSharing] = useState(false);
  const [orientationLocked, setOrientationLocked] = useState(false);


  const seekingRef = useRef(false);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const previousOrientation =
    useRef<ScreenOrientation.OrientationLock | null>(null);

  const controlsOpacity = useRef(new Animated.Value(1)).current;

  const player = useVideoPlayer(
    { uri: item.mediaUrl!, headers: item.mediaHeaders },
    (p) => {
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

  // Orientation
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
    if (playing) player.pause();
    else player.play();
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
  };

  const handleSeekComplete = () => {
    player.currentTime = currentTime;
    seekingRef.current = false;
    scheduleHide();
  };

  const handleVolumeChange = (value: number) => {
    setVolume(value);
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

  const progressPercentage =
    downloadProgress?.progress !== undefined
      ? Math.round(downloadProgress.progress * 100)
      : null;

  const startDownload = async (quality?: DownloadQuality) => {
    setDownloading(true);
    try {
      const handle = downloadMedia(
        item,
        {
          onProgress: setDownloadProgress,
          onLog: (message) => console.log("[FFmpeg]", message),
        },
        quality,
      );
      await handle.promise;
      Alert.alert("保存完了", "動画を写真アプリに保存しました。");
    } catch (error) {
      if (error instanceof DownloadCancelledError) return;
      console.error("Video download failed:", error);
      Alert.alert(
        "ダウンロード失敗",
        error instanceof Error ? error.message : "動画を保存できませんでした。",
      );
    } finally {
      setDownloading(false);
      setDownloadProgress(null);
    }
  };

  const handleDownload = async () => {
    if (!item.mediaUrl || downloading) return;

    try {
      const isHls = /\.m3u8(?:$|[?#])/i.test(item.mediaUrl);
      if (!isHls) {
        await startDownload();
        return;
      }

      const result = await getHlsQualities(item.mediaUrl, item.mediaHeaders);

      if (result.length <= 1) {
        await startDownload(result[0]);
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
            onPress: () => startDownload(quality),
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
      setOrientationLocked(true);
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

      const ext =
        item.mediaUrl.split("?")[0].split(".").pop()?.toLowerCase() || "mp4";
      const safeName = (item.title || "video")
        .replace(/[\\/:*?"<>|]/g, "_")
        .slice(0, 60);
      const dest = new File(Paths.cache, `${safeName}.${ext}`);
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

      <View style={styles.container}>
        <VideoView
          player={player}
          style={styles.video}
          contentFit="contain"
          nativeControls={false}
        />

        {/* Tap background */}
        <Pressable
          style={StyleSheet.absoluteFill}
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
          style={[StyleSheet.absoluteFill, { opacity: controlsOpacity }]}
          pointerEvents={controlsVisible ? "box-none" : "none"}
        >
          <View pointerEvents="none" style={styles.dim} />

          {/* Top left: close + action pill */}
          <View
            pointerEvents="box-none"
            style={[styles.topLeft, { top: topOffset, left: sidePadding }]}
          >
            <GlassView
              glassEffectStyle="regular"
              isInteractive
              style={styles.circleButton}
            >
              <Pressable
                onPress={handleClose}
                style={[styles.fill, { flexDirection: "row" }]}
              >
                <View
                  style={{
                    width: 18,
                    height: 18,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <View
                    style={{
                      position: "absolute",
                      width: 18,
                      height: 1.8,
                      borderRadius: 2,
                      backgroundColor: "white",
                      transform: [{ rotate: "45deg" }],
                    }}
                  />
                  <View
                    style={{
                      position: "absolute",
                      width: 18,
                      height: 1.8,
                      borderRadius: 2,
                      backgroundColor: "white",
                      transform: [{ rotate: "-45deg" }],
                    }}
                  />
                </View>
              </Pressable>
            </GlassView>

            <GlassView
              glassEffectStyle="regular"
              isInteractive
              colorScheme="dark"
              style={styles.actionPill}
            >
              <View style={styles.pillRow}>
                <Pressable
                  onPress={handleDownload}
                  disabled={downloading}
                  style={styles.pillButton}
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
                  style={styles.pillButton}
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

          {/* Top right: volume pill */}
          <GlassView
            glassEffectStyle="regular"
            colorScheme="dark"
            isInteractive
            style={[
              styles.circleButton,
              {
                position: "absolute",
                top: topOffset,
                right: sidePadding + (volumeOpen ? (isLandscape ? 300 : 190) : 48) + 12,
              },
            ]}
          >
            <Pressable onPress={toggleOrientation} style={styles.fill}>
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
            style={[
              styles.volumePill,
              {
                top: topOffset,
                right: sidePadding,
                width: volumeOpen ? (isLandscape ? 300 : 190) : 48,
                paddingHorizontal: volumeOpen ? 18 : 0,
                justifyContent: volumeOpen ? "flex-start" : "center",
              },
            ]}
          >
            {volumeOpen && (
              <View style={styles.volumeSlider}>
                <PlayerSlider
                  value={volume}
                  onValueChange={handleVolumeChange}
                  onSlidingStart={() => {
                    clearVolumeTimer();
                    clearHideTimer();
                  }}
                  onSlidingComplete={scheduleVolumeClose}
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
            style={[styles.centerControls, { gap: isLandscape ? 120 : 44 }]}
          >
            <GlassView
              glassEffectStyle="regular"
              colorScheme="dark"
              isInteractive
              style={styles.skipButton}
            >
              <Pressable onPress={() => seekBy(-10)} style={styles.fill}>
                <Icon name="gobackward.10" size={30} />
              </Pressable>
            </GlassView>

            <GlassView
              glassEffectStyle="regular"
              colorScheme="dark"
              isInteractive
              style={styles.playButton}
            >
              <Pressable onPress={togglePlayback} style={styles.fill}>
                <Icon name={playing ? "pause.fill" : "play.fill"} size={40} />
              </Pressable>
            </GlassView>

            <GlassView
              glassEffectStyle="regular"
              colorScheme="dark"
              isInteractive
              style={styles.skipButton}
            >
              <Pressable onPress={() => seekBy(10)} style={styles.fill}>
                <Icon name="goforward.10" size={30} />
              </Pressable>
            </GlassView>
          </View>

          {/* Bottom: title + seek row */}
          <View
            pointerEvents="box-none"
            style={[
              styles.bottomControls,
              { left: sidePadding, right: sidePadding, bottom: bottomOffset },
            ]}
          >
            <Text numberOfLines={2} style={styles.title}>
              {item.title}
            </Text>

            <View style={styles.seekRow}>
              <Text style={[styles.timeText, styles.timeLeft]}>
                {formatTime(currentTime)}
              </Text>

              <View style={styles.seekSlider}>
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

              <Text style={[styles.timeText, styles.timeRight]}>
                -{formatTime(Math.max(0, duration - currentTime))}
              </Text>
            </View>
          </View>
        </Animated.View>

        {/* Download progress */}
        {downloading && (
          <GlassView
            glassEffectStyle="regular"
            style={[styles.progressContainer, { top: topOffset + 60 }]}
          >
            <View style={styles.progressHeader}>
              <Text style={styles.progressLabel}>{progressLabel()}</Text>
              <Text style={styles.progressPercentage}>
                {progressPercentage !== null ? `${progressPercentage}%` : ""}
              </Text>
            </View>

            {progressPercentage !== null && (
              <View style={styles.progressTrack}>
                <View
                  style={[styles.progressBar, { width: `${progressPercentage}%` }]}
                />
              </View>
            )}
          </GlassView>
        )}
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#000",
    justifyContent: "center",
  },

  video: {
    ...StyleSheet.absoluteFill,
  },

  dim: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.3)",
  },

  fill: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },

  // Top
  topLeft: {
    position: "absolute",
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },

  circleButton: {
    width: 48,
    height: 48,
    borderRadius: 24,
  },

  actionPill: {
    width: 72,
    height: 48,
    borderRadius: 24,
  },

  volumePill: {
    position: "absolute",
    height: 48,
    borderRadius: 24,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 18,
    gap: 12,
  },

  volumeSlider: {
    flex: 1,
  },

  // Center
  centerControls: {
    ...StyleSheet.absoluteFill,
    flexDirection: "row",
    justifyContent: "center",
    alignItems: "center",
  },

  skipButton: {
    width: 64,
    height: 64,
    borderRadius: 32,
  },

  playButton: {
    width: 88,
    height: 88,
    borderRadius: 44,
  },

  // Bottom
  bottomControls: {
    position: "absolute",
  },

  title: {
    color: "white",
    fontSize: 26,
    fontWeight: "700",
    marginBottom: 10,
  },

  seekRow: {
    flexDirection: "row",
    alignItems: "center",
  },

  seekSlider: {
    flex: 1,
  },

  sliderContainer: {
    width: "100%",
    height: 32,
    justifyContent: "center",
  },

  timeText: {
    color: "rgba(255,255,255,0.65)",
    fontSize: 13,
    fontWeight: "500",
    fontVariant: ["tabular-nums"],
  },

  timeLeft: {
    minWidth: 48,
  },

  timeRight: {
    minWidth: 56,
    textAlign: "right",
  },

  // Download
  progressContainer: {
    position: "absolute",
    left: 20,
    right: 20,
    borderRadius: 20,
    padding: 16,
  },

  progressHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 10,
  },

  progressLabel: {
    color: "white",
    fontSize: 13,
  },

  progressPercentage: {
    color: "white",
    fontSize: 13,
    fontVariant: ["tabular-nums"],
  },

  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: "rgba(128,128,128,0.3)",
  },

  progressBar: {
    height: "100%",
    borderRadius: 2,
    backgroundColor: "#0A84FF",
  },

  actionPill: {
    width: 96,          // 72 → 108 に拡大
    height: 48,
    borderRadius: 24,
  },

  pillRow: {
    flex: 1,
    flexDirection: "row",
  },

  pillButton: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
  },
});
