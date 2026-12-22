import XCTest

final class FrameCapTests: XCTestCase {
  /// Frame times for a clip at `fps`, `seconds` long, in display order.
  private func frames(fps: Double, seconds: Double) -> [Double] {
    let count = Int((fps * seconds).rounded())
    return (0..<count).map { Double($0) / fps }
  }

  /// The frame times a cap at `maxFps` keeps out of `times`.
  private func kept(maxFps: Double, _ times: [Double]) -> [Double] {
    var cap = FrameCap(maxFps: maxFps)
    return times.filter { cap.keeps($0) }
  }

  func testSlowerClipKeepsEveryFrame() {
    XCTAssertEqual(kept(maxFps: 30, frames(fps: 24, seconds: 10)).count, 240)
  }

  func testNtscRateKeepsEveryFrame() {
    XCTAssertEqual(kept(maxFps: 30, frames(fps: 29.97, seconds: 10)).count, 300)
  }

  func testJitterAroundTheRateKeepsEveryFrame() {
    let times = (0..<300).map { (index: Int) -> Double in
      let drift: Double = index % 2 == 0 ? 0.003 : -0.003
      return Double(index) / 30 + drift
    }
    XCTAssertEqual(kept(maxFps: 30, times).count, 300)
  }

  func testSixtyFpsKeepsExactlyHalf() {
    XCTAssertEqual(kept(maxFps: 30, frames(fps: 60, seconds: 10)).count, 300)
  }

  func testFiftyFpsStaysNearTheCap() {
    let count = kept(maxFps: 30, frames(fps: 50, seconds: 10)).count
    XCTAssertLessThanOrEqual(count, Int(30 * 10 * 1.02) + 1)
    XCTAssertGreaterThanOrEqual(count, 285)
  }

  func testTwoHundredFortyFpsStaysNearTheCap() {
    let count = kept(maxFps: 30, frames(fps: 240, seconds: 10)).count
    XCTAssertLessThanOrEqual(count, Int(30 * 10 * 1.02) + 1)
    XCTAssertGreaterThanOrEqual(count, 285)
  }

  func testOneSecondGapDoesNotBurst() {
    let times = frames(fps: 60, seconds: 10).filter { $0 < 3 || $0 >= 4 }
    let out = kept(maxFps: 30, times)
    XCTAssertLessThanOrEqual(out.count, Int(30 * 10 * 1.02) + 1)
    XCTAssertLessThanOrEqual(out.filter { $0 >= 4 && $0 < 5 }.count, 31)
  }
}
