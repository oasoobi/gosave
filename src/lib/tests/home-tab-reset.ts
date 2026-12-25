/**
 * Verification script for src/lib/home-tab-reset.ts.
 *
 * Run: bun src/lib/tests/home-tab-reset.ts
 */

import {
  HOME_TAB_DOUBLE_TAP_WINDOW_MS,
  initialHomeTabTapState,
  registerHomeTabTap,
  type HomeTabTapState,
} from "../home-tab-reset";

let passed = 0;
const failures: string[] = [];

function eq<T>(name: string, actual: T, expected: T): void {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    passed++;
    return;
  }
  failures.push(`${name}: expected ${e}, got ${a}`);
  console.error(`FAIL ${name}: expected ${e}, got ${a}`);
}

// ---- 基本: ホーム上での2連打 ----
const first = registerHomeTabTap(initialHomeTabTapState, {
  wasHomeFocused: true,
  now: 1000,
});
eq("1回目: 発動しない", first.shouldReset, false);
eq("1回目: 時刻を記録", first.state, { lastTapAt: 1000 });

const second = registerHomeTabTap(first.state, {
  wasHomeFocused: true,
  now: 1000 + HOME_TAB_DOUBLE_TAP_WINDOW_MS,
});
eq("2回目(しきい値ちょうど): 発動する", second.shouldReset, true);
eq("2回目: 状態クリア", second.state, initialHomeTabTapState);

const third = registerHomeTabTap(second.state, {
  wasHomeFocused: true,
  now: 1000 + HOME_TAB_DOUBLE_TAP_WINDOW_MS + 10,
});
eq("発動直後の次タップは1回目扱い", third.shouldReset, false);
eq("発動直後の次タップで記録開始", third.state, {
  lastTapAt: 1000 + HOME_TAB_DOUBLE_TAP_WINDOW_MS + 10,
});

// ---- しきい値の境界 ----
const justOutside = registerHomeTabTap(
  { lastTapAt: 1000 },
  { wasHomeFocused: true, now: 1000 + HOME_TAB_DOUBLE_TAP_WINDOW_MS + 1 },
);
eq("しきい値+1ms: 発動しない", justOutside.shouldReset, false);
eq("しきい値+1ms: 新しい1回目として記録", justOutside.state, {
  lastTapAt: 1000 + HOME_TAB_DOUBLE_TAP_WINDOW_MS + 1,
});

const justInside = registerHomeTabTap(
  { lastTapAt: 1000 },
  { wasHomeFocused: true, now: 1000 + HOME_TAB_DOUBLE_TAP_WINDOW_MS - 1 },
);
eq("しきい値-1ms: 発動する", justInside.shouldReset, true);

const slow = registerHomeTabTap(
  { lastTapAt: 1000 },
  { wasHomeFocused: true, now: 2500 },
);
eq("遅すぎる2回目: 発動しない", slow.shouldReset, false);
eq("遅すぎる2回目: 新しい1回目として記録", slow.state, { lastTapAt: 2500 });

// ---- 他タブからの切り替え直後は誤爆しない ----
const switchTap = registerHomeTabTap(initialHomeTabTapState, {
  wasHomeFocused: false,
  now: 1000,
});
eq("他タブ→ホームの切り替えタップ: 発動しない", switchTap.shouldReset, false);
eq(
  "他タブ→ホームの切り替えタップ: 状態はクリアのまま",
  switchTap.state,
  initialHomeTabTapState,
);

// 切り替えタップの直後にもう1回タップしても、まだ「ホーム上での1回目」でしかない
const afterSwitch = registerHomeTabTap(switchTap.state, {
  wasHomeFocused: true,
  now: 1050,
});
eq("切り替え直後の1タップ: 発動しない", afterSwitch.shouldReset, false);
eq("切り替え直後の1タップ: 記録開始", afterSwitch.state, { lastTapAt: 1050 });

const afterSwitchSecond = registerHomeTabTap(afterSwitch.state, {
  wasHomeFocused: true,
  now: 1150,
});
eq(
  "切り替え後にホーム上で2回タップ: 発動する",
  afterSwitchSecond.shouldReset,
  true,
);

// 記録中に他タブへ移動して戻ってきた場合も、切り替えタップで状態が消える
const armed: HomeTabTapState = { lastTapAt: 1000 };
const afterLeaving = registerHomeTabTap(armed, {
  wasHomeFocused: false,
  now: 1050,
});
eq("記録中に他タブ→ホーム: 発動しない", afterLeaving.shouldReset, false);
eq(
  "記録中に他タブ→ホーム: 前の記録をクリア",
  afterLeaving.state,
  initialHomeTabTapState,
);
const nextAfterLeaving = registerHomeTabTap(afterLeaving.state, {
  wasHomeFocused: true,
  now: 1100,
});
eq("離脱後の1タップ: 発動しない", nextAfterLeaving.shouldReset, false);

// ---- 異常値 ----
const rewound = registerHomeTabTap(
  { lastTapAt: 1000 },
  { wasHomeFocused: true, now: 900 },
);
eq("時計が巻き戻った場合: 発動しない", rewound.shouldReset, false);
eq("時計が巻き戻った場合: 新しい時刻で記録", rewound.state, { lastTapAt: 900 });

const nanNow = registerHomeTabTap(
  { lastTapAt: 1000 },
  { wasHomeFocused: true, now: Number.NaN },
);
eq("now が NaN: 発動しない", nanNow.shouldReset, false);
eq("now が NaN: 状態クリア", nanNow.state, initialHomeTabTapState);

const nanLast = registerHomeTabTap(
  { lastTapAt: Number.NaN },
  { wasHomeFocused: true, now: 1000 },
);
eq("前回時刻が NaN: 発動しない", nanLast.shouldReset, false);
eq("前回時刻が NaN: 新しい1回目として記録", nanLast.state, { lastTapAt: 1000 });

const zeroWindow = registerHomeTabTap(
  { lastTapAt: 1000 },
  { wasHomeFocused: true, now: 1000, windowMs: 0 },
);
eq("windowMs=0: 発動しない", zeroWindow.shouldReset, false);

const sameTime = registerHomeTabTap(
  { lastTapAt: 1000 },
  { wasHomeFocused: true, now: 1000, windowMs: 400 },
);
eq("同一時刻の2回目(window あり): 発動する", sameTime.shouldReset, true);

const customWindow = registerHomeTabTap(
  { lastTapAt: 1000 },
  { wasHomeFocused: true, now: 1800, windowMs: 500 },
);
eq("windowMs 指定: 発動しない", customWindow.shouldReset, false);
const customWindowHit = registerHomeTabTap(
  { lastTapAt: 1800 },
  { wasHomeFocused: true, now: 2300, windowMs: 500 },
);
eq("windowMs 指定: しきい値ちょうどで発動", customWindowHit.shouldReset, true);

// 状態はイミュータブル（入力の state を書き換えない）
const original: HomeTabTapState = { lastTapAt: 1000 };
registerHomeTabTap(original, { wasHomeFocused: true, now: 1100 });
eq("入力の state は変更されない", original, { lastTapAt: 1000 });

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} home-tab-reset test(s) failed`);
}

console.log(`All ${passed} home-tab-reset checks passed`);
