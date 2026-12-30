import BareHost
import Foundation
import UIKit

/// justus.share host handlers: open the system share sheet and answer once it
/// is on screen. Closing the sheet is not reported. `share.save_files` adds
/// files to Photos instead, and answers once they are there.
/// `share.block_screenshots` keeps the page out of screenshots and recordings.
func registerShareHostPlugins(
  _ registry: HostPluginRegistry, cache: URL, webView: @escaping @MainActor () -> UIView?
) {
  registry.register(pluginId: "justus.share", event: "share.block_screenshots") { args, _, respond in
    Task { @MainActor in
      let wanted = args?["isBlocked"] as? Bool ?? false
      let layer = webView()?.layer
      respond(.ok(["isBlocked": layer.map { ScreenshotBlock.shared.set($0, blocked: wanted) } ?? false]))
    }
  }
  registry.register(pluginId: "justus.share", event: "share.send") { args, _, respond in
    Task { @MainActor in
      guard let text = args?["text"] as? String, !text.isEmpty else {
        respond(.fail(code: ErrorCodes.hostError, message: "Missing text"))
        return
      }
      showShareSheet(with: [text], respond: respond)
    }
  }
  registry.register(pluginId: "justus.share", event: "share.send_logs") { args, _, respond in
    Task { @MainActor in
      guard let name = args?["name"] as? String, let file = savedLogs(named: name, in: cache) else {
        respond(.fail(code: ErrorCodes.hostError, message: "No such file"))
        return
      }
      showShareSheet(with: [file], respond: respond)
    }
  }
  registry.register(pluginId: "justus.share", event: "share.send_files") { args, _, respond in
    Task { @MainActor in
      let names = args?["names"] as? [String] ?? []
      guard let batch = args?["batch"] as? String,
        let files = sharedOut(batch: batch, names: names, in: cache)
      else {
        respond(.fail(code: ErrorCodes.hostError, message: "No such file"))
        return
      }
      showShareSheet(with: files, respond: respond)
    }
  }
  registry.register(pluginId: "justus.share", event: "share.save_files") { args, _, respond in
    Task { @MainActor in
      let names = args?["names"] as? [String] ?? []
      guard let batch = args?["batch"] as? String,
        let files = sharedOut(batch: batch, names: names, in: cache)
      else {
        respond(.fail(code: ErrorCodes.hostError, message: "No such file"))
        return
      }
      do {
        let saved = try await saveToPhotos(files)
        respond(.ok(["saved": saved]))
      } catch {
        let failure = SaveFailure.from(error)
        respond(.fail(code: failure.code ?? ErrorCodes.hostError, message: failure.message))
      }
    }
  }
}

@MainActor
private func showShareSheet(
  with items: [Any], respond: @escaping (HostPluginRegistry.HostInvokeOutcome) -> Void
) {
  guard let top = MediaHostPlugins.topViewController() else {
    respond(.fail(code: ErrorCodes.hostError, message: "No view controller to present from"))
    return
  }
  let sheet = UIActivityViewController(activityItems: items, applicationActivities: nil)
  // iPad presents the sheet as a popover and crashes without an anchor.
  if let popover = sheet.popoverPresentationController {
    popover.sourceView = top.view
    popover.sourceRect = CGRect(x: top.view.bounds.midX, y: top.view.bounds.midY, width: 0, height: 0)
    popover.permittedArrowDirections = []
  }
  top.present(sheet, animated: true) { respond(.ok(["shown": true])) }
}
