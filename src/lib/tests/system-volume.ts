/**
 * Verification script for src/lib/system-volume.ts.
 *
 * Run: bun src/lib/tests/system-volume.ts
 */

import { clampVolume } from "../system-volume";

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

eq("clampVolume: 0", clampVolume(0), 0);
eq("clampVolume: 0.5", clampVolume(0.5), 0.5);
eq("clampVolume: 1", clampVolume(1), 1);
eq("clampVolume: below 0", clampVolume(-0.3), 0);
eq("clampVolume: above 1", clampVolume(1.4), 1);
eq("clampVolume: NaN -> fallback 1", clampVolume(Number.NaN), 1);
eq("clampVolume: Infinity -> fallback 1", clampVolume(Number.POSITIVE_INFINITY), 1);
eq("clampVolume: -Infinity -> fallback 1", clampVolume(Number.NEGATIVE_INFINITY), 1);
eq("clampVolume: NaN -> fallback 0.4", clampVolume(Number.NaN, 0.4), 0.4);
eq("clampVolume: NaN -> invalid fallback clamped", clampVolume(Number.NaN, 2), 1);

if (failures.length > 0) {
  console.error(`\n${failures.length} failed, ${passed} passed`);
  throw new Error(`${failures.length} system-volume test(s) failed`);
}

console.log(`All ${passed} system-volume checks passed`);
