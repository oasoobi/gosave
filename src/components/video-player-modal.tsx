import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import * as Sharing from "expo-sharing";
import { File, Paths } from "expo-file-system"; // SDK 54+ の新API
import { Image } from "expo-image";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Easing,
  FlatList,
  LayoutAnimation,
  Modal,
  PanResponder,
  Platform,
  Pressable,
  StatusBar,
  Text,
  View,
  useWindowDimensions,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { GlassView } from "./glass-view";
import { Icon } from "./icon";

import { VideoView, useVideoPlayer, type VideoPlayer } from "expo-video";
import { VolumeManager } from "react-native-volume-manager";
import * as ScreenOrientation from "expo-screen-orientation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useDownloadQueue } from "@/contexts/DownloadQueueContext";
import { getHlsQualities, type DownloadProgress } from "@/engine/download";
import {
  getShareVideoExtension,
  getShareVideoFilename,
} from "@/lib/share-filename";
import { isUriInsideDirectory } from "@/lib/app-library-rules";
import {
  DISMISS_PROGRESS_DISTANCE_RATIO,
  calcDismissBackdropOpacity,
  calcDismissScale,
  clampDismissOffset,
  shouldDismissVerticalSwipe,
  shouldStartVerticalDismiss,
} from "@/lib/player-dismiss";
import {
  resolveItemMedia,
  type ResolvedMedia,
} from "@/lib/media-resolver";
import {
  getPlaybackItemKey,
  hasResolvableMedia,
  isLocalMediaUrl,
} from "@/lib/media-source-rules";
import {
  clampItemIndex,
  getPageIndexForOffset,
  type PlayableScrapedItem,
} from "@/lib/swipe-navigation";
import { clampVolume } from "@/lib/system-volume";

type Props = {
  items: PlayableScrapedItem[];
  index: number;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /**
   * ライブラリのローカル動画を削除する。渡されたときだけローカル項目のプレイヤーに
   * 「ライブラリから削除」ボタンを表示する（ホームタブの検索結果からは渡さない）。
   * 実ファイルと index.json の削除・一覧の再読み込みは呼び出し側が行う。
   */
  onDeleteItem?: (item: PlayableScrapedItem) => Promise<void>;
};

// iOS のダークモードの systemRed（削除ボタンの destructive カラー）
const DESTRUCTIVE_RED = "#FF453A";
// 下スワイプを離したあと、閉じるアニメーションの時間(ms)
const DISMISS_CLOSE_DURATION = 220;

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

// コントロールのフェード時間（左上コントロールと中央コントロールで統一）
const CONTROLS_FADE_DURATION = 220;

// 画面回転直後、FlatList のレイアウト更新と scrollToIndex が落ち着くまで
// スクロールイベント由来のページ確定を止めておく時間(ms)
const ROTATION_SETTLE_MS = 400;

// 横スクロール位置をネイティブドライバーで Animated.Value に流し込むため
const AnimatedFlatList = Animated.FlatList;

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
// Slides (pages of the horizontal pager)
// ----------------------------------------
// ページ（FlatList のセル）の中身はサムネイルとタップ領域だけにする。
// 全ページで同じサムネイルを最下層に敷き続け、スワイプ時にサムネイルの Image が
// マウントし直されて一瞬黒く抜ける/点滅するのを防ぐ。
// 動画プレーヤー（ActiveSlide / useVideoPlayer）は FlatList のセルの外に 1 つだけ置く。
// セルは仮想化や画面回転時の getItemLayout 変化でアンマウントされうるため、
// ページの中に置くと回転でプレーヤーが作り直されて最初から再生されてしまう。

// サムネイルはアクティブ/非アクティブに関わらず常に同じインスタンスのまま描画し続ける。
const SlideThumbnail = React.memo(function SlideThumbnail({
  item,
}: {
  item: PlayableScrapedItem;
}) {
  return (
    <View
      pointerEvents="none"
      className="items-center justify-center bg-black"
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
    >
      {item.image ? (
        <Image
          source={{ uri: item.image }}
          style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0 }}
          contentFit="contain"
          transition={0}
          recyclingKey={item.image}
          cachePolicy="memory-disk"
        />
      ) : null}
    </View>
  );
});

type ActiveSlideProps = {
  /** 解決済みの再生URL（Linkex などは /file/get の直リンク、通常動画は mediaUrl） */
  source: ResolvedMedia;
  width: number;
  height: number;
  onPlayerReady: (player: VideoPlayer) => void;
  onPlayerRelease: (player: VideoPlayer) => void;
  onPlayingChange: (player: VideoPlayer, playing: boolean) => void;
  onTimeUpdate: (currentTime: number, duration: number) => void;
  onPlayToEnd: () => void;
};

