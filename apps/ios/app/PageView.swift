import WebKit

/// The page. To an iPhone's web view the keyboard lies over the page, which it then scrolls about to show the
/// field, also from under an open sheet. This one keeps the page still and counts the keyboard, with the bar above its keys,
/// as bottom safe area: `env(safe-area-inset-bottom)` tells the page how much of it is covered.
final class PageView: WKWebView {
  private var covered: CGFloat = 0

  override init(frame: CGRect, configuration: WKWebViewConfiguration) {
    super.init(frame: frame, configuration: configuration)
    let center = NotificationCenter.default
    // WORKAROUND(#2107): the web view would make room for the keyboard as well and scroll the page, and has no setting
    // against it.
    for name in [
      UIResponder.keyboardWillShowNotification, UIResponder.keyboardWillHideNotification,
      UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification,
    ] {
      center.removeObserver(self, name: name, object: nil)
    }
    // The first comes in time for the animation; back from another app it can miss the bar, which comes later.
    for name in [
      UIResponder.keyboardWillChangeFrameNotification, UIResponder.keyboardDidChangeFrameNotification,
      UIResponder.keyboardDidShowNotification,
    ] {
      center.addObserver(self, selector: #selector(keyboardMoves), name: name, object: nil)
    }
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { fatalError("made in code only") }

  override var safeAreaInsets: UIEdgeInsets {
    var insets = super.safeAreaInsets
    insets.bottom = max(insets.bottom, covered)
    return insets
  }

  @objc private func keyboardMoves(_ notification: Notification) {
    guard let screen = window?.screen.coordinateSpace,
      let end = notification.userInfo?[UIResponder.keyboardFrameEndUserInfoKey] as? CGRect
    else { return }
    var bar: CGRect?
    if let view = inputAccessoryView, view.window != nil {
      bar = convert(view.convert(view.bounds, to: screen), from: screen)
    }
    let height = coveredHeight(of: bounds, by: convert(end, from: screen), bar: bar)
    guard height != covered else { return }
    covered = height
    safeAreaInsetsDidChange()
  }
}
