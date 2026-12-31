import AppKit
import Foundation
import Photos
import UniformTypeIdentifiers

// The Photos library through PhotoKit: the albums, the photos and videos in
// it, copies of them written into a folder, files brought in, albums made
// and filled, and favorites marked. macOS asks once, for the whole library.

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
      "id": collection.localIdentifier,
      // Photos has no address that opens one album.
      "link": NSNull(),
      "name": collection.localizedTitle ?? "",
      "shared": collection.assetCollectionSubtype == .albumCloudShared,
      "smart": collection.assetCollectionType == .smartAlbum,
    ] as [String: Any]
  }
}

/// The album `named` names, by its id or else its name; two albums of that
/// name are told apart by their ids.
func albumNamed(_ named: String) -> PHAssetCollection {
  let all = collections()
  if let match = all.first(where: { $0.localIdentifier == named }) { return match }
  let matches = all.filter {
    ($0.localizedTitle ?? "").caseInsensitiveCompare(named) == .orderedSame
  }
  if matches.count > 1 {
    let ids = matches.map(\.localIdentifier).joined(separator: ", ")
    fail("More than one album is named \(named); name one by its id: \(ids).")
  }
  guard let match = matches.first else {
    let names = all.compactMap(\.localizedTitle).joined(separator: ", ")
    fail("There is no album named \(named). There are: \(names).")
  }
  return match
}

/// The album `named` names, which has to take `operation`: one of the
/// person's own, not a smart or shared one.
func editableAlbum(_ named: String, for operation: PHCollectionEditOperation) -> PHAssetCollection {
  let album = albumNamed(named)
  guard album.assetCollectionType == .album, album.canPerform(operation) else {
    let title = album.localizedTitle ?? named
    if album.assetCollectionSubtype == .smartAlbumFavorites {
      fail("Favorites fills itself from favorites; mark photos as favorites instead.")
    }
    fail("\(title) fills itself or is shared, so its photos can't be changed; use one of the person's own albums.")
  }
  return album
}

/// Ids as `photos --ids` and `export --ids` take them: comma-separated.
func idList(_ raw: String?) -> [String]? {
  raw.map { $0.split(separator: ",").map { $0.trimmingCharacters(in: .whitespaces) } }
}

/// The caption, keywords and file name the person gave a photo, which
/// PhotoKit answers from macOS 27; nil before it, or in a helper built with
/// an SDK older than 27's.
func searchableText(_ asset: PHAsset) -> (caption: String?, keywords: [String], file: String?)? {
  #if compiler(>=6.4)
    if #available(macOS 27, *) {
      let extended = asset.extendedMetadata
      return (extended.caption, extended.keywords, extended.originalFilename)
    }
  #endif
  return nil
}

/// A resource's file name, by the name PhotoKit gives it on this macOS.
func fileName(_ resource: PHAssetResource) -> String? {
  #if compiler(>=6.4)
    if #available(macOS 27, *) { return resource.filename }
  #endif
  return resource.originalFilename
}

/// The photos and videos the options name, newest first unless --oldest,
/// at most --limit of them. With --ids and --album both, those of the ids
/// that are in the album. `export` takes --to as its folder, so it reads no
/// dates.
func fetchedAssets(byDate: Bool = true) -> [PHAsset] {
  let options = PHFetchOptions()
  let words = given["words"]
  if words != nil {
    var prefetched = false
    #if compiler(>=6.4)
      if #available(macOS 27, *) {
        options.prefetchAssetExtendedMetadata = true
        prefetched = true
      }
    #endif
    if !prefetched {
      fail("Matching captions and keywords takes macOS 27 or later; use search instead.")
    }
  }
  let most: Int? = given["limit"].map { raw in
    guard let limit = Int(raw), limit > 0 else { fail("--limit takes a positive number.") }
    return limit
  }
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
  var inAlbum: Set<String>?
  if let ids = idList(given["ids"]) {
    result = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: options)
    if let album = given["album"] {
      var members = Set<String>()
      PHAsset.fetchAssets(in: albumNamed(album), options: nil).enumerateObjects { asset, _, _ in
        members.insert(asset.localIdentifier)
      }
      inAlbum = members
    }
  } else if let album = given["album"] {
    result = PHAsset.fetchAssets(in: albumNamed(album), options: options)
  } else {
    result = PHAsset.fetchAssets(with: options)
  }
  var found: [PHAsset] = []
  result.enumerateObjects { asset, _, stop in
    if let inAlbum, !inAlbum.contains(asset.localIdentifier) { return }
    if let words {
      guard let text = searchableText(asset),
        matches(words, [text.caption, text.file] + text.keywords)
      else { return }
    }
    found.append(asset)
    if let most, found.count >= most { stop.pointee = true }
  }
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

