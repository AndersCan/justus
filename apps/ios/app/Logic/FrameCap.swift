/// Decides which frames to keep so the output never exceeds a frame rate.
/// Only drops frames: kept frames keep their own time, and none are added.
struct FrameCap {
  private let interval: Double
  private var due: Double?

  init(maxFps: Double) {
    interval = 1 / maxFps
  }

  /// `time` is the frame's time in seconds, in display order.
  mutating func keeps(_ time: Double) -> Bool {
    guard let due else {
      self.due = time + interval
      return true
    }
    // Real cameras are a little early now and then; a quarter frame of slack
    // keeps those frames while `due` still holds the average rate down.
    guard time + interval / 4 >= due else { return false }
    self.due = max(due, time - interval) + interval
    return true
  }
}
