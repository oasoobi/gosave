import { useCallback, useEffect, useRef, useState, type ElementRef } from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Pressable,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { useTheme } from "@/hooks/use-theme";
import {
  LINKEX_DESKTOP_USER_AGENT,
  LINKEX_USER_CACHE_KEY,
  LINKEX_WEB_LOGIN_URL,
  isLinkexWebOrigin,
  parseLinkexAuthMessage,
  type LinkexAuth,
} from "@/lib/linkex-auth-rules";
import { saveLinkexAuth } from "@/lib/linkex-auth";

/**
 * ログイン URL は `https://www.linkex.io/login`（LINKEX_WEB_LOGIN_URL）。
 * トップページの「Web版」ボタンは遷移せずその場でログインモーダルを開くだけで、
 * iPhone UA ではボタン自体が描画されない。`/login` は同じモーダルを直接開くので、
 * ボタンを探さずにログイン画面から始められる（ログイン後は同じオリジンの
 * `/drive/all?source=linkex_official` へ遷移する）。
 *
 * WebView は incognito（非永続ストレージ）で開くため、
 * 前回の Cookie / localStorage（古いトークン）は残らない。
 * → 「再ログイン」でも古いトークンを検出して即座に閉じてしまうことがなく、
 *   アプリ側のログアウト（linkex-auth.json の削除）だけで状態が揃う。
 */

/**
 * ページ内で localStorage `linkex_user_cache_v1` を監視し、credentials.token が
 * 取れた（または変わった）ときだけ postMessage する injectedJavaScript。
 *
 * - ページロード直後・localStorage.setItem フック・1.2 秒間隔のポーリングで検出
 * - 送信するのは `{ type: "linkex-auth", raw }` だけ（RN 側でオリジンも検証する）
 * - トークンは絶対に RN のログや画面へ出さない
 */
const LINKEX_AUTH_INJECTED_SCRIPT = `
(function () {
  if (window.__gosaveLinkexAuthBridge) return true;
  window.__gosaveLinkexAuthBridge = true;
  var KEY = ${JSON.stringify(LINKEX_USER_CACHE_KEY)};
  var lastSent = null;

  function extractToken(raw) {
    if (!raw) return null;
    try {
      var parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== "object") return null;
      var uid = parsed.currentUid == null ? "" : String(parsed.currentUid);
      if (!uid || !parsed.users || typeof parsed.users !== "object") return null;
      if (!Object.prototype.hasOwnProperty.call(parsed.users, uid)) return null;
      var user = parsed.users[uid];
      var credentials = user && user.credentials;
      if (typeof credentials === "string") {
        try { credentials = JSON.parse(credentials); } catch (e) { return null; }
      }
      var token = credentials && typeof credentials.token === "string" ? credentials.token.trim() : "";
      return token || null;
    } catch (e) {
      return null;
    }
  }

  function check() {
    var raw = null;
    try { raw = window.localStorage.getItem(KEY); } catch (e) { return; }
    var token = extractToken(raw);
    if (!token) return;
    var signature = token + "|" + raw;
    if (signature === lastSent) return;
    lastSent = signature;
    try {
      window.ReactNativeWebView.postMessage(JSON.stringify({ type: "linkex-auth", raw: raw }));
    } catch (e) {}
  }

  try {
    if (window.Storage && window.Storage.prototype && !window.Storage.prototype.__gosaveLinkexPatched) {
      var proto = window.Storage.prototype;
      proto.__gosaveLinkexPatched = true;
      var origSetItem = proto.setItem;
      proto.setItem = function (key, value) {
        var result = origSetItem.apply(this, arguments);
        try { if (String(key) === KEY) check(); } catch (e) {}
        return result;
      };
      var origRemoveItem = proto.removeItem;
      proto.removeItem = function (key) {
        var result = origRemoveItem.apply(this, arguments);
        try { if (String(key) === KEY) lastSent = null; } catch (e) {}
        return result;
      };
      var origClear = proto.clear;
      proto.clear = function () {
        var result = origClear.apply(this, arguments);
        try { lastSent = null; } catch (e) {}
        return result;
      };
    }
  } catch (e) {}

  check();
  window.setInterval(check, 1200);
  window.addEventListener("pageshow", check);
  window.addEventListener("storage", check);
  document.addEventListener("visibilitychange", check);
  true;
})();
true;
`;

export interface LinkexLoginModalProps {
  visible: boolean;
  /** モーダルを閉じる（ログイン完了で自動的に呼ばれる） */
  onClose: () => void;
  /** トークンを保存できたときに呼ばれる */
  onLoggedIn?: (auth: LinkexAuth) => void;
}

