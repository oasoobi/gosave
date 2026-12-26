import ExpoModulesCore
import Foundation
import UIKit
import WebKit

private let linkexAuthMessageHandlerName = "linkexAuth"

/// Linkex のログインを iOS ネイティブのシート（UINavigationController + .pageSheet）で表示するモジュール。
///
/// - 中身は WKWebView。1 回のログインごとに `WKWebsiteDataStore.nonPersistent()` を新しく作るので、
///   前回の Cookie / localStorage（古いトークン）は残らない。
/// - Firebase Auth の `signInWithPopup`（Apple / Google）が使う `window.open` を
///   `WKUIDelegate.webView(_:createWebViewWith:for:windowFeatures:)` で子 WKWebView のシートとして開き、
///   WebKit が渡してきた configuration をそのまま使うことで `window.opener` と Cookie / sessionStorage を共有する。
///   （RN の WebView ではポップアップが開けず、Firebase の "missing initial state" の原因になっていた）
/// - localStorage `linkex_user_cache_v1` を監視するスクリプトを注入し、Linkex Web のメインフレームから
///   認証情報が取れたときだけ Promise を `{ status: "logged_in", raw }` で解決する。
/// - トークンなどの認証情報は絶対にログ（print）や画面に出さない。
public final class LinkexLoginModule: Module {
  public func definition() -> ModuleDefinition {
    Name("LinkexLogin")

    Function("isAvailable") { () -> Bool in
      return true
    }

    AsyncFunction("openLogin") { (options: LinkexLoginOptions, promise: Promise) in
      MainActor.assumeIsolated {
        let request: LinkexLoginRequest
        do {
          request = try LinkexLoginRequest(options: options)
        } catch {
          promise.reject("ERR_LINKEX_LOGIN_INVALID_OPTIONS", error.localizedDescription)
          return
        }

        guard let presenter = self.appContext?.utilities?.currentViewController(),
              presenter.viewIfLoaded?.window != nil else {
          promise.reject(
            "ERR_LINKEX_LOGIN_NO_VIEW_CONTROLLER",
            "ログイン画面を表示する画面が見つかりませんでした。"
          )
          return
        }

        let resolver = LoginResultResolver(promise: promise)
        let controller = LinkexLoginViewController(request: request, resolver: resolver)
        let navigationController = UINavigationController(rootViewController: controller)
        navigationController.modalPresentationStyle = .pageSheet
        if let sheet = navigationController.sheetPresentationController {
          sheet.detents = [.large()]
          sheet.prefersGrabberVisible = true
        }

        presenter.present(navigationController, animated: true)
        navigationController.presentationController?.delegate = controller

        // present が何らかの理由で失敗したときに Promise が未解決のまま残らないようにする。
        // （閉じる・ログイン成功で解決済みなら isResolved が true なので何もしない）
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.0) { [weak navigationController, weak controller] in
          MainActor.assumeIsolated {
            guard let controller, !resolver.isResolved else {
              return
            }
            if navigationController?.presentingViewController == nil {
              controller.cleanup()
              resolver.reject(
                "ERR_LINKEX_LOGIN_PRESENT_FAILED",
                "ログイン画面を表示できませんでした。"
              )
            }
          }
        }
      }
    }
    .runOnQueue(.main)
  }
}

// MARK: - Options

struct LinkexLoginOptions: Record {
  @Field var url: String = ""
  @Field var userAgent: String? = nil
  @Field var title: String? = nil
  @Field var hint: String? = nil
  @Field var userCacheKey: String = ""
}

private enum LinkexLoginRequestError: LocalizedError {
  case invalidURL
  case invalidUserCacheKey

  var errorDescription: String? {
    switch self {
    case .invalidURL:
      return "ログイン URL が正しくありません。"
    case .invalidUserCacheKey:
      return "ログイン情報のキーが正しくありません。"
    }
  }
}

/// JS から受け取ったオプションを検証して Swift 側の値にしたもの。
private struct LinkexLoginRequest {
  let url: URL
  let userAgent: String?
  let title: String
  let hint: String?
  let userCacheKey: String

