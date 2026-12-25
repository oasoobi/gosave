/**
 * Verification script for src/lib/player-dismiss.ts.
 *
 * Run: bun src/lib/tests/player-dismiss.ts
 */

import {
  DISMISS_DISTANCE_THRESHOLD,
  DISMISS_MIN_VELOCITY_DISTANCE,
  DISMISS_START_OFFSET_Y,
  DISMISS_VELOCITY_THRESHOLD,
  calcDismissBackdropOpacity,
  calcDismissProgress,
  calcDismissScale,
  clampDismissOffset,
  shouldDismissVerticalSwipe,
  shouldStartVerticalDismiss,
} from "../player-dismiss";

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

function near(
  name: string,
  actual: number,
  expected: number,
  tolerance = 1e-9,
): void {
  if (Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance) {
    passed++;
    return;
  }
  failures.push(`${name}: expected ${expected}, got ${actual}`);
  console.error(`FAIL ${name}: expected ${expected}, got ${actual}`);
}

// ---- constants ----
eq("constant: start offset", DISMISS_START_OFFSET_Y, 12);
eq("constant: distance threshold", DISMISS_DISTANCE_THRESHOLD, 110);
eq("constant: velocity threshold (px/ms)", DISMISS_VELOCITY_THRESHOLD, 0.8);
eq("constant: min velocity distance", DISMISS_MIN_VELOCITY_DISTANCE, 20);

// ---- clampDismissOffset ----
eq("clamp offset: positive", clampDismissOffset(42), 42);
eq("clamp offset: zero", clampDismissOffset(0), 0);
eq("clamp offset: negative (上方向) stays 0", clampDismissOffset(-30), 0);
eq("clamp offset: NaN", clampDismissOffset(Number.NaN), 0);
eq("clamp offset: Infinity", clampDismissOffset(Number.POSITIVE_INFINITY), 0);

// ---- shouldStartVerticalDismiss ----
eq("start: pure down at threshold", shouldStartVerticalDismiss(0, 12), true);
eq("start: pure down below threshold", shouldStartVerticalDismiss(0, 11), false);
eq("start: upward swipe never starts", shouldStartVerticalDismiss(0, -40), false);
eq("start: upward diagonal never starts", shouldStartVerticalDismiss(30, -20), false);
eq("start: horizontal swipe does not start", shouldStartVerticalDismiss(60, 8), false);
eq("start: horizontal-dominant diagonal does not start", shouldStartVerticalDismiss(40, 20), false);
eq("start: vertical-dominant diagonal starts", shouldStartVerticalDismiss(10, 30), true);
eq("start: right at ratio boundary starts", shouldStartVerticalDismiss(8, 12), true);
eq("start: just left of ratio boundary does not start", shouldStartVerticalDismiss(9, 12), false);
eq("start: negative dx uses magnitude", shouldStartVerticalDismiss(-8, 12), true);
eq("start: negative dx over boundary does not start", shouldStartVerticalDismiss(-9, 12), false);
eq("start: NaN dx", shouldStartVerticalDismiss(Number.NaN, 40), false);
eq("start: NaN dy", shouldStartVerticalDismiss(0, Number.NaN), false);

// ---- shouldDismissVerticalSwipe ----
eq("dismiss: distance threshold closes", shouldDismissVerticalSwipe(110, 0), true);
eq("dismiss: just below distance, slow speed stays", shouldDismissVerticalSwipe(109, 0.1), false);
eq("dismiss: fast flick below distance closes", shouldDismissVerticalSwipe(40, 0.8), true);
eq("dismiss: faster than threshold closes", shouldDismissVerticalSwipe(25, 1.5), true);
eq("dismiss: fast flick too short does not close", shouldDismissVerticalSwipe(10, 2), false);
eq("dismiss: zero distance never closes", shouldDismissVerticalSwipe(0, 5), false);
eq("dismiss: upward movement never closes", shouldDismissVerticalSwipe(-200, 5), false);
eq("dismiss: upward movement with negative velocity never closes", shouldDismissVerticalSwipe(-20, -1), false);
eq("dismiss: negative velocity below distance stays", shouldDismissVerticalSwipe(100, -0.5), false);
eq("dismiss: NaN distance does not close", shouldDismissVerticalSwipe(Number.NaN, 2), false);
eq("dismiss: NaN velocity below distance stays", shouldDismissVerticalSwipe(50, Number.NaN), false);
eq("dismiss: NaN velocity at distance still closes", shouldDismissVerticalSwipe(150, Number.NaN), true);
eq("dismiss: non-finite distance does not close", shouldDismissVerticalSwipe(Number.POSITIVE_INFINITY, 0), false);

// ---- calcDismissProgress / scale / backdrop ----
near("progress: zero", calcDismissProgress(0, 800), 0);
near("progress: negative is 0", calcDismissProgress(-50, 800), 0);
near("progress: quarter screen of drag (40% of 800 = 320)", calcDismissProgress(160, 800), 0.5);
near("progress: at full progress distance clamps to 1", calcDismissProgress(320, 800), 1);
near("progress: beyond clamps to 1", calcDismissProgress(700, 800), 1);
near("progress: zero height is 0", calcDismissProgress(100, 0), 0);
near("progress: negative height is 0", calcDismissProgress(100, -800), 0);
near("progress: NaN dy is 0", calcDismissProgress(Number.NaN, 800), 0);
near("progress: NaN height is 0", calcDismissProgress(100, Number.NaN), 0);

near("scale: resting is 1", calcDismissScale(0, 800), 1);
near("scale: half way is 0.96", calcDismissScale(160, 800), 0.96);
near("scale: full progress is 0.92", calcDismissScale(320, 800), 0.92);
near("scale: beyond full progress stays 0.92", calcDismissScale(700, 800), 0.92);
near("scale: negative dy stays 1", calcDismissScale(-20, 800), 1);

near("backdrop: resting is 1", calcDismissBackdropOpacity(0, 800), 1);
near("backdrop: half way is 0.7", calcDismissBackdropOpacity(160, 800), 0.7);
near("backdrop: full progress is 0.4", calcDismissBackdropOpacity(320, 800), 0.4);
near("backdrop: beyond full progress stays 0.4", calcDismissBackdropOpacity(700, 800), 0.4);
near("backdrop: negative dy stays 1", calcDismissBackdropOpacity(-20, 800), 1);

// 小さい画面でも同じ比率で縮む
near("scale: small screen half way", calcDismissScale(120, 600), 0.96);
near("backdrop: small screen half way", calcDismissBackdropOpacity(120, 600), 0.7);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} player-dismiss test(s) failed`);
}

console.log(`All ${passed} player-dismiss checks passed`);
