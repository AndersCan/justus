import UIKit

/// Keeps a layer out of screenshots and recordings by lending it to the canvas of a secure text field
/// for the moment the field turns secure. The layer keeps the mark after it is given back.
///
/// The canvas is private to UIKit. An iOS version without it blocks nothing, and the app goes on as before.
/// Nothing private is touched until a layer has to be blocked.
@MainActor
final class ScreenshotBlock {
  static let shared = ScreenshotBlock()

  /// Made for the first layer that has to be blocked.
  private(set) var field: UITextField?
  /// The layers that are blocked now. A new web view has a new layer, which is not.
  private let blockedLayers = NSHashTable<CALayer>.weakObjects()

  /// Whether the layer is blocked now. A layer that already is as asked is left alone.
  func set(_ layer: CALayer, blocked: Bool) -> Bool {
    let isBlocked = blockedLayers.contains(layer)
    guard blocked != isBlocked, let target = self.canvas() else { return isBlocked }
    mark(layer, through: target, blocked: blocked)
    if blocked {
      blockedLayers.add(layer)
    } else {
      blockedLayers.remove(layer)
    }
    return blocked
  }

  /// The canvas of the field. Nil when this iOS version has none, or has one that takes no other layer.
  func canvas() -> UIView? {
    let field = self.field ?? UITextField(frame: CGRect(x: 0, y: 0, width: 200, height: 40))
    self.field = field
    if let found = Self.findCanvas(in: field) { return found }
    field.layoutIfNeeded()
    return Self.findCanvas(in: field)
  }

  private static func findCanvas(in field: UITextField) -> UIView? {
    field.subviews.first {
      String(describing: type(of: $0)).contains("TextLayoutCanvasView") && takesLayer($0)
    }
  }

  /// Whether `setValue(_:forKey: "layer")` finds a setter or the variable. Without either it throws an
  /// Objective-C exception, which Swift can't catch.
  private static func takesLayer(_ view: UIView) -> Bool {
    let setters = ["setLayer:", "_setLayer:"]
    if setters.contains(where: { view.responds(to: NSSelectorFromString($0)) }) { return true }
    let kind = type(of: view)
    return kind.accessInstanceVariablesDirectly && class_getInstanceVariable(kind, "_layer") != nil
  }

  private func mark(_ layer: CALayer, through canvas: UIView, blocked: Bool) {
    let previous = canvas.layer
    let delegate = layer.delegate
    canvas.setValue(layer, forKey: "layer")
    field?.isSecureTextEntry = !blocked
    field?.isSecureTextEntry = blocked
    canvas.setValue(previous, forKey: "layer")
    if (layer.delegate as AnyObject?) !== (delegate as AnyObject?) {
      layer.delegate = delegate
    }
  }
}