function ActiveSlide({
  source,
  width,
  height,
  onPlayerReady,
  onPlayerRelease,
  onPlayingChange,
  onTimeUpdate,
  onPlayToEnd,
}: ActiveSlideProps) {
  // プレーヤーを作り直さずに最新のコールバックを参照する
  const callbacksRef = useRef({
    onPlayerReady,
    onPlayerRelease,
    onPlayingChange,
    onTimeUpdate,
    onPlayToEnd,
  });
  callbacksRef.current = {
    onPlayerReady,
    onPlayerRelease,
    onPlayingChange,
    onTimeUpdate,
    onPlayToEnd,
  };

  const player = useVideoPlayer(
    { uri: source.url, headers: source.headers },
    (p) => {
      // 音量は iOS のシステム音量（VolumeManager）で制御するため、
      // プレーヤー側は最大のままでシステム音量と二重に掛からないようにする
      p.volume = 1;
      p.play();
      p.timeUpdateEventInterval = 0.25;
    },
  );

  // 最初のフレームが描画されるまで VideoView を透明にしておき、
  // 下に敷いてあるサムネイルから黒い空白を挟まずに切り替える
  const videoOpacity = useRef(new Animated.Value(0)).current;
  const revealedRef = useRef(false);
  const fallbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const revealVideo = useCallback(() => {
    if (revealedRef.current) return;
    revealedRef.current = true;
    if (fallbackTimerRef.current) {
      clearTimeout(fallbackTimerRef.current);
      fallbackTimerRef.current = null;
    }
    Animated.timing(videoOpacity, {
      toValue: 1,
      duration: 150,
      useNativeDriver: true,
    }).start();
  }, [videoOpacity]);

  useEffect(() => {
    return () => {
      if (fallbackTimerRef.current) clearTimeout(fallbackTimerRef.current);
    };
  }, []);

  useEffect(() => {
    callbacksRef.current.onPlayerReady(player);
    return () => callbacksRef.current.onPlayerRelease(player);
  }, [player]);

  useEffect(() => {
    const playingSub = player.addListener("playingChange", (e) => {
      callbacksRef.current.onPlayingChange(player, e.isPlaying);
    });

    const timeSub = player.addListener("timeUpdate", (e) => {
      callbacksRef.current.onTimeUpdate(e.currentTime, player.duration || 0);
    });

    const statusSub = player.addListener("statusChange", (e) => {
      if (e.status !== "readyToPlay") return;
      // onFirstFrameRender が届かない場合の保険（通常は最初のフレームで先に表示される）
      if (revealedRef.current || fallbackTimerRef.current) return;
      fallbackTimerRef.current = setTimeout(() => {
        fallbackTimerRef.current = null;
        revealVideo();
      }, 500);
    });

    const playToEndSub = player.addListener("playToEnd", () => {
      callbacksRef.current.onPlayToEnd();
    });

    return () => {
      playingSub.remove();
      timeSub.remove();
      statusSub.remove();
      playToEndSub.remove();
    };
  }, [player, revealVideo]);

  return (
    <Animated.View
      pointerEvents="none"
      style={{ width, height, opacity: videoOpacity }}
    >
      <VideoView
        player={player}
        style={{ flex: 1 }}
        contentFit="contain"
        nativeControls={false}
        onFirstFrameRender={revealVideo}
      />
    </Animated.View>
  );
}

type PagerPageProps = {
  item: PlayableScrapedItem;
  width: number;
  height: number;
  onTap: () => void;
};

const PagerPage = React.memo(function PagerPage({
  item,
  width,
  height,
  onTap,
}: PagerPageProps) {
  return (
    <View className="bg-black" style={{ width, height }}>
      {/* サムネイルは常に最下層へ。切り替え時もアンマウントされない */}
      <SlideThumbnail item={item} />

      {/* Tap background（コントロール表示の切替）。
          ページ内に置くことで FlatList の横スクロール操作と両立させる */}
      <Pressable className="absolute inset-0" onPress={onTap} />
    </View>
  );
});

// ----------------------------------------
// Player
// ----------------------------------------

