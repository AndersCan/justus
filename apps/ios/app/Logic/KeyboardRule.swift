import CoreGraphics

/// How much of the page's bottom the keyboard covers. A keyboard that is away is below the page or has no size.
func coveredHeight(of page: CGRect, by keyboard: CGRect) -> CGFloat {
  let isOverBottom = keyboard.minY < page.maxY && keyboard.maxY >= page.maxY
  guard isOverBottom, !keyboard.isEmpty else { return 0 }
  return page.maxY - max(keyboard.minY, page.minY)
}
