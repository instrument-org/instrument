import AppKit
import Foundation
import Photos

// Photos of the library as pictures for the screen, sent back rather than
// written anywhere. Each is a line of JSON, then the picture itself where the
// line gives its `bytes`: a JPEG. They come in the order they are drawn.

/// The longest side a picture may be asked for.
let mostPictureSide = 4096

func jpegData(_ image: CGImage) -> Data? {
  NSBitmapImageRep(cgImage: image).representation(
    using: .jpeg, properties: [.compressionFactor: 0.85])
}

/// Answers the photos `--ids` names, each `here`, `missing` for an id in no
/// photo, or `undrawn` for one with no picture of it on this Mac. With
/// `--download` a photo only in iCloud is downloaded at that size. Never asks
/// for the library: a picture on screen is no moment for macOS's prompt.
func sendPhotoPictures() async {
  switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
  case .authorized, .limited: break
  default: fail("Instrument is not allowed to use your photos.", 2)
  }
  guard let ids = idList(given["ids"]), !ids.isEmpty else {
    fail("photo-pictures needs --ids <id,id>.")
  }
  guard let longest = given["longest"].flatMap(Int.init), (1...mostPictureSide).contains(longest)
  else { fail("photo-pictures needs --longest, up to \(mostPictureSide).") }
  let download = given["download"] != nil
  func send(_ id: String, _ status: String, _ picture: Data? = nil) {
    var line: [String: Any] = ["id": id, "status": status]
    line["bytes"] = picture?.count
    emit(line)
    if let picture { answerOutput.write(picture) }
  }
  var assets: [PHAsset] = []
  PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil).enumerateObjects { asset, _, _ in
    assets.append(asset)
  }
  for id in Set(ids).subtracting(assets.map(\.localIdentifier)) { send(id, "missing") }
  await withTaskGroup(of: (String, Data?).self) { group in
    var left = assets.makeIterator()
    func start() {
      guard let asset = left.next() else { return }
      group.addTask {
        let image = await pictureHere(asset, longest: longest, download: download)
        return (asset.localIdentifier, image.flatMap(jpegData))
      }
    }
    for _ in 0..<judgedAtOnce { start() }
    for await (id, picture) in group {
      send(id, picture == nil ? "undrawn" : "here", picture)
      start()
    }
  }
}