  init(options: LinkexLoginOptions) throws {
    let trimmedURL = options.url.trimmingCharacters(in: .whitespacesAndNewlines)
    guard trimmedURL.lowercased().hasPrefix("https://"),
          let parsedURL = URL(string: trimmedURL),
          parsedURL.scheme?.lowercased() == "https",
          let host = parsedURL.host, !host.isEmpty else {
      throw LinkexLoginRequestError.invalidURL
    }

    let key = options.userCacheKey.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !key.isEmpty else {
      throw LinkexLoginRequestError.invalidUserCacheKey
    }

    let normalizedUserAgent = options.userAgent?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let normalizedTitle = options.title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    let normalizedHint = options.hint?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""

    self.url = parsedURL
    self.userAgent = normalizedUserAgent.isEmpty ? nil : normalizedUserAgent
    self.title = normalizedTitle.isEmpty ? "Linkex にログイン" : normalizedTitle
    self.hint = normalizedHint.isEmpty ? nil : normalizedHint
    self.userCacheKey = key
  }
}

// MARK: - Promise resolver

/// 解決・キャンセル・失敗のどの経路でも Promise をちょうど 1 回だけ解決するためのガード。
/// 呼び出しは main queue 上だけで行う。
private final class LoginResultResolver {
  private let promise: Promise
  private var didResolve = false

  init(promise: Promise) {
    self.promise = promise
  }

  var isResolved: Bool {
    return didResolve
  }

  func resolveLoggedIn(raw: String) {
    guard !didResolve else {
      return
    }
    didResolve = true
    let payload: [String: Any] = [
      "status": "logged_in",
      "raw": raw
    ]
    promise.resolve(payload)
  }

  func resolveCancelled() {
    guard !didResolve else {
      return
    }
    didResolve = true
    let payload: [String: Any] = ["status": "cancelled"]
    promise.resolve(payload)
  }

  func reject(_ code: String, _ message: String) {
    guard !didResolve else {
      return
    }
    didResolve = true
    promise.reject(code, message)
  }
}

/// JS のダイアログ完了ハンドラを 1 回だけ呼ぶためのガード（main thread のみ）。
private final class SingleUseGate {
  private var claimed = false

  func claim() -> Bool {
    if claimed {
      return false
    }
    claimed = true
    return true
  }
}

/// `WKUserContentController.add(_:name:)` はハンドラを強参照するため、
/// 弱参照のデリゲートへ転送して ViewController との循環参照を防ぐ。
private final class WeakScriptMessageHandler: NSObject, WKScriptMessageHandler {
  weak var delegate: WKScriptMessageHandler?

  init(delegate: WKScriptMessageHandler? = nil) {
    self.delegate = delegate
    super.init()
  }

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    delegate?.userContentController(userContentController, didReceive: message)
  }
}

// MARK: - WebView base controller (parent sheet / child popup)

