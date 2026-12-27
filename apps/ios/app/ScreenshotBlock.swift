import SwiftUI
import UIKit
import WebKit

/// Blocks screenshots of a layer by lending it to a secure text field's canvas.
@MainActor
enum ScreenshotBlock {
  private static let field = UITextField()

  /// The field's private canvas; nil when this iOS version has none. A nil is not cached.
  private static var canvas: UIView? {
    if let found = findCanvas() { return found }
    field.frame = CGRect(x: 0, y: 0, width: 200, height: 40)
    field.layoutIfNeeded()
    return findCanvas()
  }

  private static func findCanvas() -> UIView? {
    field.subviews.first {
      String(describing: type(of: $0)).contains("TextLayoutCanvasView")
    }
  }

  static var canvasFound: Bool { canvas != nil }

  static var fieldTree: [String] { field.subviews.map { String(describing: type(of: $0)) } }

  static func set(_ layer: CALayer, blocked: Bool) -> Bool {
    guard let canvas else { return false }
    let previous = canvas.layer
    let delegate = layer.delegate
    canvas.setValue(layer, forKey: "layer")
    field.isSecureTextEntry = !blocked
    field.isSecureTextEntry = blocked
    canvas.setValue(previous, forKey: "layer")
    if (layer.delegate as AnyObject?) !== (delegate as AnyObject?) {
      layer.delegate = delegate
    }
    return true
  }
}

/// Receives "web", "window" or "off" from the page and replies with the outcome.
@MainActor
final class ScreenshotTestHandler: NSObject, WKScriptMessageHandlerWithReply {
  weak var webView: WKWebView?

  func userContentController(
    _ userContentController: WKUserContentController,
    didReceive message: WKScriptMessage,
    replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void
  ) {
    let mode = message.body as? String ?? ""
    replyHandler(Self.apply(mode, webView: webView), nil)
  }

  /// Unblocks the web view and its window, then blocks the layer that `mode` names.
  static func apply(_ mode: String, webView: WKWebView?) -> String {
    guard let webView else { return "not available" }
    let window = webView.window
    _ = ScreenshotBlock.set(webView.layer, blocked: false)
    if let window { _ = ScreenshotBlock.set(window.layer, blocked: false) }
    let target: CALayer?
    switch mode {
    case "off": return "off"
    case "web": target = webView.layer
    case "window": target = window?.layer
    default: return "not available"
    }
    guard let target else { return "not available" }
    return ScreenshotBlock.set(target, blocked: true) ? "blocked" : "not available"
  }
}

#if DEBUG
/// Simulator-only probe: a magenta page or view with one block per launch mode.
struct ScreenshotProbe: UIViewRepresentable {
  let mode: String

  private static let html = """
    <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><style>
    html,body{margin:0;height:100%;background:#ff00ff}
    img{display:block;width:200px;height:200px;margin:40px auto}
    .moving{width:120px;height:120px;margin:0 auto;background:#0000ff;will-change:transform}
    </style></head><body>
    <img src="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='200' height='200'%3E%3Crect width='200' height='200' fill='%2300ff00'/%3E%3C/svg%3E">
    <div class="moving"></div>
    </body></html>
    """

  func makeUIView(context: Context) -> UIView {
    let view: UIView
    if mode == "native" {
      let plain = UIView()
      plain.backgroundColor = .magenta
      view = plain
    } else {
      let web = WKWebView(frame: .zero, configuration: WKWebViewConfiguration())
      web.loadHTMLString(Self.html, baseURL: nil)
      view = web
    }
    let mode = mode
    Task {
      try? await Task.sleep(nanoseconds: 2_000_000_000)
      Self.run(mode, on: view)
    }
    return view
  }

  func updateUIView(_ uiView: UIView, context: Context) {}

  @MainActor
  private static func run(_ mode: String, on view: UIView) {
    note("\(mode) canvas: \(ScreenshotBlock.canvasFound ? "found" : "missing") in \(ScreenshotBlock.fieldTree)")
    if mode == "native" {
      log(mode, ScreenshotBlock.set(view.layer, blocked: true))
      return
    }
    guard let web = view as? WKWebView else { return }
    switch mode {
    case "web-restored":
      log(mode, ScreenshotBlock.set(web.layer, blocked: true))
      Task {
        try? await Task.sleep(nanoseconds: 1_000_000_000)
        _ = ScreenshotBlock.set(web.layer, blocked: false)
      }
    case "web-twice":
      log(mode, ScreenshotBlock.set(web.layer, blocked: true))
      log(mode, ScreenshotBlock.set(web.layer, blocked: true))
    default:
      note("\(mode): \(ScreenshotTestHandler.apply(mode, webView: web))")
    }
  }

  private static func log(_ mode: String, _ result: Bool) {
    note("\(mode): \(result)")
  }

  /// Adds a line to Documents/probe.txt, which the workflow copies out.
  private static func note(_ line: String) {
    let file = URL.documentsDirectory.appending(path: "probe.txt")
    let before = (try? String(contentsOf: file, encoding: .utf8)) ?? ""
    try? (before + line + "\n").write(to: file, atomically: true, encoding: .utf8)
  }
}
#endif