export function LinkexLoginModal({
  visible,
  onClose,
  onLoggedIn,
}: LinkexLoginModalProps) {
  const insets = useSafeAreaInsets();
  const theme = useTheme();
  const webViewRef = useRef<ElementRef<typeof WebView>>(null);
  const savingRef = useRef(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [canGoBack, setCanGoBack] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // モーダルを開くたびに状態をリセットする（WebView は Modal が閉じるとアンマウントされ、
  // 次に開いたときは新しい incognito の WebView になる）
  useEffect(() => {
    if (visible) {
      savingRef.current = false;
      setSaving(false);
      setLoadError(null);
      setCanGoBack(false);
    }
  }, [visible]);

  const handleMessage = useCallback(
    async (event: WebViewMessageEvent) => {
      if (savingRef.current) return;

      // オリジン検証: Linkex Web（https の www.linkex.io / linkex.io）からのメッセージだけ受け付ける
      if (!isLinkexWebOrigin(event.nativeEvent.url)) return;

      const auth = parseLinkexAuthMessage(event.nativeEvent.data);
      if (!auth) return;

      savingRef.current = true;
      setSaving(true);

      try {
        const saved: LinkexAuth = { ...auth, savedAtMs: Date.now() };
        await saveLinkexAuth(saved);
        onLoggedIn?.(saved);
        onClose();
      } catch {
        Alert.alert(
          "ログイン情報を保存できませんでした",
          "もう一度お試しください。",
        );
      } finally {
        savingRef.current = false;
        setSaving(false);
      }
    },
    [onClose, onLoggedIn],
  );

  const handleShouldStartLoad = useCallback(
    (request: { url: string }) => {
      const url = request.url;

      // https の通常ページ（Linkex・Google 等の OAuth リダイレクト）と about:blank だけ通す。
      // javascript: / data: / file: / 独自スキームなどは WebView 内で開かせない。
      if (url === "about:blank") return true;
      return url.startsWith("https://");
    },
    [],
  );

  const handleReload = useCallback(() => {
    setLoadError(null);
    if (webViewRef.current) {
      webViewRef.current.reload();
    } else {
      setReloadKey((key) => key + 1);
    }
  }, []);

  const handleBack = useCallback(() => {
    if (webViewRef.current && canGoBack) {
      webViewRef.current.goBack();
    }
  }, [canGoBack]);

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <View className="flex-1 bg-background">
        <View
          className="flex-row items-center border-b-[length:hairlineWidth()] border-background-selected bg-background-element px-[16px] pb-[10px]"
          style={{ paddingTop: insets.top + 8 }}
        >
          <View className="min-w-[88px] flex-row items-center">
            <Pressable
              onPress={onClose}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="閉じる"
            >
              <Text className="text-[16px] font-medium text-text">
                閉じる
              </Text>
            </Pressable>
          </View>
          <Text
            className="flex-1 text-center text-[17px] font-semibold text-text"
            numberOfLines={1}
          >
            Linkex にログイン
          </Text>
          <View className="min-w-[88px] flex-row items-center justify-end">
            {canGoBack ? (
              <Pressable
                onPress={handleBack}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityLabel="戻る"
                className="mr-[12px]"
              >
                <Text className="text-[16px] font-medium text-text">
                  戻る
                </Text>
              </Pressable>
            ) : null}
            <Pressable
              onPress={handleReload}
              hitSlop={12}
              accessibilityRole="button"
              accessibilityLabel="再読み込み"
            >
              <Text className="text-[16px] font-medium text-text">
                再読み込み
              </Text>
            </Pressable>
          </View>
        </View>

        <View className="bg-background-element px-[16px] py-[8px]">
          <Text className="text-[12px] leading-[17px] text-text-secondary">
            Linkex にログインすると自動でこの画面が閉じます。入力した情報はこの WebView 内だけに保持され、アプリはログイン用のトークンだけを保存します。
          </Text>
        </View>

        {loadError ? (
          <View className="bg-background-selected px-[16px] py-[10px]">
            <Text className="text-[13px] leading-[18px] text-text">
              {loadError}
            </Text>
          </View>
        ) : null}

        <View className="flex-1">
          <WebView
            key={reloadKey}
            ref={webViewRef}
            source={{ uri: LINKEX_WEB_LOGIN_URL }}
            // Linkex は UA だけでモバイル表示に切り替える（画面幅は見ない）。
            // iPhone UA のままだとログインモーダルを閉じたあとに再び開く入口
            // （「Web版」ボタン）が消えるため、デスクトップ UA を名乗る。
            userAgent={LINKEX_DESKTOP_USER_AGENT}
            style={{ flex: 1, backgroundColor: theme.background }}
            // 前回の Cookie / localStorage を使い回さない（古いトークンの残留を防ぐ）
            incognito
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            cacheEnabled={false}
            originWhitelist={["https://*"]}
            javaScriptEnabled
            injectedJavaScript={LINKEX_AUTH_INJECTED_SCRIPT}
            onMessage={handleMessage}
            onShouldStartLoadWithRequest={handleShouldStartLoad}
            onLoadStart={() => setLoadError(null)}
            onError={(event) => {
              const description = event.nativeEvent.description;
              setLoadError(
                description
                  ? `ページを読み込めませんでした（${description}）。通信環境を確認して再読み込みしてください。`
                  : "ページを読み込めませんでした。通信環境を確認して再読み込みしてください。",
              );
            }}
            onHttpError={(event) => {
              const status = event.nativeEvent.statusCode;
              if (status >= 500) {
                setLoadError(
                  `Linkex のページでエラーが発生しました（HTTP ${status}）。時間をおいて再読み込みしてください。`,
                );
              }
            }}
            onNavigationStateChange={(navigation) => {
              setCanGoBack(navigation.canGoBack);
            }}
            startInLoadingState
            renderLoading={() => (
              <View className="absolute inset-0 items-center justify-center gap-[8px] bg-background">
                <ActivityIndicator />
              </View>
            )}
          />
          {saving ? (
            <View className="absolute inset-0 items-center justify-center gap-[8px] bg-background">
              <ActivityIndicator />
              <Text className="text-[13px] text-text-secondary">
                ログイン情報を保存しています…
              </Text>
            </View>
          ) : null}
        </View>
      </View>
    </Modal>
  );
}
