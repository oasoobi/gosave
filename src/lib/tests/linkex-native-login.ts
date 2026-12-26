/**
 * Verification script for the iOS native Linkex login sheet wrapper rules
 * (result validation / malformed payloads / fallback selection / URL policy).
 *
 * Run: bun src/lib/tests/linkex-native-login.ts
 */

import { normalizeOpenLinkexLoginResult } from "../../../modules/linkex-login/normalize";
import {
  isAllowedLinkexLoginUrl,
  isValidLinkexNativeLoginOptions,
  resolveLinkexNativeLoginOutcome,
  shouldUseNativeLinkexLogin,
} from "../linkex-native-login-rules";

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
  failures.push(`${name}: expected truthy, got false`);
  console.error(`FAIL ${name}: expected truthy, got false`);
}

const NOW = 1_800_000_000_000;

function makeRaw(credentials: unknown = { token: "test-token-value", refreshToken: "refresh-value" }, uid = "u1"): string {
  return JSON.stringify({
    currentUid: uid,
    users: {
      [uid]: { credentials },
    },
  });
}

// ---- normalizeOpenLinkexLoginResult ----
{
  eq("normalize: null -> null", normalizeOpenLinkexLoginResult(null), null);
  eq("normalize: undefined -> null", normalizeOpenLinkexLoginResult(undefined), null);
  eq("normalize: string -> null", normalizeOpenLinkexLoginResult("logged_in"), null);
  eq("normalize: number -> null", normalizeOpenLinkexLoginResult(42), null);
  eq("normalize: array -> null", normalizeOpenLinkexLoginResult([]), null);
  eq("normalize: empty object -> null", normalizeOpenLinkexLoginResult({}), null);
  eq("normalize: unknown status -> null", normalizeOpenLinkexLoginResult({ status: "ok", raw: "x" }), null);
  eq("normalize: cancelled", normalizeOpenLinkexLoginResult({ status: "cancelled" }), { status: "cancelled" });
  eq(
    "normalize: cancelled ignores extra fields",
    normalizeOpenLinkexLoginResult({ status: "cancelled", raw: "should-not-leak" }),
    { status: "cancelled" },
  );
  eq("normalize: logged_in without raw -> null", normalizeOpenLinkexLoginResult({ status: "logged_in" }), null);
  eq("normalize: logged_in raw number -> null", normalizeOpenLinkexLoginResult({ status: "logged_in", raw: 123 }), null);
  eq("normalize: logged_in raw empty -> null", normalizeOpenLinkexLoginResult({ status: "logged_in", raw: "" }), null);
  eq("normalize: logged_in raw whitespace -> null", normalizeOpenLinkexLoginResult({ status: "logged_in", raw: "   \n " }), null);
  eq(
    "normalize: logged_in valid",
    normalizeOpenLinkexLoginResult({ status: "logged_in", raw: makeRaw() }),
    { status: "logged_in", raw: makeRaw() },
  );
  eq(
    "normalize: logged_in strips unknown fields",
    normalizeOpenLinkexLoginResult({ status: "logged_in", raw: "x", token: "leak" }),
    { status: "logged_in", raw: "x" },
  );
  ok("normalize: returns a fresh object", normalizeOpenLinkexLoginResult({ status: "cancelled" }) !== normalizeOpenLinkexLoginResult({ status: "cancelled" }));
}

// ---- resolveLinkexNativeLoginOutcome ----
{
  eq("outcome: cancelled", resolveLinkexNativeLoginOutcome({ status: "cancelled" }, NOW), { status: "cancelled" });
  eq("outcome: null -> null", resolveLinkexNativeLoginOutcome(null, NOW), null);
  eq("outcome: non-object -> null", resolveLinkexNativeLoginOutcome("cancelled", NOW), null);
  eq("outcome: unknown status -> null", resolveLinkexNativeLoginOutcome({ status: "done", raw: makeRaw() }, NOW), null);

  const valid = resolveLinkexNativeLoginOutcome({ status: "logged_in", raw: makeRaw() }, NOW);
  ok("outcome: valid logged_in", valid?.status === "logged_in");
  if (valid?.status === "logged_in") {
    eq("outcome: token parsed", valid.auth.token, "test-token-value");
    eq("outcome: refreshToken parsed", valid.auth.refreshToken, "refresh-value");
    eq("outcome: uid parsed", valid.auth.uid, "u1");
    eq("outcome: savedAtMs stamped", valid.auth.savedAtMs, NOW);
  }

  // credentials が JSON 文字列になっている実データ形
  const stringCredentials = resolveLinkexNativeLoginOutcome(
    { status: "logged_in", raw: makeRaw(JSON.stringify({ token: "token-2" }, null, 0)) },
    NOW,
  );
  ok("outcome: string credentials accepted", stringCredentials?.status === "logged_in");
  if (stringCredentials?.status === "logged_in") {
    eq("outcome: string credentials token", stringCredentials.auth.token, "token-2");
  }

  // 壊れた raw・トークン欠損は logged_in を装っていても保存しない
  eq("outcome: raw not JSON -> null", resolveLinkexNativeLoginOutcome({ status: "logged_in", raw: "not-json" }, NOW), null);
  eq("outcome: raw JSON array -> null", resolveLinkexNativeLoginOutcome({ status: "logged_in", raw: "[]" }, NOW), null);
  eq("outcome: raw missing users -> null", resolveLinkexNativeLoginOutcome({ status: "logged_in", raw: JSON.stringify({ currentUid: "u1" }) }, NOW), null);
  eq(
    "outcome: raw uid not in users -> null",
    resolveLinkexNativeLoginOutcome(
      { status: "logged_in", raw: JSON.stringify({ currentUid: "other", users: { u1: { credentials: { token: "t" } } } }) },
      NOW,
    ),
    null,
  );
  eq(
    "outcome: raw empty token -> null",
    resolveLinkexNativeLoginOutcome({ status: "logged_in", raw: makeRaw({ token: "   " }) }, NOW),
    null,
  );
  eq(
    "outcome: raw credentials without token -> null",
    resolveLinkexNativeLoginOutcome({ status: "logged_in", raw: makeRaw({ refreshToken: "r" }) }, NOW),
    null,
  );
  eq(
    "outcome: raw credentials broken string -> null",
    resolveLinkexNativeLoginOutcome({ status: "logged_in", raw: makeRaw("{broken") }, NOW),
    null,
  );
  eq("outcome: empty raw string -> null", resolveLinkexNativeLoginOutcome({ status: "logged_in", raw: "" }, NOW), null);
}

