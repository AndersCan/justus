import CoreGraphics

/// How much of the page's bottom the keyboard covers. A keyboard that is away is below the page or has no size.
/// `bar` is the one above the keys. When the app comes back, the system can leave it out of the keyboard.
func coveredHeight(of page: CGRect, by keyboard: CGRect, bar: CGRect?) -> CGFloat {
  let isOverBottom = keyboard.minY < page.maxY && keyboard.maxY >= page.maxY
  guard isOverBottom, !keyboard.isEmpty else { return 0 }
  var top = keyboard.minY
  // One that is still where the keyboard was before does not count.
  if let bar, bar.maxY >= top - 1 { top = min(top, bar.minY) }
  return page.maxY - max(top, page.minY)
}