/// 親シートと子ポップアップで共有する WKWebView 画面。
/// ナビゲーションバーの「閉じる」・戻る・再読み込み、進捗バー、エラーバナー、JS ダイアログ、
/// 遷移ポリシー、リンク監視スクリプトからのメッセージ検証を担当する。
private class LinkexLoginWebViewController: UIViewController,
  WKNavigationDelegate,
  WKUIDelegate,
  WKScriptMessageHandler,
  UIAdaptivePresentationControllerDelegate {

  static let allowedAuthOriginHosts: Set<String> = ["www.linkex.io", "linkex.io"]

  let webView: WKWebView
  let messageHandlerName: String
  let initialURL: URL?

  var screenTitle: String?
  var displaysPageTitle = false
  var removesScriptMessageHandlerOnCleanup = false

  private let webConfiguration: WKWebViewConfiguration
  private let hintText: String?

  private let progressView = UIProgressView(progressViewStyle: .bar)
  private let hintContainer = UIView()
  private let hintLabel = UILabel()
  private let errorContainer = UIView()
  private let errorLabel = UILabel()
  private var webViewTopBelowHeader: NSLayoutConstraint?
  private var webViewTopBelowError: NSLayoutConstraint?

  private var observations: [NSKeyValueObservation] = []
  private var backButtonItem: UIBarButtonItem?
  private weak var messageForwarder: WeakScriptMessageHandler?
  private var dialogCancellations: [() -> Void] = []
  private(set) var isTornDown = false

  init(
    configuration: WKWebViewConfiguration,
    userAgent: String?,
    messageHandlerName: String,
    hint: String?,
    initialURL: URL?,
    messageForwarder: WeakScriptMessageHandler?
  ) {
    self.webConfiguration = configuration
    self.messageHandlerName = messageHandlerName
    self.hintText = hint
    self.initialURL = initialURL
    self.webView = WKWebView(frame: .zero, configuration: configuration)
    self.messageForwarder = messageForwarder
    super.init(nibName: nil, bundle: nil)

    if let userAgent, !userAgent.isEmpty {
      self.webView.customUserAgent = userAgent
    }
    self.webView.navigationDelegate = self
    self.webView.uiDelegate = self
    self.webView.allowsBackForwardNavigationGestures = true
    self.webView.scrollView.contentInsetAdjustmentBehavior = .automatic
    messageForwarder?.delegate = self
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  // MARK: Lifecycle

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .systemBackground
    configureNavigationItems()
    configureLayout()
    observeWebView()

    if let initialURL {
      _ = webView.load(URLRequest(url: initialURL))
    }
  }

  override func viewDidAppear(_ animated: Bool) {
    super.viewDidAppear(animated)
    // スワイプで閉じたとき（presentationControllerDidDismiss）を受け取る
    navigationController?.presentationController?.delegate = self
  }

  // MARK: Layout

  private func configureNavigationItems() {
    navigationItem.title = screenTitle ?? ""

    let closeItem = UIBarButtonItem(
      title: "閉じる",
      style: .plain,
      target: self,
      action: #selector(closeButtonTappedAction)
    )
    navigationItem.leftBarButtonItem = closeItem

    let backItem = UIBarButtonItem(
      image: UIImage(systemName: "chevron.backward"),
      style: .plain,
      target: self,
      action: #selector(backButtonTappedAction)
    )
    backItem.accessibilityLabel = "戻る"
    backItem.isEnabled = false
    backButtonItem = backItem

    let reloadItem = UIBarButtonItem(
      image: UIImage(systemName: "arrow.clockwise"),
      style: .plain,
      target: self,
      action: #selector(reloadButtonTappedAction)
    )
    reloadItem.accessibilityLabel = "再読み込み"

    navigationItem.rightBarButtonItems = [reloadItem, backItem]
  }

  private func configureLayout() {
    let headerBottomAnchor: NSLayoutYAxisAnchor

    if let hintText, !hintText.isEmpty {
      hintLabel.text = hintText
      hintLabel.font = .preferredFont(forTextStyle: .footnote)
      hintLabel.textColor = .secondaryLabel
      hintLabel.numberOfLines = 0
      hintLabel.translatesAutoresizingMaskIntoConstraints = false
      hintContainer.backgroundColor = .secondarySystemBackground
      hintContainer.translatesAutoresizingMaskIntoConstraints = false
      hintContainer.addSubview(hintLabel)
      view.addSubview(hintContainer)

      NSLayoutConstraint.activate([
        hintContainer.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
        hintContainer.leadingAnchor.constraint(equalTo: view.leadingAnchor),
        hintContainer.trailingAnchor.constraint(equalTo: view.trailingAnchor),

        hintLabel.topAnchor.constraint(equalTo: hintContainer.topAnchor, constant: 8),
        hintLabel.bottomAnchor.constraint(equalTo: hintContainer.bottomAnchor, constant: -8),
        hintLabel.leadingAnchor.constraint(equalTo: hintContainer.leadingAnchor, constant: 16),
        hintLabel.trailingAnchor.constraint(equalTo: hintContainer.trailingAnchor, constant: -16)
      ])
      headerBottomAnchor = hintContainer.bottomAnchor
    } else {
      headerBottomAnchor = view.safeAreaLayoutGuide.topAnchor
    }

    progressView.translatesAutoresizingMaskIntoConstraints = false
    progressView.progressTintColor = .systemBlue
    progressView.progress = 0
    view.addSubview(progressView)

    errorLabel.font = .preferredFont(forTextStyle: .footnote)
    errorLabel.textColor = .systemRed
    errorLabel.numberOfLines = 0
    errorLabel.translatesAutoresizingMaskIntoConstraints = false
    errorContainer.backgroundColor = .secondarySystemBackground
    errorContainer.translatesAutoresizingMaskIntoConstraints = false
    errorContainer.addSubview(errorLabel)
    errorContainer.isHidden = true
    view.addSubview(errorContainer)

    webView.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(webView)

    let belowHeader = webView.topAnchor.constraint(equalTo: progressView.bottomAnchor)
    let belowError = webView.topAnchor.constraint(equalTo: errorContainer.bottomAnchor)
    webViewTopBelowHeader = belowHeader
    webViewTopBelowError = belowError

    NSLayoutConstraint.activate([
      progressView.topAnchor.constraint(equalTo: headerBottomAnchor),
      progressView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      progressView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      progressView.heightAnchor.constraint(equalToConstant: 2),

      errorContainer.topAnchor.constraint(equalTo: progressView.bottomAnchor),
      errorContainer.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      errorContainer.trailingAnchor.constraint(equalTo: view.trailingAnchor),

      errorLabel.topAnchor.constraint(equalTo: errorContainer.topAnchor, constant: 8),
      errorLabel.bottomAnchor.constraint(equalTo: errorContainer.bottomAnchor, constant: -8),
      errorLabel.leadingAnchor.constraint(equalTo: errorContainer.leadingAnchor, constant: 16),
      errorLabel.trailingAnchor.constraint(equalTo: errorContainer.trailingAnchor, constant: -16),

      belowHeader,
      webView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      webView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      webView.bottomAnchor.constraint(equalTo: view.bottomAnchor)
    ])
  }

  private func observeWebView() {
    observations.append(
      webView.observe(\.estimatedProgress, options: [.new]) { [weak self] webView, _ in
        MainActor.assumeIsolated {
          self?.applyProgress(webView.estimatedProgress)
        }
      }
    )
    observations.append(
      webView.observe(\.canGoBack, options: [.new]) { [weak self] webView, _ in
        MainActor.assumeIsolated {
          self?.backButtonItem?.isEnabled = webView.canGoBack
        }
      }
    )
    observations.append(
      webView.observe(\.title, options: [.new]) { [weak self] webView, _ in
        MainActor.assumeIsolated {
          self?.applyPageTitle(webView.title)
        }
      }
    )
  }

  private func applyProgress(_ value: Double) {
    let clamped = max(0, min(1, value))
    progressView.progress = Float(clamped)
    progressView.isHidden = clamped >= 1.0
  }

  private func applyPageTitle(_ title: String?) {
    guard displaysPageTitle else {
      return
    }
    let trimmed = title?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if !trimmed.isEmpty {
      navigationItem.title = trimmed
    } else if let host = webView.url?.host, !host.isEmpty {
      navigationItem.title = host
    } else {
      navigationItem.title = screenTitle ?? "ログイン"
    }
  }

  private func setErrorBanner(_ message: String?) {
    let trimmed = message?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    if trimmed.isEmpty {
      errorContainer.isHidden = true
      errorLabel.text = nil
      webViewTopBelowError?.isActive = false
      webViewTopBelowHeader?.isActive = true
    } else {
      errorLabel.text = trimmed
      errorContainer.isHidden = false
      webViewTopBelowHeader?.isActive = false
      webViewTopBelowError?.isActive = true
    }
  }

  // MARK: Buttons

  @objc private func closeButtonTappedAction() {
    handleCloseRequested()
  }

  @objc private func backButtonTappedAction() {
    if webView.canGoBack {
      _ = webView.goBack()
    }
  }

  @objc private func reloadButtonTappedAction() {
    setErrorBanner(nil)
    if webView.url == nil, let initialURL {
      _ = webView.load(URLRequest(url: initialURL))
    } else {
      _ = webView.reload()
    }
  }

  // MARK: Overridable hooks

  func handleCloseRequested() {}

  func handleAuthMessage(raw: String) {}

  func presentationControllerWasDismissed() {}

  func webViewWasClosed() {}

  func openChildWebView(
    configuration: WKWebViewConfiguration,
    navigationAction: WKNavigationAction
  ) -> WKWebView? {
    return nil
  }

  // MARK: Cleanup

  /// WebView の監視・デリゲート・保留中の JS ダイアログを後始末する。何度呼んでも安全。
  func cleanup() {
    guard !isTornDown else {
      return
    }
    isTornDown = true

    observations.forEach { $0.invalidate() }
    observations.removeAll()

    flushDialogCancellations()

    webView.stopLoading()
    webView.navigationDelegate = nil
    webView.uiDelegate = nil

    if removesScriptMessageHandlerOnCleanup {
      webConfiguration.userContentController.removeScriptMessageHandler(forName: messageHandlerName)
    }
    messageForwarder?.delegate = nil
    messageForwarder = nil
  }

  deinit {
    observations.forEach { $0.invalidate() }
  }

  // MARK: URL policy

  static func isAllowedNavigationURL(_ url: URL?) -> Bool {
    guard let url else {
      return false
    }
    if url.absoluteString == "about:blank" {
      return true
    }
    return url.scheme?.lowercased() == "https"
  }

  // MARK: WKNavigationDelegate

  func webView(
    _ webView: WKWebView,
    decidePolicyFor navigationAction: WKNavigationAction,
    decisionHandler: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    // https の通常ページ（Linkex・Google / Apple の OAuth リダイレクト）と about:blank だけ通す。
    // javascript: / data: / file: / 独自スキームなどは WebView 内で開かせない。
    if Self.isAllowedNavigationURL(navigationAction.request.url) {
      decisionHandler(.allow)
    } else {
      decisionHandler(.cancel)
    }
  }

  func webView(_ webView: WKWebView, didStartProvisionalNavigation navigation: WKNavigation!) {
    setErrorBanner(nil)
    progressView.isHidden = false
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
    applyProgress(1.0)
  }

  func webView(
    _ webView: WKWebView,
    didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    handleNavigationFailure(error)
  }

  func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
    handleNavigationFailure(error)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    progressView.isHidden = true
    setErrorBanner("ページの表示が中断されました。再読み込みしてください。")
  }

  private func handleNavigationFailure(_ error: Error) {
    let nsError = error as NSError

    // OAuth のリダイレクト中などに普通に発生するキャンセル
    if nsError.domain == NSURLErrorDomain && nsError.code == NSURLErrorCancelled {
      return
    }
    // window.open を拒否したとき等に WebKit が返す遷移中断（表示するエラーではない）
    if nsError.domain == "WebKitErrorDomain" && (nsError.code == 101 || nsError.code == 102) {
      return
    }

    progressView.isHidden = true
    setErrorBanner("ページを読み込めませんでした。通信環境を確認して再読み込みしてください。")
  }

  // MARK: WKUIDelegate

  func webView(
    _ webView: WKWebView,
    createWebViewWith configuration: WKWebViewConfiguration,
    for navigationAction: WKNavigationAction,
    windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    // Firebase Auth の signInWithPopup などが使う window.open を子 WKWebView で開く。
    // 返す WKWebView には、WebKit が渡してきた configuration をそのまま使う必要がある
    // （window.opener と Cookie / sessionStorage の共有が保たれる）。
    return openChildWebView(configuration: configuration, navigationAction: navigationAction)
  }

  func webViewDidClose(_ webView: WKWebView) {
    webViewWasClosed()
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptAlertPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping () -> Void
  ) {
    let gate = SingleUseGate()
    let finish: () -> Void = {
      guard gate.claim() else {
        return
      }
      completionHandler()
    }

    guard let presenter = activePresenterForDialog() else {
      finish()
      return
    }
    registerDialogCancellation { finish() }

    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
      finish()
    })
    presenter.present(alert, animated: true)
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptConfirmPanelWithMessage message: String,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (Bool) -> Void
  ) {
    let gate = SingleUseGate()
    let finish: (Bool) -> Void = { value in
      guard gate.claim() else {
        return
      }
      completionHandler(value)
    }

    guard let presenter = activePresenterForDialog() else {
      finish(false)
      return
    }
    registerDialogCancellation { finish(false) }

    let alert = UIAlertController(title: nil, message: message, preferredStyle: .alert)
    alert.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in
      finish(false)
    })
    alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in
      finish(true)
    })
    presenter.present(alert, animated: true)
  }

  func webView(
    _ webView: WKWebView,
    runJavaScriptTextInputPanelWithPrompt prompt: String,
    defaultText: String?,
    initiatedByFrame frame: WKFrameInfo,
    completionHandler: @escaping (String?) -> Void
  ) {
    let gate = SingleUseGate()
    let finish: (String?) -> Void = { value in
      guard gate.claim() else {
        return
      }
      completionHandler(value)
    }

    guard let presenter = activePresenterForDialog() else {
      finish(nil)
      return
    }
    registerDialogCancellation { finish(nil) }

    let alert = UIAlertController(title: nil, message: prompt, preferredStyle: .alert)
    alert.addTextField { field in
      field.text = defaultText
    }
    alert.addAction(UIAlertAction(title: "キャンセル", style: .cancel) { _ in
      finish(nil)
    })
    alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
      finish(alert?.textFields?.first?.text)
    })
    presenter.present(alert, animated: true)
  }

  private func activePresenterForDialog() -> UIViewController? {
    guard !isTornDown, viewIfLoaded?.window != nil else {
      return nil
    }
    // すでに別の画面（子ポップアップなど）が前面のときは、そちらの WebView のダイアログとして処理される
    if presentedViewController != nil {
      return nil
    }
    return self
  }

  private func registerDialogCancellation(_ cancellation: @escaping () -> Void) {
    dialogCancellations.append(cancellation)
  }

  private func flushDialogCancellations() {
    let pending = dialogCancellations
    dialogCancellations.removeAll()
    pending.forEach { $0() }
  }

  // MARK: UIAdaptivePresentationControllerDelegate

  func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
    presentationControllerWasDismissed()
  }

  // MARK: WKScriptMessageHandler

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage
  ) {
    guard message.name == messageHandlerName else {
      return
    }
    guard message.frameInfo.isMainFrame else {
      return
    }
    let origin = message.frameInfo.securityOrigin
    guard origin.`protocol` == "https", Self.allowedAuthOriginHosts.contains(origin.host) else {
      return
    }
    guard let body = message.body as? String,
          let data = body.data(using: .utf8),
          let object = try? JSONSerialization.jsonObject(with: data, options: []),
          let dictionary = object as? [String: Any],
          dictionary["type"] as? String == "linkex-auth",
          let raw = dictionary["raw"] as? String,
          !raw.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
      return
    }

    handleAuthMessage(raw: raw)
  }
}