// ---- shouldUseNativeLinkexLogin (fallback selection) ----
{
  eq("fallback: ios + module -> native", shouldUseNativeLinkexLogin({ platform: "ios", moduleAvailable: true }), true);
  eq("fallback: ios without module -> RN modal", shouldUseNativeLinkexLogin({ platform: "ios", moduleAvailable: false }), false);
  eq("fallback: android with module -> RN modal", shouldUseNativeLinkexLogin({ platform: "android", moduleAvailable: true }), false);
  eq("fallback: web -> RN modal", shouldUseNativeLinkexLogin({ platform: "web", moduleAvailable: true }), false);
  eq("fallback: windows -> RN modal", shouldUseNativeLinkexLogin({ platform: "windows", moduleAvailable: true }), false);
}

// ---- isValidLinkexNativeLoginOptions ----
{
  const base = { url: "https://www.linkex.io/login", userCacheKey: "linkex_user_cache_v1" };
  eq("options: valid", isValidLinkexNativeLoginOptions(base), true);
  eq("options: null -> false", isValidLinkexNativeLoginOptions(null), false);
  eq("options: http url -> false", isValidLinkexNativeLoginOptions({ ...base, url: "http://www.linkex.io/login" }), false);
  eq("options: empty url -> false", isValidLinkexNativeLoginOptions({ ...base, url: "" }), false);
  eq("options: empty key -> false", isValidLinkexNativeLoginOptions({ ...base, userCacheKey: "  " }), false);
  eq("options: missing key -> false", isValidLinkexNativeLoginOptions({ url: base.url } as never), false);
  eq("options: url not string -> false", isValidLinkexNativeLoginOptions({ ...base, url: 123 } as never), false);
}

// ---- isAllowedLinkexLoginUrl (same policy as native navigation delegate) ----
{
  eq("url: https linkex", isAllowedLinkexLoginUrl("https://www.linkex.io/login"), true);
  eq("url: https apple oauth", isAllowedLinkexLoginUrl("https://appleid.apple.com/auth/authorize"), true);
  eq("url: about:blank", isAllowedLinkexLoginUrl("about:blank"), true);
  eq("url: about:blank with spaces", isAllowedLinkexLoginUrl(" about:blank "), true);
  eq("url: http -> false", isAllowedLinkexLoginUrl("http://www.linkex.io/login"), false);
  eq("url: javascript -> false", isAllowedLinkexLoginUrl("javascript:alert(1)"), false);
  eq("url: data -> false", isAllowedLinkexLoginUrl("data:text/html,hi"), false);
  eq("url: file -> false", isAllowedLinkexLoginUrl("file:///etc/passwd"), false);
  eq("url: custom scheme -> false", isAllowedLinkexLoginUrl("gosave://callback"), false);
  eq("url: other about -> false", isAllowedLinkexLoginUrl("about:config"), false);
  eq("url: null -> false", isAllowedLinkexLoginUrl(null), false);
  eq("url: undefined -> false", isAllowedLinkexLoginUrl(undefined), false);
  eq("url: empty -> false", isAllowedLinkexLoginUrl(""), false);
  eq("url: non-string -> false", isAllowedLinkexLoginUrl(123 as never), false);
}

// ---- summary ----
if (failures.length > 0) {
  console.error(`\n${failures.length} linkex-native-login test(s) failed, ${passed} passed`);
  process.exit(1);
}
console.log(`All ${passed} linkex-native-login checks passed`);
