/// Notices work that stands still. It counts looks rather than time, so the time an app spends
/// suspended does not count.
struct StallCount {
  private let limit: Int
  private var last: Int64?
  private var idle = 0

  /// `limit` is how many looks in a row may find the same amount of work.
  init(limit: Int) {
    self.limit = limit
  }

  /// Takes the amount of work done so far, and says whether the work has stood still for too long.
  mutating func isStalled(at done: Int64) -> Bool {
    idle = done == last ? idle + 1 : 0
    last = done
    return idle >= limit
  }
}