export function VideoPlayerModal({
  items,
  index,
  onIndexChange,
  onClose,
  onDeleteItem,
}: Props) {
  const insets = useSafeAreaInsets();
  const { width, height } = useWindowDimensions();
  const isLandscape = width > height;
  const total = items.length;
  const currentIndex = clampItemIndex(index, total);
  const currentItem = currentIndex >= 0 ? items[currentIndex] : null;

  const { addDownload } = useDownloadQueue();

  const listRef = useRef<FlatList<PlayableScrapedItem>>(null);

  // ----------------------------------------
  // 再生URLの遅延解決（Linkex など mediaSource を持つ項目）
  // ----------------------------------------

  const currentItemKey = currentItem ? getPlaybackItemKey(currentItem) : "";

  // mediaUrl をそのまま持つ項目は同期的に再生できる（state・通信不要）
  const directSource = useMemo<ResolvedMedia | null>(() => {
    if (!currentItem || currentItem.mediaSource) return null;
    const url = currentItem.mediaUrl?.trim();
    return url ? { url, headers: currentItem.mediaHeaders } : null;
  }, [currentItem]);

  const [resolvedMedia, setResolvedMedia] = useState<{
    key: string;
    media: ResolvedMedia;
  } | null>(null);
  const [mediaResolveError, setMediaResolveError] = useState<{
    key: string;
    message: string;
  } | null>(null);
  const [resolveAttempt, setResolveAttempt] = useState(0);
  // スワイプで別の動画に切り替わったあとに古い解決結果が届いても使わない通し番号
  const resolveSeqRef = useRef(0);

  useEffect(() => {
    if (!currentItem) return;

    const key = getPlaybackItemKey(currentItem);
    const seq = ++resolveSeqRef.current;

    // 直リンクURLを持つだけの項目は同期で再生できるので追加の通信はしない
    if (!currentItem.mediaSource) {
      const url = currentItem.mediaUrl?.trim();
      if (url) {
        setResolvedMedia(null);
        setMediaResolveError(null);
        return;
      }
    }

    // 遅延解決: 再生直前に /file/get で auth_key 付きの直リンクを取得する
    setResolvedMedia(null);
    setMediaResolveError(null);

    resolveItemMedia(currentItem)
      .then((media) => {
        if (resolveSeqRef.current !== seq) return; // 別の動画へ切り替わった
        if (!media) {
          setMediaResolveError({
            key,
            message: "再生できる動画URLがありません。",
          });
          return;
        }
        setResolvedMedia({ key, media });
      })
      .catch((error) => {
        if (resolveSeqRef.current !== seq) return;
        setMediaResolveError({
          key,
          message:
            error instanceof Error && error.message
              ? error.message
              : "動画を読み込めませんでした。",
        });
      });
  }, [currentItem, resolveAttempt]);

  const currentSource =
    directSource ??
    (resolvedMedia?.key === currentItemKey ? resolvedMedia.media : null);
  const currentResolveError =
    mediaResolveError?.key === currentItemKey
      ? mediaResolveError.message
      : null;
  const mediaResolving = !currentSource && !currentResolveError;

  // 最新値を参照するための ref（イベントハンドラは描画をまたいで同じ関数を使う）
  const currentIndexRef = useRef(currentIndex);
  const totalRef = useRef(total);
  const widthRef = useRef(width);
  const onIndexChangeRef = useRef(onIndexChange);
  currentIndexRef.current = currentIndex;
  totalRef.current = total;
  widthRef.current = width;
  onIndexChangeRef.current = onIndexChange;

  // アプリ内音量スライダーはシステム音量（iOS の音量ボタン等）と双方向に同期する
  const [volume, setVolume] = useState(1);
  const [playing, setPlaying] = useState(true);
  const [controlsVisible, setControlsVisible] = useState(true);
  // 中央の再生/一時停止・±10秒ボタン群だけの表示状態（スワイプ中・切り替え直後は隠す）
  const [centerControlsVisible, setCenterControlsVisible] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [isSliding, setIsSliding] = useState(false);

  const [downloading, setDownloading] = useState(false);
  const [downloadProgress] = useState<DownloadProgress | null>(null);
  const [sharing, setSharing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const deletingRef = useRef(false);
  // 削除確認で再生を止めたとき、キャンセル・失敗後に再生を再開するためのフラグ
  const resumeAfterDeleteCancelRef = useRef(false);

  const [volumeOpen, setVolumeOpen] = useState(false);

  const activePlayerRef = useRef<VideoPlayer | null>(null);
  const seekingRef = useRef(false);
  const seekValueRef = useRef(0);
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastOffsetXRef = useRef(0);
  const controlsOpacity = useRef(new Animated.Value(1)).current;
  // 中央コントロール群＋全画面スクリムのフェード用（左上と同じタイミングで滑らかに消す）
  const centerControlsOpacity = useRef(new Animated.Value(1)).current;
  // 横スクロール位置と、現在ページの左端（= currentIndex * width）。
  // 動画レイヤーはこの差分だけ translateX して、スワイプでページと一緒に動かす
  const initialPageOffset = Math.max(currentIndex, 0) * width;
  const scrollX = useRef(new Animated.Value(initialPageOffset)).current;
  const pageOffsetX = useRef(new Animated.Value(initialPageOffset)).current;
  const videoTranslateX = useMemo(
    () => Animated.subtract(pageOffsetX, scrollX),
    [pageOffsetX, scrollX],
  );
  // 画面回転（width/height 変更）直後のガード用
  const rotationRef = useRef({ width, height });
  const isRotatingRef = useRef(false);
  const rotationTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const playingRef = useRef(playing);
  playingRef.current = playing;
  const controlsVisibleRef = useRef(controlsVisible);
  controlsVisibleRef.current = controlsVisible;
  const centerControlsVisibleRef = useRef(centerControlsVisible);
  centerControlsVisibleRef.current = centerControlsVisible;

  // ----------------------------------------
  // System volume sync
  // ----------------------------------------

  // アプリ内の音量スライダーは端末のシステム音量と双方向に同期する。
  // 開いたときに現在値を読み、ハードウェア音量ボタン等の変更を購読する。
  const syncSystemVolume = useCallback(() => {
    VolumeManager.getVolume()
      .then((result) => setVolume(clampVolume(result.volume)))
      .catch((error) => {
        console.warn("Volume get error:", error);
      });
  }, []);

  useEffect(() => {
    syncSystemVolume();
    const subscription = VolumeManager.addVolumeListener((result) => {
      setVolume(clampVolume(result.volume));
    });
    return () => subscription.remove();
  }, [syncSystemVolume]);

  // iOS では MPVolumeView をウィンドウに置くとシステム音量 HUD が出なくなる。
  // ネイティブ実装（VolumeManager.m）では setVolume の showUI: false も
  // showNativeVolumeUI({ enabled: false }) も同じ showVolumeUI:NO を呼ぶが、
  // setVolume は隠すビューの追加を非同期に予約した直後に音量を変更するため、
  // 最初の操作で一瞬 HUD が出る余地がある。プレイヤー表示時に先に隠しておき、
  // 閉じたとき（アンマウント時）に元へ戻す。
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    VolumeManager.showNativeVolumeUI({ enabled: false }).catch((error) => {
      console.warn("Volume UI hide error:", error);
    });
    return () => {
      VolumeManager.showNativeVolumeUI({ enabled: true }).catch((error) => {
        console.warn("Volume UI restore error:", error);
      });
    };
  }, []);

  // ----------------------------------------
  // Open / close / orientation
  // ----------------------------------------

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

  // ----------------------------------------
  // Swipe down to dismiss (iOS 写真アプリ風)
  // ----------------------------------------

  // 下スワイプ中の縦移動量(px)。0 が元の位置で、画面高さまで動かすと画面外へ抜ける
  const dismissY = useRef(new Animated.Value(0)).current;
  const heightRef = useRef(height);
  heightRef.current = height;
  const dismissingRef = useRef(false);

  const runDismissClose = useCallback(() => {
    if (dismissingRef.current) return;
    dismissingRef.current = true;
    // スライドアウト中に音が鳴り続けないよう、閉じる前に再生を止める
    activePlayerRef.current?.pause();
    Animated.timing(dismissY, {
      toValue: heightRef.current,
      duration: DISMISS_CLOSE_DURATION,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
    }).start(() => {
      dismissingRef.current = false;
      // 「×」閉じるボタンと同じクローズ処理（画面回転の復帰 → onClose）を通す
      void handleClose();
    });
  }, [dismissY, handleClose]);
  const runDismissCloseRef = useRef(runDismissClose);
  runDismissCloseRef.current = runDismissClose;

  const springDismissBack = useCallback(() => {
    Animated.spring(dismissY, {
      toValue: 0,
      speed: 14,
      bounciness: 4,
      useNativeDriver: true,
    }).start();
  }, [dismissY]);
  const springDismissBackRef = useRef(springDismissBack);
  springDismissBackRef.current = springDismissBack;

  // 下スワイプは「サムネイル＋動画」のレイヤーにだけ付ける。
  // 上に重なるコントロール（シークバー・音量スライダー・ボタン類）は別レイヤーなので、
  // それらから始まったタッチはこの PanResponder に届かず、ドラッグ・タップを邪魔しない。
  // 横スワイプ（FlatList のページング）は、縦優勢の下移動だけを capture でつかむことで競合させない。
  // なお PanResponder は grant 時に dy を 0 に戻すので、capture した時点の移動量を
  // 取り置いて、指の位置からずれずに追従するようにする。
  const dismissGrabOffsetRef = useRef(0);
  const dismissPanResponder = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, gestureState) => {
        if (dismissingRef.current) return false;
        if (gestureState.numberActiveTouches > 1) return false;
        if (
          !shouldStartVerticalDismiss(gestureState.dx, gestureState.dy)
        ) {
          return false;
        }
        dismissGrabOffsetRef.current = Math.max(0, gestureState.dy);
        return true;
      },

      onPanResponderGrant: () => {
        dismissY.stopAnimation();
        dismissY.setValue(dismissGrabOffsetRef.current);
      },

      onPanResponderMove: (_event, gestureState) => {
        dismissY.setValue(
          clampDismissOffset(dismissGrabOffsetRef.current + gestureState.dy),
        );
      },

      onPanResponderRelease: (_event, gestureState) => {
        const totalDy = clampDismissOffset(
          dismissGrabOffsetRef.current + gestureState.dy,
        );
        if (shouldDismissVerticalSwipe(totalDy, gestureState.vy)) {
          runDismissCloseRef.current();
        } else {
          springDismissBackRef.current();
        }
      },

      onPanResponderTerminate: () => {
        springDismissBackRef.current();
      },

      onPanResponderTerminationRequest: () => false,
    }),
  ).current;

  // ドラッグ中にコンテンツを縮小(1 → 0.92)、黒背景を薄く(1 → 0.4)、閉じるスライドで背景は 0 まで消す
  const dismissInputRange = useMemo(
    () => [
      0,
      Math.max(1, height * DISMISS_PROGRESS_DISTANCE_RATIO),
      Math.max(2, height),
    ],
    [height],
  );
  const dismissScale = useMemo(
    () =>
      dismissY.interpolate({
        inputRange: dismissInputRange,
        outputRange: [
          calcDismissScale(0, height),
          calcDismissScale(dismissInputRange[1], height),
          calcDismissScale(dismissInputRange[1], height),
        ],
        extrapolate: "clamp",
      }),
    [dismissY, dismissInputRange, height],
  );
  const dismissBackdropOpacity = useMemo(
    () =>
      dismissY.interpolate({
        inputRange: dismissInputRange,
        outputRange: [
          calcDismissBackdropOpacity(0, height),
          calcDismissBackdropOpacity(dismissInputRange[1], height),
          0,
        ],
        extrapolate: "clamp",
      }),
    [dismissY, dismissInputRange, height],
  );

  // ----------------------------------------
  // Controls visibility / timers
  // ----------------------------------------

  const clearHideTimer = useCallback(() => {
    if (hideTimer.current) {
      clearTimeout(hideTimer.current);
      hideTimer.current = null;
    }
  }, []);

  const scheduleHide = useCallback(() => {
    clearHideTimer();
    if (!playingRef.current) return;
    hideTimer.current = setTimeout(() => setControlsVisible(false), 3500);
  }, [clearHideTimer]);

  const showControls = useCallback(() => {
    // 全体が隠れている状態から出すときは、外側のフェードに中央だけ二重に
    // 掛からないよう、中央はすぐ表示状態（opacity 1）にしておく
    if (!controlsVisibleRef.current) {
      centerControlsOpacity.setValue(1);
    }
    setControlsVisible(true);
    setCenterControlsVisible(true);
    scheduleHide();
  }, [centerControlsOpacity, scheduleHide]);

  // スワイプ終了後、コントロールが表示されたままなら自動非表示タイマーをかけ直す
  const resumeAutoHide = useCallback(() => {
    if (controlsVisibleRef.current) scheduleHide();
  }, [scheduleHide]);

  // スワイプ開始・ページ切り替え時は中央の再生/一時停止・±10秒ボタン群だけを即座に隠す。
  // それ以外のコントロール（上部ボタン・音量・下部のタイトル/シークバー等）は表示状態を維持し、
  // 中央ボタン群はユーザーが画面をタップしたときに再表示する。
  const hideCenterControls = useCallback(() => {
    setCenterControlsVisible(false);
  }, []);

  // Fade controls
  useEffect(() => {
    Animated.timing(controlsOpacity, {
      toValue: controlsVisible ? 1 : 0,
      duration: CONTROLS_FADE_DURATION,
      useNativeDriver: true,
    }).start();
  }, [controlsVisible, controlsOpacity]);

  // 中央コントロール群も左上と同じフェードで表示・非表示にする
  // （スワイプ開始・ページ切り替え時も即座に消さず滑らかにフェードアウトする）
  useEffect(() => {
    Animated.timing(centerControlsOpacity, {
      toValue: centerControlsVisible ? 1 : 0,
      duration: CONTROLS_FADE_DURATION,
      useNativeDriver: true,
    }).start();
  }, [centerControlsVisible, centerControlsOpacity]);

  useEffect(() => {
    if (playing) {
      scheduleHide();
    } else {
      clearHideTimer();
    }
    return clearHideTimer;
  }, [playing, scheduleHide, clearHideTimer]);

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
      syncSystemVolume(); // 開いた時点のシステム音量に合わせる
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

  useEffect(() => {
    return () => {
      if (hideTimer.current) clearTimeout(hideTimer.current);
      if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
      if (rotationTimerRef.current) clearTimeout(rotationTimerRef.current);
    };
  }, []);

  // ----------------------------------------
  // Active player events
  // ----------------------------------------

  const handlePlayerReady = useCallback((player: VideoPlayer) => {
    activePlayerRef.current = player;
  }, []);

  const handlePlayerRelease = useCallback((player: VideoPlayer) => {
    if (activePlayerRef.current === player) activePlayerRef.current = null;
  }, []);

  const handlePlayingChange = useCallback(
    (player: VideoPlayer, next: boolean) => {
      // 入れ替わりで外れたプレーヤーからの遅延イベントは無視する
      if (activePlayerRef.current !== player) return;
      setPlaying(next);
    },
    [],
  );

  const handleTimeUpdate = useCallback(
    (time: number, nextDuration: number) => {
      if (!seekingRef.current) setCurrentTime(time);
      setDuration(nextDuration);
    },
    [],
  );

  // 再生が終端に達したらコントロールを表示する（playingChange(false) では自動表示しない）
  const handlePlayToEnd = useCallback(() => {
    showControls();
  }, [showControls]);

  // 表示アイテムが切り替わったら、新しいアイテム向けに状態をリセットする。
  // 切り替え直後は中央のボタン群だけを隠し、それ以外のコントロールの表示状態は維持する。
  const previousIndexRef = useRef(currentIndex);
  useEffect(() => {
    if (previousIndexRef.current === currentIndex) return;
    previousIndexRef.current = currentIndex;
    seekingRef.current = false;
    seekValueRef.current = 0;
    setCurrentTime(0);
    setDuration(0);
    setPlaying(true);
    hideCenterControls();
    setIsSliding(false);
    setDownloading(false);
    setSharing(false);
    setDeleting(false);
    deletingRef.current = false;
    resumeAfterDeleteCancelRef.current = false;
  }, [currentIndex, hideCenterControls]);

  // ----------------------------------------
  // Horizontal pager
  // ----------------------------------------

  const settleIndexFromOffset = useCallback((offsetX: number) => {
    const next = getPageIndexForOffset(
      offsetX,
      widthRef.current,
      totalRef.current,
    );
    if (next < 0 || next === currentIndexRef.current) return;
    onIndexChangeRef.current(next);
  }, []);

  const clearSettleTimer = useCallback(() => {
    if (settleTimerRef.current) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);

  const handleScrollEvent = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      // 回転直後はネイティブ側のスクロール位置が旧幅のピクセル値のままの瞬間があるので、
      // その値を現在位置として取り込まない
      if (isRotatingRef.current) return;
      lastOffsetXRef.current = event.nativeEvent.contentOffset.x;
    },
    [],
  );

  // 横スクロール位置をネイティブドライバーで追従させ、動画レイヤーの translateX に使う
  const handleScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { x: scrollX } } }],
        { useNativeDriver: true, listener: handleScrollEvent },
      ),
    [scrollX, handleScrollEvent],
  );

  const handleScrollBeginDrag = useCallback(() => {
    // 回転直後にユーザー自身がスワイプを始めたときは、回転ガードを解いて通常のスワイプにする
    if (isRotatingRef.current) {
      isRotatingRef.current = false;
      if (rotationTimerRef.current) {
        clearTimeout(rotationTimerRef.current);
        rotationTimerRef.current = null;
      }
    }
    // スワイプを始めた瞬間に中央の再生/±10秒ボタン群だけを隠す（他のコントロールは残す）。
    // スワイプ中に残りのコントロールが自動非表示にならないようタイマーは止めておき、
    // スワイプ終了後に改めてかけ直す。
    clearHideTimer();
    hideCenterControls();
  }, [clearHideTimer, hideCenterControls]);

  const handleMomentumScrollBegin = useCallback(() => {
    if (isRotatingRef.current) return;
    clearSettleTimer();
    clearHideTimer();
    hideCenterControls();
  }, [clearHideTimer, clearSettleTimer, hideCenterControls]);

  const handleMomentumScrollEnd = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      clearSettleTimer();
      // 回転に伴うレイアウト更新で飛んでくるスクロールイベントで誤確定しない
      if (isRotatingRef.current) return;
      lastOffsetXRef.current = event.nativeEvent.contentOffset.x;
      settleIndexFromOffset(event.nativeEvent.contentOffset.x);
      resumeAutoHide();
    },
    [clearSettleTimer, resumeAutoHide, settleIndexFromOffset],
  );

  // onMomentumScrollEnd が来ない低速ドラッグに備えたフォールバック
  const handleScrollEndDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      clearSettleTimer();
      if (isRotatingRef.current) return;
      lastOffsetXRef.current = event.nativeEvent.contentOffset.x;
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null;
        settleIndexFromOffset(lastOffsetXRef.current);
        resumeAutoHide();
      }, 400);
    },
    [clearSettleTimer, resumeAutoHide, settleIndexFromOffset],
  );

  const alignScrollToCurrent = useCallback(() => {
    if (totalRef.current <= 0 || currentIndexRef.current < 0) return;
    lastOffsetXRef.current = currentIndexRef.current * widthRef.current;
    listRef.current?.scrollToIndex({
      index: currentIndexRef.current,
      animated: false,
    });
  }, []);

  // 画面回転でページ幅が変わったときや、外から index が変わったときにスクロール位置を合わせ直す
  useEffect(() => {
    if (total <= 0 || currentIndex < 0) return;
    const frame = requestAnimationFrame(() => {
      alignScrollToCurrent();
    });
    return () => cancelAnimationFrame(frame);
  }, [width, currentIndex, total, alignScrollToCurrent]);

  // 現在ページの左端（= currentIndex * width）。動画レイヤーは scrollX との差分だけ動かす
  useLayoutEffect(() => {
    pageOffsetX.setValue(Math.max(currentIndex, 0) * width);
  }, [currentIndex, width, pageOffsetX]);

  // 画面回転（width/height 変更）の直後は、FlatList の getItemLayout とページ幅が変わる一方で
  // ネイティブのスクロール位置は旧幅のピクセル値のままなので、一瞬別ページを指す。
  // その状態のスクロールイベントでページを確定すると誤ったインデックスになり、
  // 表示中の動画が切り替わってしまうため、落ち着くまで確定処理を止める。
  useLayoutEffect(() => {
    const previous = rotationRef.current;
    if (previous.width === width && previous.height === height) return;
    rotationRef.current = { width, height };
    isRotatingRef.current = true;
    if (rotationTimerRef.current) clearTimeout(rotationTimerRef.current);
    // 動画レイヤーは新幅の現在ページ位置に合わせておく（translateX = 0 を保つ）
    const offset = Math.max(currentIndexRef.current, 0) * width;
    lastOffsetXRef.current = offset;
    scrollX.setValue(offset);
    pageOffsetX.setValue(offset);
    rotationTimerRef.current = setTimeout(() => {
      rotationTimerRef.current = null;
      isRotatingRef.current = false;
      alignScrollToCurrent();
    }, ROTATION_SETTLE_MS);
  }, [width, height, scrollX, pageOffsetX, alignScrollToCurrent]);

  const lastLayoutWidthRef = useRef(width);
  const handleListLayout = useCallback(() => {
    if (lastLayoutWidthRef.current === widthRef.current) return;
    lastLayoutWidthRef.current = widthRef.current;
    alignScrollToCurrent();
  }, [alignScrollToCurrent]);

  const keyExtractor = useCallback(
    (item: PlayableScrapedItem, itemIndex: number) =>
      `${itemIndex}:${getPlaybackItemKey(item)}`,
    [],
  );

  const getItemLayout = useCallback(
    (
      _data: ArrayLike<PlayableScrapedItem> | null | undefined,
      itemIndex: number,
    ) => ({
      length: width,
      offset: width * itemIndex,
      index: itemIndex,
    }),
    [width],
  );

  // ----------------------------------------
  // Tap background
  // ----------------------------------------

  const handleBackgroundTap = useCallback(() => {
    if (controlsVisibleRef.current && centerControlsVisibleRef.current) {
      // 再生中だけでなく一時停止中・再生終了後も、画面タップでコントロールを隠す (#36)
      setControlsVisible(false);
      clearHideTimer();
    } else {
      // 全体が隠れているとき、またはスワイプで中央ボタン群だけ隠れているときは表示する
      showControls();
    }
  }, [clearHideTimer, showControls]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<PlayableScrapedItem>) => (
      <PagerPage
        item={item}
        width={width}
        height={height}
        onTap={handleBackgroundTap}
      />
    ),
    [width, height, handleBackgroundTap],
  );

  const extraData = useMemo(() => ({ width, height }), [width, height]);

  if (!currentItem) return null;

  // アプリ内ライブラリの動画（ローカルファイル）は保存済みなのでダウンロードボタンを出さない
  const isLocalItem = isLocalMediaUrl(currentItem.mediaUrl);
  // ライブラリから開いたローカル動画だけ、共有の隣に「ライブラリから削除」ボタンを出す
  const showDeleteButton = isLocalItem && !!onDeleteItem;

  // ----------------------------------------
  // Playback controls
  // ----------------------------------------

  const togglePlayback = () => {
    const player = activePlayerRef.current;
    if (!player) return;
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
    activePlayerRef.current?.seekBy(seconds);
    showControls();
  };

  const handleSeek = (value: number) => {
    seekValueRef.current = value;
    setCurrentTime(value);
  };

  const handleSeekStart = () => {
    seekingRef.current = true;
    clearHideTimer();
    setIsSliding(true);
  };

  const handleSeekComplete = () => {
    const player = activePlayerRef.current;
    if (player) player.currentTime = seekValueRef.current;
    seekingRef.current = false;
    setCurrentTime(seekValueRef.current);
    setIsSliding(false);
    scheduleHide();
  };

  const handleVolumeChange = (value: number) => {
    const next = clampVolume(value);
    setVolume(next);
    // スライダーの値をそのままシステム音量へ反映する。
    // showUI: false で OS の音量 HUD を出さずに音量だけ変更する
    VolumeManager.setVolume(next, { showUI: false }).catch((error) => {
      console.warn("Volume set error:", error);
    });
  };

  const handleVolumeSlideStart = () => {
    clearVolumeTimer();
    clearHideTimer();
    setIsSliding(true);
  };

  const handleVolumeSlideComplete = () => {
    setIsSliding(false);
    scheduleVolumeClose();
  };

  // ----------------------------------------
  // Download / share
  // ----------------------------------------

  const progressLabel = () => {
    if (!downloadProgress) return "準備中";
    switch (downloadProgress.stage) {
      case "downloading":
        return "ダウンロード中";
      case "converting":
        return "動画を変換中";
      case "saving":
        return "保存中";
      case "completed":
        return "完了";
      default:
        return "処理中";
    }
  };

  const handleDownload = async () => {
    // アプリ内ライブラリの動画（ローカルファイル）は保存済みなので何もしない
    if (!hasResolvableMedia(currentItem) || isLocalItem) return;

    try {
      // Linkex など mediaUrl を持たない項目はキューに入れるだけでよい。
      // 実際の直リンクは downloadMedia がダウンロード開始直前に解決する。
      const directUrl = currentItem.mediaUrl;
      const isHls = !!directUrl && /\.m3u8(?:$|[?#])/i.test(directUrl);
      if (!isHls) {
        addDownload(currentItem);
        return;
      }
      if (!directUrl) return;

      const result = await getHlsQualities(
        directUrl,
        currentItem.mediaHeaders,
      );

      if (result.length <= 1) {
        addDownload(currentItem, result[0]);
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
            onPress: () => addDownload(currentItem, quality),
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
    if (!hasResolvableMedia(currentItem) || sharing || downloading) return;

    const directUrl = currentItem.mediaUrl;
    const isLocalFile = isLocalMediaUrl(directUrl);

    if (directUrl && !isLocalFile) {
      const isHls = /\.m3u8(?:$|[?#])/i.test(directUrl);
      if (isHls) {
        Alert.alert(
          "共有できません",
          "HLS形式の動画は、ダウンロード完了後、「ライブラリ」タブまたは保存先から共有してください。",
        );
        return;
      }
    }

    setSharing(true);
    let dest: File | undefined;
    try {
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert("共有できません", "この端末では共有を利用できません。");
        return;
      }

      if (isLocalFile && directUrl) {
        const ext = getShareVideoExtension(directUrl, currentItem.title);
        const shareOptions = {
          mimeType: ext === "mov" ? "video/quicktime" : "video/mp4",
          UTI: ext === "mov" ? "com.apple.quicktime-movie" : "public.mpeg-4",
        };
        // ライブラリ内のローカルファイルはコピーも削除もせず、そのファイルを直接共有する。
        // dest は未設定のままなので finally でも何も削除されない。
        await Sharing.shareAsync(directUrl, shareOptions);
        return;
      }

      // リモート動画は再生・ダウンロードと同じように、共有直前に直リンクを解決する
      const resolved = await resolveItemMedia(currentItem);
      if (!resolved) {
        Alert.alert("共有できません", "動画URLを取得できませんでした。");
        return;
      }

      const filename = getShareVideoFilename(
        resolved.url,
        currentItem.title,
      );
      const ext = getShareVideoExtension(resolved.url, currentItem.title);
      const shareOptions = {
        mimeType: ext === "mov" ? "video/quicktime" : "video/mp4",
        UTI: ext === "mov" ? "com.apple.quicktime-movie" : "public.mpeg-4",
      };

      dest = new File(Paths.cache, filename);
      if (dest.exists) dest.delete();

      const file = await File.downloadFileAsync(resolved.url, dest, {
        headers: resolved.headers,
      });

      await Sharing.shareAsync(file.uri, shareOptions);
    } catch (error) {
      console.error("Share failed:", error);
      Alert.alert(
        "共有失敗",
        error instanceof Error ? error.message : "ファイルを共有できませんでした。",
      );
    } finally {
      // 共有シートが閉じた後は、Caches に落とした共有用動画を残さない。
      // 二重ガードとして、実際の URI が Paths.cache 配下であることも確認してから削除する。
      // ローカルファイル共有（dest 未設定）やライブラリのファイルは絶対に削除しない。
      if (dest && isUriInsideDirectory(dest.uri, Paths.cache.uri)) {
        try {
          if (dest.exists) dest.delete();
        } catch (cleanupError) {
          console.warn("Share temp file cleanup failed:", cleanupError);
        }
      }
      setSharing(false);
    }
  };

  // ----------------------------------------
  // Delete from library
  // ----------------------------------------

  // 確認ダイアログを出している間は再生を止め、キャンセル・失敗したら元の再生状態に戻す
  const pauseForDeleteConfirm = () => {
    const player = activePlayerRef.current;
    if (!player || !playingRef.current) return;
    player.pause();
    resumeAfterDeleteCancelRef.current = true;
  };

  const resumeAfterDeleteCancel = () => {
    if (!resumeAfterDeleteCancelRef.current) return;
    resumeAfterDeleteCancelRef.current = false;
    const player = activePlayerRef.current;
    if (!player) return;
    const isEnded =
      player.duration > 0 && player.currentTime >= player.duration - 0.5;
    if (isEnded) player.replay();
    player.play();
  };

  const runDeleteItem = async (target: PlayableScrapedItem) => {
    if (!onDeleteItem) return;
    // ローカルファイル（アプリ内ライブラリ）だけを削除の対象にする
    if (!isLocalMediaUrl(target.mediaUrl)) return;

    deletingRef.current = true;
    setDeleting(true);
    try {
      // index.json と実ファイルの削除、一覧の再読み込み、選択位置の調整は呼び出し側が行う
      await onDeleteItem(target);
      // 成功後は再生を再開しない。次の動画へ移った場合は ActiveSlide が作り直されて再生される
      resumeAfterDeleteCancelRef.current = false;
    } catch (error) {
      console.error("Delete library entry failed:", error);
      Alert.alert("削除できませんでした", "動画を削除できませんでした。");
      resumeAfterDeleteCancel();
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  const handleDelete = () => {
    if (!onDeleteItem || deletingRef.current) return;
    const target = currentItem;
    if (!target) return;
    // ホームタブの検索結果（リモートの動画）は削除しない
    if (!isLocalMediaUrl(target.mediaUrl)) return;

    pauseForDeleteConfirm();
    Alert.alert(
      "動画を削除しますか？",
      `「${target.title || "動画"}」をライブラリから削除します。この操作は取り消せません。`,
      [
        {
          text: "キャンセル",
          style: "cancel",
          onPress: resumeAfterDeleteCancel,
        },
        {
          text: "削除",
          style: "destructive",
          onPress: () => {
            void runDeleteItem(target);
          },
        },
      ],
      { cancelable: true, onDismiss: resumeAfterDeleteCancel },
    );
  };

  // ----------------------------------------
  // UI
  // ----------------------------------------

  const sidePadding = isLandscape ? Math.max(insets.left, 28) : 20;
  const topOffset = isLandscape ? 12 : Math.max(insets.top, 12) + 8;
  const bottomOffset = isLandscape ? 24 : Math.max(insets.bottom) + 8;
  const volumeBarWidth = isLandscape ? 180 : 190;

  return (
    <Modal
      visible
      animationType="fade"
      // 下スワイプ中に背景を薄くして一覧が透けて見えるよう、モーダル自体は透過にする
      transparent
      presentationStyle="overFullScreen"
      supportedOrientations={[
        "portrait",
        "landscape",
        "landscape-left",
        "landscape-right",
      ]}
      onRequestClose={handleClose}
    >
      <StatusBar hidden />

      <View className="flex-1">
        {/* 黒背景。下スワイプに合わせて薄く（不透明度 1 → 0.4 → 閉じるときに 0）する */}
        <Animated.View
          pointerEvents="none"
          className="absolute inset-0 bg-black"
          style={{ opacity: dismissBackdropOpacity }}
        />

        {/* 下スワイプで閉じるレイヤー（サムネイルの横ページ + 動画）。
            この層にだけ下スワイプの PanResponder を付ける。
            動画プレーヤーとコントロール類はこの外側に固定で重ね、横移動の transform も
            FlatList のセル再レイアウトによる再マウントも受けないようにする */}
        <Animated.View
          className="flex-1"
          style={{ transform: [{ translateY: dismissY }, { scale: dismissScale }] }}
          {...dismissPanResponder.panHandlers}
        >
          <AnimatedFlatList<PlayableScrapedItem>
            ref={listRef}
            data={items}
            keyExtractor={keyExtractor}
            renderItem={renderItem}
            extraData={extraData}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            showsVerticalScrollIndicator={false}
            bounces={false}
            scrollEnabled={total > 1 && !isSliding}
            getItemLayout={getItemLayout}
            windowSize={3}
            initialNumToRender={1}
            maxToRenderPerBatch={2}
            removeClippedSubviews={false}
            initialScrollIndex={currentIndex > 0 ? currentIndex : undefined}
            scrollEventThrottle={16}
            onScroll={handleScroll}
            onScrollBeginDrag={handleScrollBeginDrag}
            onMomentumScrollBegin={handleMomentumScrollBegin}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            onScrollEndDrag={handleScrollEndDrag}
            onLayout={handleListLayout}
            contentInsetAdjustmentBehavior="never"
            style={{ flex: 1 }}
          />

          {/* アクティブな動画レイヤー。FlatList のセル（仮想化や回転時のレイアウト更新で
              アンマウントされうる）の外に置いているので、画面を回転しても
              useVideoPlayer は破棄されず再生位置が維持される。
              位置はスクロールに合わせて translateX でページと一緒に動かす */}
          <Animated.View
            pointerEvents="none"
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              width,
              height,
              transform: [{ translateX: videoTranslateX }],
            }}
          >
            {currentSource && (
              <ActiveSlide
                key={currentItemKey}
                source={currentSource}
                width={width}
                height={height}
                onPlayerReady={handlePlayerReady}
                onPlayerRelease={handlePlayerRelease}
                onPlayingChange={handlePlayingChange}
                onTimeUpdate={handleTimeUpdate}
                onPlayToEnd={handlePlayToEnd}
              />
            )}
          </Animated.View>
        </Animated.View>

        {/* Controls（動画のスライドに追従させない固定オーバーレイ）。
            下スワイプ中は動画と同じ transform で一緒に動かす。
            下スワイプの PanResponder は下の動画レイヤーにだけ付いているので、
            ここに重なるスライダーやボタンの操作とは競合しない */}
        <Animated.View
          className="absolute inset-0"
          style={{
            opacity: controlsOpacity,
            transform: [{ translateY: dismissY }, { scale: dismissScale }],
          }}
          pointerEvents={controlsVisible ? "box-none" : "none"}
        >
          {/* 全画面スクリム。中央コントロール群と同じフェードに合わせ、
              スワイプで中央コントロールを隠すと一緒に消えて動画を暗くしない
              （上部・下部のボタン類はそれぞれの Glass 背景の上に残る） */}
          <Animated.View
            pointerEvents="none"
            className="absolute inset-0 bg-black/30"
            style={{ opacity: centerControlsOpacity }}
          />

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
                  onPress={handleClose}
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
                // ホームの検索結果は「ダウンロード＋共有」、ライブラリのローカル動画は
                // 「共有＋削除」の2ボタンで、どちらも w-24 に揃う
                // （ローカルなのに削除ハンドラが無い場合だけ共有1個の w-12）
                className={`h-12 ${!isLocalItem || showDeleteButton ? "w-24" : "w-12"} rounded-3xl`}
              >
                <View className="flex-1 flex-row">
                  {!isLocalItem && (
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
                  )}

                  <Pressable
                    onPress={handleShare}
                    disabled={sharing || downloading || deleting}
                    className="flex-1 items-center justify-center"
                  >
                    {sharing ? (
                      <ActivityIndicator color="white" />
                    ) : (
                      <Icon name="square.and.arrow.up" size={18} />
                    )}
                  </Pressable>

                  {showDeleteButton && (
                    <Pressable
                      onPress={handleDelete}
                      disabled={deleting || sharing || downloading}
                      accessibilityRole="button"
                      accessibilityLabel="ライブラリから削除"
                      className="flex-1 items-center justify-center"
                    >
                      {deleting ? (
                        <ActivityIndicator color={DESTRUCTIVE_RED} />
                      ) : (
                        <Icon name="trash" size={18} color={DESTRUCTIVE_RED} />
                      )}
                    </Pressable>
                  )}
                </View>
              </GlassView>
            </View>
          )}

          {/* Top right: orientation */}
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

          {/* Top right: volume */}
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
                  onSlidingStart={handleVolumeSlideStart}
                  onSlidingComplete={handleVolumeSlideComplete}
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

          {/* Center controls（スワイプ中・切り替え直後は中央の再生/±10秒ボタン群だけを隠す）
              左上コントロールと同じフェードで滑らかに表示・非表示にする */}
          <Animated.View
            pointerEvents={centerControlsVisible ? "box-none" : "none"}
            className="absolute inset-0 flex-row items-center justify-center"
            style={{
              gap: isLandscape ? 120 : 44,
              opacity: centerControlsOpacity,
            }}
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
          </Animated.View>

          {/* Bottom: title + seek row */}
          <View
            pointerEvents="box-none"
            className="absolute"
            style={{ left: sidePadding, right: sidePadding, bottom: bottomOffset }}
          >
            {total > 1 && (
              <Text className="mb-1 text-[12px] font-medium text-white/55 tabular-nums">
                {currentIndex + 1} / {total}
              </Text>
            )}

            <Text
              numberOfLines={2}
              className="mb-2.5 text-[26px] font-bold text-white"
            >
              {currentItem.title}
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

        {/* 再生URLの遅延解決中・失敗時の表示。コントロールより手前に重ね、
            失敗時の「再試行」ボタンをタップできるようにする（それ以外の場所は下へ通す） */}
        {(mediaResolving || currentResolveError) && (
          <View
            pointerEvents="box-none"
            className="absolute inset-0 items-center justify-center px-8"
          >
            {mediaResolving ? (
              <View
                pointerEvents="none"
                className="items-center justify-center"
              >
                <ActivityIndicator color="white" />
                <Text className="mt-3 text-[13px] font-medium text-white/85">
                  動画を準備中…
                </Text>
              </View>
            ) : (
              <View className="items-center justify-center">
                <Text className="mb-4 text-center text-[14px] font-medium leading-5 text-white">
                  {currentResolveError}
                </Text>
                <Pressable
                  onPress={() => setResolveAttempt((n) => n + 1)}
                  accessibilityRole="button"
                  accessibilityLabel="再試行"
                  className="rounded-full bg-white/15 px-6 py-2.5"
                >
                  <Text className="text-[14px] font-semibold text-white">
                    再試行
                  </Text>
                </Pressable>
              </View>
            )}
          </View>
        )}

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
    </Modal>
  );
}
