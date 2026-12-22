/// Turns a stream of fractions into whole, rising percents, at most four a second.
struct PercentSteps {
  private var last = -1
  private var lastTime = -Double.infinity

  /// The percent to report now, or nil when there is nothing new to say.
  mutating func next(fraction: Double, at time: Double) -> Int? {
    guard fraction.isFinite else { return nil }
    let percent = Int(min(max(fraction, 0), 1) * 100)
    guard percent > last, time - lastTime >= 0.25 else { return nil }
    last = percent
    lastTime = time
    return percent
  }
}
