/**
 * ホームタブの2回連打（すでにホームにいる状態での素早い2タップ）を判定する純粋関数。
 *
 * expo-router の NativeTabs（expo-router/native-tabs → react-native-screens の Tabs.Host）では、
 * すでに選択中のタブを再タップしてもネイティブ（iOS: RNSTabBarController の
 * `shouldSelectViewController:` → `userDidRepeatSelectionOfScreenController:`、
 * Android: TabsContainer の isRepeated 判定）から `onTabSelected` が飛び、
 * expo-router の NativeTabsContent が対象タブへ `tabPress` イベントを emit する。
 *
 * ただし expo-router の JS 側は再タップ（isRepeated）とタブ切り替えを区別せずに
 * 同じ `tabPress` として届けるため、ここでは呼び出し側が渡す
 * 「そのタップが届いた時点で既にホームがフォーカスされていたか」で判定する。
 * 他タブからホームへ戻る1タップ目（wasHomeFocused=false）は数えず、
 * ホーム上でのタップが windowMs 以内に2回続いたときだけリセットを返す。
 */

/** 2回目のタップとみなす最大間隔(ms) */
export const HOME_TAB_DOUBLE_TAP_WINDOW_MS = 400;

export type HomeTabTapState = {
  readonly lastTapAt: number | null;
};

export const initialHomeTabTapState: HomeTabTapState = { lastTapAt: null };

export type HomeTabTapInput = {
  /** タップが届いた時点で既にホームタブが選択されていたか */
  wasHomeFocused: boolean;
  /** Date.now() 相当の時刻(ms) */
  now: number;
  /** 2回目のタップとみなす最大間隔(ms)。省略時は HOME_TAB_DOUBLE_TAP_WINDOW_MS */
  windowMs?: number;
};

export type HomeTabTapResult = {
  state: HomeTabTapState;
  shouldReset: boolean;
};

/**
 * ホームタブへのタップを1回受け取り、リセットを発動すべきかを返す。
 * 状態は新しいオブジェクトで返すので、呼び出し側の ref にそのまま入れ替えて使う。
 */
export function registerHomeTabTap(
  state: HomeTabTapState,
  input: HomeTabTapInput,
): HomeTabTapResult {
  const { wasHomeFocused, now } = input;
  const windowMs = input.windowMs ?? HOME_TAB_DOUBLE_TAP_WINDOW_MS;

  // 他タブからホームへ切り替える1タップ目は数えない（誤爆防止）
  if (!wasHomeFocused) {
    return { state: initialHomeTabTapState, shouldReset: false };
  }

  if (!Number.isFinite(now) || !Number.isFinite(windowMs) || windowMs <= 0) {
    return { state: initialHomeTabTapState, shouldReset: false };
  }

  const last = state.lastTapAt;
  if (last !== null && Number.isFinite(last)) {
    const elapsed = now - last;
    // 時計の巻き戻りや古すぎるタップは2回目とみなさず、新しい1回目として数え直す
    if (elapsed >= 0 && elapsed <= windowMs) {
      // 発動したら状態はクリアし、次の連打はまた2回必要にする
      return { state: initialHomeTabTapState, shouldReset: true };
    }
  }

  return { state: { lastTapAt: now }, shouldReset: false };
}
