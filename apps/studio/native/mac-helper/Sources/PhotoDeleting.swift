import Foundation
import Photos

// Deletes photos and videos from the library. macOS asks the person about
// every call in a dialog of its own, which names this program by its signing
// identifier (electron-builder/mac-sign.ts) and says how many photos. What
// they agree to goes to Recently Deleted in Photos. The dialog outlives this
// process: agreeing to one whose helper was stopped still deletes.

/// What a photo that can't be deleted is, or nil for one that can.
func keptReason(_ asset: PHAsset) -> String? {
  if asset.canPerform(.delete) { return nil }
  if asset.sourceType.contains(.typeCloudShared) { return "in a shared album" }
  if asset.sourceType.contains(.typeiTunesSynced) { return "synced from a computer" }
  return "a photo Photos keeps"
}

/// The ids of `ids` still in the library.
func present(_ ids: [String]) -> Set<String> {
  var have = Set<String>()
  PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil).enumerateObjects { asset, _, _ in
    have.insert(asset.localIdentifier)
  }
  return have
}

/// Deletes the photos `--ids` names, once the person agrees. Answers what is
/// gone by looking again afterwards: `deleted`, `kept` with why each can't
/// be deleted, `missing` for an id that was in no photo, and whether the
/// person `declined`.
func deletePhotosAnswer() async -> [String: Any] {
  guard let ids = idList(given["ids"]), !ids.isEmpty else {
    fail("delete-photos needs --ids <id,id>.")
  }
  var deletable: [PHAsset] = []
  var kept: [[String: Any]] = []
  PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil).enumerateObjects { asset, _, _ in
    if let why = keptReason(asset) {
      kept.append(["id": asset.localIdentifier, "why": why])
    } else {
      deletable.append(asset)
    }
  }
  let asked = deletable.map(\.localIdentifier)
  let missing = Set(ids).subtracting(asked).subtracting(kept.compactMap { $0["id"] as? String })
  var declined = false
  if !deletable.isEmpty {
    do {
      let photos = deletable as NSArray
      try await PHPhotoLibrary.shared().performChanges {
        PHAssetChangeRequest.deleteAssets(photos)
      }
    } catch let error as PHPhotosError where error.code == .userCancelled {
      declined = true
    } catch {
      let left = present(asked).count
      fail(
        "Could not delete them: \(error.localizedDescription) \(asked.count - left) of \(asked.count) were deleted."
      )
    }
  }
  let left = present(asked)
  return [
    "declined": declined, "deleted": asked.filter { !left.contains($0) }, "kept": kept,
    "missing": missing.sorted(),
  ]
}
