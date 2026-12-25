/**
 * Verification script for src/lib/header-action-capsule-rules.ts.
 *
 * Run: bun src/lib/tests/header-action-capsule-rules.ts
 */

import {
  HEADER_ACTION_CELL_HEIGHT,
  HEADER_ACTION_CELL_WIDTH,
  HEADER_CAPSULE_COLLAPSED_WIDTH,
  HEADER_CAPSULE_EXPANDED_WIDTH,
  HEADER_CAPSULE_MENU_MIN_SCALE,
  HEADER_CAPSULE_MENU_TRAVEL,
  HEADER_CAPSULE_PADDING,
  calcHeaderCapsuleWidth,
  calcHeaderCapsuleWidthAt,
  calcMenuSlotScaleAt,
  calcMenuSlotWidthAt,
} from "../header-action-capsule-rules";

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

function ok(name: string, condition: boolean): void {
  if (condition) {
    passed++;
    return;
  }
  failures.push(name);
  console.error(`FAIL ${name}`);
}

// 固定的な寸法
eq("cell width is 40", HEADER_ACTION_CELL_WIDTH, 40);
eq("cell height is 48", HEADER_ACTION_CELL_HEIGHT, 48);
eq("capsule padding is 6", HEADER_CAPSULE_PADDING, 6);
eq("collapsed width (2 buttons: ↓ / ⚙) is 92", HEADER_CAPSULE_COLLAPSED_WIDTH, 92);
eq("expanded width (3 buttons: ⋯ / ↓ / ⚙) is 132", HEADER_CAPSULE_EXPANDED_WIDTH, 132);
eq("menu travel equals one cell width", HEADER_CAPSULE_MENU_TRAVEL, HEADER_ACTION_CELL_WIDTH);

// showMenu による静止時の幅
eq("calcHeaderCapsuleWidth(false)", calcHeaderCapsuleWidth(false), 92);
eq("calcHeaderCapsuleWidth(true)", calcHeaderCapsuleWidth(true), 132);

// 進捗 0..1 のアニメーション値
eq("capsule width at p=0", calcHeaderCapsuleWidthAt(0), 92);
eq("capsule width at p=1", calcHeaderCapsuleWidthAt(1), 132);
eq("capsule width at p=0.5", calcHeaderCapsuleWidthAt(0.5), 112);
eq("capsule width clamps p<0", calcHeaderCapsuleWidthAt(-0.4), 92);
eq("capsule width clamps p>1", calcHeaderCapsuleWidthAt(1.4), 132);

eq("menu slot width at p=0", calcMenuSlotWidthAt(0), 0);
eq("menu slot width at p=1", calcMenuSlotWidthAt(1), 40);
eq("menu slot width at p=0.25", calcMenuSlotWidthAt(0.25), 10);
eq("menu slot width clamps p<0", calcMenuSlotWidthAt(-1), 0);
eq("menu slot width clamps p>1", calcMenuSlotWidthAt(2), 40);

eq("menu scale at p=0", calcMenuSlotScaleAt(0), HEADER_CAPSULE_MENU_MIN_SCALE);
eq("menu scale at p=1", calcMenuSlotScaleAt(1), 1);
eq("menu scale at p=0.5", calcMenuSlotScaleAt(0.5), 0.85);
eq("menu scale clamps p<0", calcMenuSlotScaleAt(-1), HEADER_CAPSULE_MENU_MIN_SCALE);
eq("menu scale clamps p>1", calcMenuSlotScaleAt(2), 1);

// どの進捗でも「カプセル幅 − 左右パディング = ⋯ スロット + ↓ + ⚙ の2セル」が崩れない
// （↓ と ⚙ が右端に固定されたまま、カプセルの左側だけが伸縮する）
for (let i = 0; i <= 20; i++) {
  const p = i / 20;
  const childrenWidth =
    calcMenuSlotWidthAt(p) + HEADER_ACTION_CELL_WIDTH * 2 + HEADER_CAPSULE_PADDING * 2;
  ok(
    `layout invariant at p=${p}: capsule ${calcHeaderCapsuleWidthAt(p)} === children ${childrenWidth}`,
    Math.abs(calcHeaderCapsuleWidthAt(p) - childrenWidth) < 1e-9,
  );
  ok(
    `monotonic slot width at p=${p}`,
    i === 0 || calcMenuSlotWidthAt(p) >= calcMenuSlotWidthAt((i - 1) / 20),
  );
}

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} header-action-capsule-rules test(s) failed`);
}

console.log(`All ${passed} header-action-capsule-rules checks passed`);
