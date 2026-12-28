import Foundation

/// The pixels of an HDR layer: one byte each, rows without gaps.
struct GrayMap: Equatable {
  let width: Int
  let height: Int
  let pixels: [UInt8]

  init(width: Int, height: Int, pixels: [UInt8]) {
    self.width = width
    self.height = height
    self.pixels = pixels
  }

  init?(_ data: Data, width: Int, height: Int, bytesPerRow: Int) {
    guard width > 0, height > 0, width <= 30_000, height <= 30_000, bytesPerRow >= width,
      bytesPerRow <= 1 << 20, data.count >= bytesPerRow * (height - 1) + width
    else { return nil }
    var pixels: [UInt8] = []
    pixels.reserveCapacity(width * height)
    for row in 0..<height {
      let start = data.startIndex + row * bytesPerRow
      pixels.append(contentsOf: data[start..<start + width])
    }
    self.init(width: width, height: height, pixels: pixels)
  }

  /// JPEG rounding moves a value by a step or two, so that little says nothing.
  var isFlat: Bool {
    guard let low = pixels.min(), let high = pixels.max() else { return true }
    return high - low < 4
  }

  /// Turned the way the EXIF orientation (1 to 8) says the picture is shown.
  func upright(_ orientation: Int) -> GrayMap {
    let (right, bottom) = (width - 1, height - 1)
    let source: (Int, Int) -> (Int, Int)
    switch orientation {
    case 2: source = { x, y in (right - x, y) }
    case 3: source = { x, y in (right - x, bottom - y) }
    case 4: source = { x, y in (x, bottom - y) }
    case 5: source = { x, y in (y, x) }
    case 6: source = { x, y in (y, bottom - x) }
    case 7: source = { x, y in (right - y, bottom - x) }
    case 8: source = { x, y in (right - y, x) }
    default: return self
    }
    let onSide = orientation >= 5
    let (newWidth, newHeight) = onSide ? (height, width) : (width, height)
    var turned: [UInt8] = []
    turned.reserveCapacity(pixels.count)
    for y in 0..<newHeight {
      for x in 0..<newWidth {
        let (fromX, fromY) = source(x, y)
        turned.append(pixels[fromY * width + fromX])
      }
    }
    return GrayMap(width: newWidth, height: newHeight, pixels: turned)
  }

  func replaced(by table: [UInt8]) -> GrayMap {
    GrayMap(width: width, height: height, pixels: pixels.map { table[Int($0)] })
  }
}
