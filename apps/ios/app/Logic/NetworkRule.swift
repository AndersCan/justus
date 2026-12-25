import Foundation

/// Remembers the value the page was last told, so only a real change is sent.
struct TellRule {
  private(set) var last: Bool?

  /// The page was just answered with `value`, so it knows that value now.
  mutating func answered(_ value: Bool) {
    last = value
  }

  /// The network is now `value`. True when the page must be told.
  mutating func changed(_ value: Bool) -> Bool {
    if value == last { return false }
    last = value
    return true
  }
}

/// One path reading. Only a satisfied path says anything (nil otherwise: keep the last value).
/// Paying by use is `isExpensive`, not `isConstrained`.
func mobileDataReading(satisfied: Bool, expensive: Bool) -> Bool? {
  satisfied ? expensive : nil
}

/// What `network.read` answers before any reading: true, the careful side.
func mobileDataAnswer(reading: Bool?) -> Bool {
  reading ?? true
}