// MARK: - Parent login sheet

private final class LinkexLoginViewController: LinkexLoginWebViewController {
  private let request: LinkexLoginRequest
  private let resolver: LoginResultResolver
  private weak var popupViewController: LinkexPopupViewController?
  private var hasFinished = false

  init(request: LinkexLoginRequest, resolver: LoginResultResolver) {
    self.request = request
    self.resolver = resolver

    // 1 回のログインごとに新しい非永続のデータストアを作る（前回の Cookie / localStorage を引き継がない）
    let configuration = WKWebViewConfiguration()
    configuration.websiteDataStore = WKWebsiteDataStore.nonPersistent()

    let webpagePreferences = WKWebpagePreferences()
    webpagePreferences.allowsContentJavaScript = true
    configuration.defaultWebpagePreferences = webpagePreferences
    configuration.preferences.javaScriptCanOpenWindowsAutomatically = true

    let userContentController = WKUserContentController()
    let forwarder = WeakScriptMessageHandler()
    userContentController.add(forwarder, name: linkexAuthMessageHandlerName)
    let script = WKUserScript(
      source: LinkexLoginViewController.makeAuthBridgeScript(
        userCacheKey: request.userCacheKey,
        handlerName: linkexAuthMessageHandlerName
      ),
      injectionTime: .atDocumentEnd,
      forMainFrameOnly: true
    )
    userContentController.addUserScript(script)
    configuration.userContentController = userContentController

    super.init(
      configuration: configuration,
      userAgent: request.userAgent,
      messageHandlerName: linkexAuthMessageHandlerName,
      hint: request.hint,
      initialURL: request.url,
      messageForwarder: forwarder
    )
    removesScriptMessageHandlerOnCleanup = true
    screenTitle = request.title
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  // MARK: Hooks

  override func handleCloseRequested() {
    finishCancelled()
  }

  override func handleAuthMessage(raw: String) {
    finishLoggedIn(raw: raw)
  }

  override func presentationControllerWasDismissed() {
    // スワイプでシートが閉じられた
    guard !hasFinished else {
      return
    }
    hasFinished = true
    cleanup()
    resolver.resolveCancelled()
  }

  override func openChildWebView(
    configuration: WKWebViewConfiguration,
    navigationAction: WKNavigationAction
  ) -> WKWebView? {
    guard !hasFinished, !isTornDown else {
      return nil
    }
    if let url = navigationAction.request.url, !LinkexLoginWebViewController.isAllowedNavigationURL(url) {
      return nil
    }
    // すでに子ポップアップが開いているときは多重に開かない
    if let existing = popupViewController,
       existing.presentingViewController != nil,
       !existing.isBeingDismissed {
      return nil
    }

    let popup = LinkexPopupViewController(
      configuration: configuration,
      userAgent: request.userAgent,
      messageHandlerName: linkexAuthMessageHandlerName
    )
    let popupNavigationController = UINavigationController(rootViewController: popup)
    popupNavigationController.modalPresentationStyle = .pageSheet
    if let sheet = popupNavigationController.sheetPresentationController {
      sheet.detents = [.large()]
      sheet.prefersGrabberVisible = true
    }

    popupViewController = popup
    present(popupNavigationController, animated: true)
    popupNavigationController.presentationController?.delegate = popup
    return popup.webView
  }

  // MARK: Finish

  private func finishLoggedIn(raw: String) {
    guard !hasFinished else {
      return
    }
    hasFinished = true
    tearDownAndDismissSheet()
    resolver.resolveLoggedIn(raw: raw)
  }

  private func finishCancelled() {
    guard !hasFinished else {
      return
    }
    hasFinished = true
    tearDownAndDismissSheet()
    resolver.resolveCancelled()
  }

  private func tearDownAndDismissSheet() {
    if let popup = popupViewController {
      popup.prepareForParentDismissal()
      popupViewController = nil
    }
    cleanup()
    navigationController?.dismiss(animated: true)
  }
}

// MARK: - Child popup sheet (window.open)

private final class LinkexPopupViewController: LinkexLoginWebViewController {
  private var didClose = false

