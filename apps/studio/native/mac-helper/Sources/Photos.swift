import AppKit
import Foundation
import Photos

// The Photos library through PhotoKit, read-only: the albums, the photos
// and videos in it, and copies of them written into a folder. macOS asks
// once, for the whole library; PhotoKit has no read-only grant, so reading
// only is this file's promise.

/// Asks once, the first time; after that answers from what the user chose.
func requirePhotosAccess() async {
  switch PHPhotoLibrary.authorizationStatus(for: .readWrite) {
  case .authorized, .limited:
    return
  case .denied, .restricted:
    fail(
      "Instrument is not allowed to use your photos. The user can allow it under System Settings, Privacy & Security, Photos.",
      2)
  default:
    let status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
    if status != .authorized && status != .limited {
      fail(
        "The user declined access to their photos. Only they can change it, under System Settings, Privacy & Security, Photos.",
        2)
    }
  }
}

/// Where the user stands on the library, by the names `access` answers with.
func photosAccessName(_ status: PHAuthorizationStatus) -> String {
  switch status {
  case .authorized, .limited: return "allowed"
  case .denied: return "denied"
  case .restricted: return "restricted"
  case .notDetermined: return "not-asked"
  @unknown default: return "unknown"
  }
}

func photosAccess(request: Bool) async -> String {
  var status = PHPhotoLibrary.authorizationStatus(for: .readWrite)
  if request && status == .notDetermined {
    status = await PHPhotoLibrary.requestAuthorization(for: .readWrite)
  }
  return photosAccessName(status)
}

/// The smart albums a person names by their name in Photos, in its order.
let smartAlbumKinds: [PHAssetCollectionSubtype] = [
  .smartAlbumFavorites, .smartAlbumRecentlyAdded, .smartAlbumScreenshots,
  .smartAlbumSelfPortraits, .smartAlbumVideos, .smartAlbumLivePhotos,
  .smartAlbumPanoramas,
]

func collections() -> [PHAssetCollection] {
  var found: [PHAssetCollection] = []
  for kind in smartAlbumKinds {
    PHAssetCollection.fetchAssetCollections(with: .smartAlbum, subtype: kind, options: nil)
      .enumerateObjects { collection, _, _ in found.append(collection) }
  }
  PHAssetCollection.fetchAssetCollections(with: .album, subtype: .any, options: nil)
    .enumerateObjects { collection, _, _ in found.append(collection) }
  return found
}

func albumsAnswer() -> [[String: Any]] {
  collections().map { collection in
    [
      "count": PHAsset.fetchAssets(in: collection, options: nil).count,
      "name": collection.localizedTitle ?? "",
      "shared": collection.assetCollectionSubtype == .albumCloudShared,
      "smart": collection.assetCollectionType == .smartAlbum,
    ] as [String: Any]
  }
}

func albumNamed(_ name: String) -> PHAssetCollection {
  let all = collections()
  guard
    let match = all.first(where: {
      ($0.localizedTitle ?? "").caseInsensitiveCompare(name) == .orderedSame
    })
  else {
    let names = all.compactMap(\.localizedTitle).joined(separator: ", ")
    fail("There is no album named \(name). There are: \(names).")
  }
  return match
}

/// Ids as `photos --ids` and `export --ids` take them: comma-separated.
func idList(_ raw: String?) -> [String]? {
  raw.map { $0.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) } }
}

/// The photos and videos the options name, newest first unless --oldest.
/// `export` takes --to as its folder, so it reads no dates.
func fetchedAssets(byDate: Bool = true) -> [PHAsset] {
  let options = PHFetchOptions()
  var predicates: [NSPredicate] = []
  if byDate, let from = given["from"] {
    predicates.append(NSPredicate(format: "creationDate >= %@", parseDate(from) as NSDate))
  }
  if byDate, let to = given["to"] {
    predicates.append(
      NSPredicate(format: "creationDate < %@", parseDate(to, endOfDay: true) as NSDate))
  }
  if given["favorites"] != nil {
    predicates.append(NSPredicate(format: "favorite == YES"))
  }
  switch given["kind"] {
  case nil: break
  case "photo": predicates.append(NSPredicate(format: "mediaType == %d", PHAssetMediaType.image.rawValue))
  case "video": predicates.append(NSPredicate(format: "mediaType == %d", PHAssetMediaType.video.rawValue))
  case let other?: fail("--kind takes photo or video, not \(other).")
  }
  if !predicates.isEmpty {
    options.predicate = NSCompoundPredicate(andPredicateWithSubpredicates: predicates)
  }
  options.sortDescriptors = [
    NSSortDescriptor(key: "creationDate", ascending: given["oldest"] != nil)
  ]
  let result: PHFetchResult<PHAsset>
  if let ids = idList(given["ids"]) {
    result = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: options)
  } else if let album = given["album"] {
    result = PHAsset.fetchAssets(in: albumNamed(album), options: options)
  } else {
    result = PHAsset.fetchAssets(with: options)
  }
  var found: [PHAsset] = []
  result.enumerateObjects { asset, _, _ in found.append(asset) }
  return found
}

