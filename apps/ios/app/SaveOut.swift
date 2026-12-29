import Photos

/// Adds the files to Photos: all of them, or none when one fails. Photos copies each file as it is, so its bytes
/// stay the same. Asks the person for leave to add the first time, and never for leave to look.
func saveToPhotos(_ files: [URL]) async throws {
  // Before asking: there is no use in a yes for files Photos does not take.
  let types = try savedResourceTypes(files)
  let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
  guard status == .authorized || status == .limited else { throw SaveFailure.notAllowed }
  try await PHPhotoLibrary.shared().performChanges {
    for (file, type) in zip(files, types) {
      let options = PHAssetResourceCreationOptions()
      options.originalFilename = file.lastPathComponent
      options.shouldMoveFile = false
      PHAssetCreationRequest.forAsset().addResource(with: type, fileURL: file, options: options)
    }
  }
}