  init(
    configuration: WKWebViewConfiguration,
    userAgent: String?,
    messageHandlerName: String
  ) {
    super.init(
      configuration: configuration,
      userAgent: userAgent,
      messageHandlerName: messageHandlerName,
      hint: nil,
      initialURL: nil,
      messageForwarder: nil
    )
    displaysPageTitle = true
    screenTitle = "ログイン"
  }

  required init?(coder: NSCoder) {
    fatalError("init(coder:) has not been implemented")
  }

  override func handleCloseRequested() {
    closePopup()
  }

  override func webViewWasClosed() {
    // Firebase Auth は OAuth 完了後に window.close() を呼ぶので、そのままシートを閉じる
    closePopup()
  }

  override func presentationControllerWasDismissed() {
    // スワイプでポップアップだけを閉じた（親のログインシートは残す）
    guard !didClose else {
      return
    }
    didClose = true
    cleanup()
  }

  /// 親のシートが閉じるときに、開いているポップアップの監視などを止める。
  /// （画面自体は親のシートの dismiss と一緒に閉じる）
  func prepareForParentDismissal() {
    guard !didClose else {
      return
    }
    didClose = true
    cleanup()
  }

  private func closePopup() {
    guard !didClose else {
      return
    }
    didClose = true
    cleanup()
    navigationController?.dismiss(animated: true)
  }
}

// MARK: - Auth bridge script

extension LinkexLoginWebViewController {
  /// ページ内で localStorage `linkex_user_cache_v1` を監視し、credentials.token が
  /// 取れた（または変わった）ときだけ WKScriptMessageHandler へ送るスクリプト。
  ///
  /// - ページロード直後・localStorage.setItem フック・1.2 秒間隔のポーリングで検出
  /// - 送信するのは `{ type: "linkex-auth", raw }` だけ（Swift 側でオリジンも検証する）
  /// - トークンは絶対にログや画面へ出さない
  static func makeAuthBridgeScript(userCacheKey: String, handlerName: String) -> String {
    let keyLiteral = jsStringLiteral(userCacheKey)
    return """
    (function () {
      if (window.__gosaveLinkexAuthBridge) return true;
      window.__gosaveLinkexAuthBridge = true;
      var KEY = \(keyLiteral);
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
          window.webkit.messageHandlers.\(handlerName).postMessage(JSON.stringify({ type: "linkex-auth", raw: raw }));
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
    """
  }

  /// 文字列を JS の文字列リテラル（ダブルクォート付き）にする。
  private static func jsStringLiteral(_ value: String) -> String {
    if let data = try? JSONEncoder().encode(value),
       let encoded = String(data: data, encoding: .utf8) {
      return encoded
    }
    return "\"\""
  }
}