/// The resource a copy is made from: the edited one where there is one,
/// which is what Photos shows, else the original.
func mainResource(_ asset: PHAsset) -> PHAssetResource? {
  let resources = PHAssetResource.assetResources(for: asset)
  let order: [PHAssetResourceType] =
    asset.mediaType == .video ? [.fullSizeVideo, .video] : [.fullSizePhoto, .photo]
  for type in order {
    if let match = resources.first(where: { $0.type == type }) { return match }
  }
  return resources.first
}

func assetAnswer(_ asset: PHAsset) -> [String: Any] {
  [
    "date": iso(asset.creationDate),
    "duration": asset.mediaType == .video ? asset.duration : NSNull(),
    "favorite": asset.isFavorite,
    "file": PHAssetResource.assetResources(for: asset).first?.originalFilename ?? NSNull(),
    "height": asset.pixelHeight,
    "id": asset.localIdentifier,
    "kind": asset.mediaType == .video ? "video" : "photo",
    "location": asset.location.map {
      ["latitude": $0.coordinate.latitude, "longitude": $0.coordinate.longitude]
    } ?? NSNull(),
    "width": asset.pixelWidth,
  ]
}

/// A name in `folder` no file has yet: `name`, else `name 2`, `name 3`.
func freeName(_ name: String, in folder: URL) -> URL {
  let stem = (name as NSString).deletingPathExtension
  let ext = (name as NSString).pathExtension
  var candidate = folder.appendingPathComponent(name)
  var n = 2
  while FileManager.default.fileExists(atPath: candidate.path) {
    candidate = folder.appendingPathComponent(
      ext.isEmpty ? "\(stem) \(n)" : "\(stem) \(n).\(ext)")
    n += 1
  }
  return candidate
}

/// The longest side a `large` copy is drawn at.
let largeSide: CGFloat = 2048

/// A JPEG at most `largeSide` on its longest side, for a photo to look at.
func writeLarge(_ asset: PHAsset, named: String, in folder: URL) async throws -> URL {
  let options = PHImageRequestOptions()
  options.deliveryMode = .highQualityFormat
  options.isNetworkAccessAllowed = true
  options.isSynchronous = false
  let image: NSImage? = await withCheckedContinuation { continuation in
    PHImageManager.default().requestImage(
      for: asset, targetSize: CGSize(width: largeSide, height: largeSide),
      contentMode: .aspectFit, options: options
    ) { image, info in
      // A degraded preview comes first when one is cached; wait for the real one.
      if (info?[PHImageResultIsDegradedKey] as? Bool) == true { return }
      continuation.resume(returning: image)
    }
  }
  guard let image, let tiff = image.tiffRepresentation,
    let bitmap = NSBitmapImageRep(data: tiff),
    let jpeg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.85])
  else {
    throw Failure(message: "Photos could not draw \(named).", code: 1)
  }
  let url = freeName((named as NSString).deletingPathExtension + ".jpg", in: folder)
  try jpeg.write(to: url)
  return url
}

/// The file itself, as Photos keeps it (HEIC, RAW, a video).
func writeOriginal(_ asset: PHAsset, in folder: URL) async throws -> URL {
  guard let resource = mainResource(asset) else {
    throw Failure(message: "\(asset.localIdentifier) has no file to copy.", code: 1)
  }
  let url = freeName(resource.originalFilename, in: folder)
  let options = PHAssetResourceRequestOptions()
  options.isNetworkAccessAllowed = true
  try await PHAssetResourceManager.default().writeData(for: resource, toFile: url, options: options)
  return url
}

func exportAnswer() async -> [[String: Any]] {
  guard let to = given["to"], let ids = idList(given["ids"]), !ids.isEmpty else {
    fail("export needs --to <folder> and --ids <id,id>.")
  }
  let folder = URL(fileURLWithPath: to, isDirectory: true)
  var isFolder: ObjCBool = false
  guard FileManager.default.fileExists(atPath: folder.path, isDirectory: &isFolder),
    isFolder.boolValue
  else { fail("\(to) is not a folder.") }
  let size = given["size"] ?? "large"
  guard size == "large" || size == "original" else {
    fail("--size takes large or original, not \(size).")
  }
  let assets = fetchedAssets(byDate: false)
  let missing = Set(ids).subtracting(assets.map(\.localIdentifier))
  if !missing.isEmpty {
    fail("No photo has the id \(missing.sorted().joined(separator: ", ")).")
  }
  var written: [[String: Any]] = []
  for asset in assets {
    do {
      let name =
        PHAssetResource.assetResources(for: asset).first?.originalFilename ?? "Photo.jpg"
      // A video is always its own file; a JPEG of one would be one frame.
      let url =
        size == "large" && asset.mediaType == .image
        ? try await writeLarge(asset, named: name, in: folder)
        : try await writeOriginal(asset, in: folder)
      written.append(["id": asset.localIdentifier, "path": url.path])
    } catch let failure as Failure {
      fail(failure.message, failure.code)
    } catch {
      fail("Could not copy \(asset.localIdentifier): \(error.localizedDescription)")
    }
  }
  return written
}
