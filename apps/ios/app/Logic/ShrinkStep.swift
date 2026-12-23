/// What a phone does with a call to shrink a video.
enum ShrinkStep {
  case start, takeUp, refuse
}

/// The page asks again for the video being shrunk when it lost its connection, and with it the answer.
func shrinkStep(id: String, runningId: String?) -> ShrinkStep {
  guard let runningId else { return .start }
  return id == runningId ? .takeUp : .refuse
}
