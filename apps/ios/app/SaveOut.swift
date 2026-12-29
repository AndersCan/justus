import Photos

/// Adds the files that Photos takes: all of those, or none when one fails. Answers with how many. Photos copies each
/// file as it is, so its bytes stay the same. Asks the person for leave to add the first time, and never for leave to
/// look.
func saveToPhotos(_ files: [URL]) async throws -> Int {
  // Before asking: there is no use in a yes for files Photos does not take.
  let taken = try filesForPhotos(files)
  let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
  guard status == .authorized || status == .limited else { throw SaveFailure.notAllowed }
  try await PHPhotoLibrary.shared().performChanges {
    for file in taken {
      let options = PHAssetResourceCreationOptions()
      options.originalFilename = file.url.lastPathComponent
      options.shouldMoveFile = false
      PHAssetCreationRequest.forAsset().addResource(with: file.type, fileURL: file.url, options: options)
    }
  }
  return taken.count
}
