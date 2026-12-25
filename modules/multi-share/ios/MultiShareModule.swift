import ExpoModulesCore
import UIKit

/// 複数のローカルファイル URL を1回の UIActivityViewController（共有シート）で共有するモジュール。
/// expo-sharing の shareAsync は1件しか渡せないため、一括共有用に追加した。
public final class MultiShareModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MultiShare")

    Function("isAvailable") { () -> Bool in
      return true
    }

    AsyncFunction("shareMultipleFiles") { (uris: [String], promise: Promise) in
      let fileURLs = uris.compactMap { Self.resolveFileURL($0) }
      let skippedCount = uris.count - fileURLs.count

      guard !fileURLs.isEmpty else {
        promise.reject("ERR_MULTI_SHARE_NO_FILES", "共有できるファイルが見つかりませんでした。")
        return
      }

      guard let presenter = self.appContext?.utilities?.currentViewController() else {
        promise.reject("ERR_MULTI_SHARE_NO_VIEW_CONTROLLER", "共有シートを表示する画面が見つかりませんでした。")
        return
      }

      let activityController = UIActivityViewController(activityItems: fileURLs, applicationActivities: nil)
      let resolver = ShareResultResolver(
        promise: promise,
        sharedCount: fileURLs.count,
        skippedCount: skippedCount
      )

      // completionWithItemsHandler はシートが閉じたときに呼ばれる。
      // 完了・キャンセル・エラーのどの場合も、必ず1回だけ Promise を解決する。
      activityController.completionWithItemsHandler = { _, completed, _, error in
        DispatchQueue.main.async {
          if let error {
            resolver.reject(error)
            return
          }
          resolver.resolve(completed: completed)
        }
      }

      // iPad や通常幅のウィンドウではポップオーバー表示になり、anchor が無いとクラッシュする。
      // 画面中央下を anchor にして矢印なしのフォールバックを設定する。
      if let popover = activityController.popoverPresentationController {
        popover.sourceView = presenter.view
        popover.sourceRect = CGRect(
          x: presenter.view.bounds.midX,
          y: presenter.view.bounds.maxY,
          width: 0,
          height: 0
        )
        popover.permittedArrowDirections = []
      }

      presenter.present(activityController, animated: true)
    }
    .runOnQueue(.main)
  }

  /// `file://` の URL 文字列（またはパス文字列）を、実在する通常ファイルの URL に変換する。
  /// 存在しない・ディレクトリ・不正な値は nil を返して共有対象から除外する。
  private static func resolveFileURL(_ raw: String) -> URL? {
    let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !trimmed.isEmpty else {
      return nil
    }

    let url: URL
    if trimmed.lowercased().hasPrefix("file://") {
      guard let parsed = URL(string: trimmed) else {
        return nil
      }
      url = parsed
    } else {
      url = URL(fileURLWithPath: trimmed)
    }

    guard url.isFileURL else {
      return nil
    }

    var isDirectory: ObjCBool = false
    guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isDirectory), !isDirectory.boolValue else {
      return nil
    }

    return url
  }
}

/// completionWithItemsHandler が複数回呼ばれても Promise を1回だけ解決するためのガード。
/// 呼び出しは main queue 上だけで行う。
private final class ShareResultResolver {
  private let promise: Promise
  private let sharedCount: Int
  private let skippedCount: Int
  private var didResolve = false

  init(promise: Promise, sharedCount: Int, skippedCount: Int) {
    self.promise = promise
    self.sharedCount = sharedCount
    self.skippedCount = skippedCount
  }

  func resolve(completed: Bool) {
    guard !didResolve else {
      return
    }
    didResolve = true
    promise.resolve([
      "completed": completed,
      "sharedCount": sharedCount,
      "skippedCount": skippedCount
    ])
  }

  func reject(_ error: Error) {
    guard !didResolve else {
      return
    }
    didResolve = true
    promise.reject(error)
  }
}
