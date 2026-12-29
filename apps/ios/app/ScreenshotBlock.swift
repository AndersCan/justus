import UIKit

/// Keeps a layer out of screenshots and recordings by lending it to the canvas of a secure text field
/// for the moment the field turns secure. The layer keeps the mark after it is given back.
///
/// The canvas is private to UIKit. An iOS version without it blocks nothing, and the app goes on as before.
@MainActor
enum ScreenshotBlock {
  private static let field = UITextField()

  /// Nil when this iOS version has none. A nil is not cached.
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

  /// Whether the layer is blocked now.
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
    return blocked
  }
}