/// The photo or video as it was taken, whose file name is the one the
/// person knows: an edit's render is always named FullSizeRender.
func originalResource(_ asset: PHAsset) -> PHAssetResource? {
  let resources = PHAssetResource.assetResources(for: asset)
  let type: PHAssetResourceType = asset.mediaType == .video ? .video : .photo
  return resources.first(where: { $0.type == type }) ?? resources.first
}

/// The name a copy of `asset` goes by: the original's, with `copied`'s
/// extension where the file copied is another kind.
func copyName(_ asset: PHAsset, of copied: PHAssetResource) -> String? {
  guard let name = originalResource(asset).flatMap(fileName) else { return fileName(copied) }
  let ext = (fileName(copied).map { $0 as NSString })?.pathExtension ?? ""
  guard !ext.isEmpty, ext.caseInsensitiveCompare((name as NSString).pathExtension) != .orderedSame
  else { return name }
  return ((name as NSString).deletingPathExtension as NSString).appendingPathExtension(ext) ?? name
}

func assetAnswer(_ asset: PHAsset) -> [String: Any] {
  let text = searchableText(asset)
  return [
    "caption": text?.caption.flatMap { $0.isEmpty ? nil : $0 } ?? NSNull(),
    "date": iso(asset.creationDate),
    "duration": asset.mediaType == .video ? asset.duration : NSNull(),
    "favorite": asset.isFavorite,
    "file": originalResource(asset).flatMap(fileName) ?? NSNull(),
    "height": asset.pixelHeight,
    "id": asset.localIdentifier,
    "keywords": text?.keywords ?? [],
    "kind": asset.mediaType == .video ? "video" : "photo",
    // Photos has no address that opens one photo.
    "link": NSNull(),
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

/// The longest side a copy that isn't the original is drawn at, by its size.
let copySides: [String: CGFloat] = ["small": 1024, "large": 2048]

/// How long a copy may go without word from PhotoKit before it is given up
/// on: a stalled iCloud download never calls back at all.
let stallSeconds: TimeInterval = 300

/// One PhotoKit request's answer, which the first of its own answer and a
/// stall settles; a stall cancels the request.
final class Pending<T>: @unchecked Sendable {
  private let lock = NSLock()
  private var continuation: CheckedContinuation<T, Error>?
  private var lastHeard = Date()

  init(_ continuation: CheckedContinuation<T, Error>) {
    self.continuation = continuation
  }

  /// PhotoKit reported progress.
  func heard() {
    lock.withLock { lastHeard = Date() }
  }

  /// Settles the answer; anything after the first is dropped.
  func finish(_ result: Result<T, Error>) {
    let waiting = lock.withLock { () -> CheckedContinuation<T, Error>? in
      defer { continuation = nil }
      return continuation
    }
    waiting?.resume(with: result)
  }

  /// Fails with `stalled` and runs `cancel` once `stallSeconds` pass with no
  /// progress, unless the answer came first.
  func watch(after wait: TimeInterval = stallSeconds, cancel: @escaping () -> Void, stalled: Failure) {
    DispatchQueue.global().asyncAfter(deadline: .now() + wait) { [self] in
      let (open, quiet) = lock.withLock { (continuation != nil, Date().timeIntervalSince(lastHeard)) }
      guard open else { return }
      if quiet < stallSeconds {
        watch(after: stallSeconds - quiet, cancel: cancel, stalled: stalled)
        return
      }
      cancel()
      finish(.failure(stalled))
    }
  }
}

/// Runs the request `start` makes, given what to call on progress and on its
/// answer, and answering how to cancel it; given up on as `stalled`.
func photoKitRequest<T>(
  stalled: Failure,
  _ start: (_ heard: @escaping () -> Void, _ finish: @escaping (Result<T, Error>) -> Void) -> () -> Void
) async throws -> T {
  try await withCheckedThrowingContinuation { continuation in
    let pending = Pending(continuation)
    let cancel = start(pending.heard, pending.finish)
    pending.watch(cancel: cancel, stalled: stalled)
  }
}

/// The failure for a photo whose download stopped moving.
func stalledFailure(_ named: String) -> Failure {
  Failure(
    message:
      "Photos stopped sending \(named): nothing arrived for \(Int(stallSeconds / 60)) minutes. It may still be downloading from iCloud; try again later.",
    code: 1)
}

/// A JPEG at most `longest` on its longest side, for a photo to look at.
func writeDrawn(_ asset: PHAsset, longest: CGFloat, named: String, in folder: URL) async throws -> URL {
  let options = PHImageRequestOptions()
  options.deliveryMode = .highQualityFormat
  options.isNetworkAccessAllowed = true
  options.isSynchronous = false
  let manager = PHImageManager.default()
  let (image, error): (NSImage?, Error?) = try await photoKitRequest(
    stalled: stalledFailure(named)
  ) { heard, finish in
    options.progressHandler = { _, _, _, _ in heard() }
    let id = manager.requestImage(
      for: asset, targetSize: CGSize(width: longest, height: longest),
      contentMode: .aspectFit, options: options
    ) { image, info in
      // A degraded preview comes first when one is cached; wait for the real one.
      if (info?[PHImageResultIsDegradedKey] as? Bool) == true {
        heard()
        return
      }
      finish(.success((image, info?[PHImageErrorKey] as? Error)))
    }
    return { manager.cancelImageRequest(id) }
  }
  guard let image, let tiff = image.tiffRepresentation,
    let bitmap = NSBitmapImageRep(data: tiff),
    let jpeg = bitmap.representation(using: .jpeg, properties: [.compressionFactor: 0.85])
  else {
    let why = error.map { ": \($0.localizedDescription)" } ?? ""
    throw Failure(message: "Photos could not draw \(named)\(why).", code: 1)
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
  let name = copyName(asset, of: resource) ?? "Photo"
  let url = freeName(name, in: folder)
  guard FileManager.default.createFile(atPath: url.path, contents: nil),
    let file = try? FileHandle(forWritingTo: url)
  else {
    throw Failure(message: "Could not write \(url.path).", code: 1)
  }
  defer { try? file.close() }
  let options = PHAssetResourceRequestOptions()
  options.isNetworkAccessAllowed = true
  let manager = PHAssetResourceManager.default()
  do {
    let _: Void = try await photoKitRequest(stalled: stalledFailure(name)) { heard, finish in
      options.progressHandler = { _ in heard() }
      let id = manager.requestData(
        for: resource, options: options,
        dataReceivedHandler: { data in
          heard()
          do { try file.write(contentsOf: data) } catch { finish(.failure(error)) }
        },
        completionHandler: { error in finish(error.map { .failure($0) } ?? .success(())) })
      return { manager.cancelDataRequest(id) }
    }
  } catch {
    try? FileManager.default.removeItem(at: url)
    throw error
  }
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
  let longest = copySides[size]
  guard longest != nil || size == "original" else {
    fail("--size takes small, large or original, not \(size).")
  }
  let assets = fetchedAssets(byDate: false)
  let missing = Set(ids).subtracting(assets.map(\.localIdentifier))
  if !missing.isEmpty {
    fail("No photo has the id \(missing.sorted().joined(separator: ", ")).")
  }
  var written: [[String: Any]] = []
  for asset in assets {
    do {
      let name = originalResource(asset).flatMap(fileName) ?? "Photo.jpg"
      // A video is always its own file; a JPEG of one would be one frame.
      let url: URL
      if let longest, asset.mediaType == .image {
        url = try await writeDrawn(asset, longest: longest, named: name, in: folder)
      } else {
        url = try await writeOriginal(asset, in: folder)
      }
      written.append(["id": asset.localIdentifier, "path": url.path])
    } catch let failure as Failure {
      fail(failure.message, failure.code)
    } catch {
      fail("Could not copy \(asset.localIdentifier): \(error.localizedDescription)")
    }
  }
  return written
}

/// What a change to the library made, filled in inside `performChanges`,
/// whose block may run on another thread.
final class Made: @unchecked Sendable {
  var ids: [String] = []
}

/// Runs `changes` on the library, failing with a sentence that names `what`.
func changeLibrary(_ what: String, _ changes: @escaping @Sendable () -> Void) async {
  do {
    try await PHPhotoLibrary.shared().performChanges(changes)
  } catch {
    fail("Could not \(what): \(error.localizedDescription)")
  }
}

/// The photos `--ids` names, every one of them found.
func assetsWithIds() -> PHFetchResult<PHAsset> {
  guard let ids = idList(given["ids"]), !ids.isEmpty else { fail("This needs --ids <id,id>.") }
  let found = PHAsset.fetchAssets(withLocalIdentifiers: ids, options: nil)
  var have = Set<String>()
  found.enumerateObjects { asset, _, _ in have.insert(asset.localIdentifier) }
  let missing = Set(ids).subtracting(have)
  if !missing.isEmpty {
    fail("No photo has the id \(missing.sorted().joined(separator: ", ")).")
  }
  return found
}

/// A new album of the person's own, at the top of their albums. A name one
/// of theirs has already is refused, so a name keeps naming one album.
func makeAlbumAnswer() async -> [String: Any] {
  guard let name = given["name"], !name.isEmpty else { fail("make-album needs --name.") }
  if let same = collections().first(where: {
    $0.assetCollectionType == .album
      && ($0.localizedTitle ?? "").caseInsensitiveCompare(name) == .orderedSame
  }) {
    fail("There is an album named \(name) already, with the id \(same.localIdentifier).")
  }
  let made = Made()
  await changeLibrary("make the album \(name)") {
    let request = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: name)
    made.ids = [request.placeholderForCreatedAssetCollection.localIdentifier]
  }
  return ["id": made.ids.first ?? "", "link": NSNull(), "name": name]
}

/// Puts the photos `--ids` names into `--album`, or takes them out of it.
/// Taking a photo out of an album leaves it in the library.
func albumChangeAnswer(adding: Bool) async -> [String: Any] {
  guard let named = given["album"], !named.isEmpty else { fail("This needs --album.") }
  let album = editableAlbum(named, for: adding ? .addContent : .removeContent)
  let assets = assetsWithIds()
  let title = album.localizedTitle ?? named
  await changeLibrary(adding ? "add to \(title)" : "take photos out of \(title)") {
    let request = PHAssetCollectionChangeRequest(for: album)
    if adding { request?.addAssets(assets) } else { request?.removeAssets(assets) }
  }
  return ["album": title, "count": assets.count, "id": album.localIdentifier]
}

/// Brings files into the library, each a photo or a video, and into
/// `--album` when one is named. `--files` takes paths one per line, since a
/// file's name may have a comma.
func importAnswer() async -> [[String: Any]] {
  guard let raw = given["files"], !raw.isEmpty else { fail("import needs --files.") }
  let files = raw.split(separator: "\n").map { URL(fileURLWithPath: String($0)) }
  let kinds: [(url: URL, type: PHAssetResourceType)] = files.map { url in
    var isFolder: ObjCBool = false
    guard FileManager.default.fileExists(atPath: url.path, isDirectory: &isFolder),
      !isFolder.boolValue
    else { fail("\(url.path) is not a file.") }
    let type = UTType(filenameExtension: url.pathExtension)
    if type?.conforms(to: .movie) == true { return (url, .video) }
    if type?.conforms(to: .image) == true { return (url, .photo) }
    fail("\(url.lastPathComponent) is not a photo or a video.")
  }
  let album = given["album"].map { editableAlbum($0, for: .addContent) }
  let made = Made()
  await changeLibrary("import into Photos") {
    let options = PHAssetResourceCreationOptions()
    options.shouldMoveFile = false
    var placeholders: [PHObjectPlaceholder] = []
    for (url, type) in kinds {
      let request = PHAssetCreationRequest.forAsset()
      request.addResource(with: type, fileURL: url, options: options)
      if let placeholder = request.placeholderForCreatedAsset {
        placeholders.append(placeholder)
      }
    }
    if let album {
      PHAssetCollectionChangeRequest(for: album)?.addAssets(placeholders as NSArray)
    }
    made.ids = placeholders.map(\.localIdentifier)
  }
  return zip(files, made.ids).map { file, id in
    ["file": file.path, "id": id, "link": NSNull()] as [String: Any]
  }
}

/// Marks the photos `--ids` names as favorites, or with `--favorite false`
/// takes the mark off.
func favoriteAnswer() async -> [String: Any] {
  let favorite: Bool
  switch given["favorite"] ?? "true" {
  case "true": favorite = true
  case "false": favorite = false
  case let other: fail("--favorite takes true or false, not \(other).")
  }
  let assets = assetsWithIds()
  var ids: [String] = []
  assets.enumerateObjects { asset, _, _ in ids.append(asset.localIdentifier) }
  await changeLibrary(favorite ? "mark them as favorites" : "take the favorite mark off") {
    assets.enumerateObjects { asset, _, _ in
      PHAssetChangeRequest(for: asset).isFavorite = favorite
    }
  }
  return ["favorite": favorite, "ids": ids]
}
