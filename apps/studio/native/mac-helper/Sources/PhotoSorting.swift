import Accelerate
import AppKit
import Foundation
import ImageIO
import Photos
import UniformTypeIdentifiers
import Vision

// Sorts many photos without anyone looking at them: a score for each, the
// ones out of focus or shaken, and the near copies in groups with the best of
// each. A photo is judged on a small picture held in memory, so nothing is
// written and nothing leaves the Mac. The library's come from PhotoKit, a
// folder's from its files. The limits below were measured; the numbers are in
// docs/architecture/mac-native-bridge.md.

/// The longest side a photo is judged at. The limits on sharpness hold for
/// pictures this size, and only miss more for smaller ones.
let judgedSide = 1024

/// The least longest side worth judging: below it a blurred photo can score
/// as a good one.
let leastJudgedSide = 300

/// How many photos are drawn and judged at once.
let judgedAtOnce = 4

/// How far apart two prints may be (their squared distance) for the photos to
/// be near copies: taken within a minute of each other, and at any time.
let copyDistanceWithinAMinute: Float = 0.10
let copyDistance: Float = 0.05

/// The same for screenshots, papers and signs, which look alike while saying
/// different things.
let utilityCopyDistance: Float = 0.03

/// What one look at a photo's small picture says of it.
struct Judgment {
  /// Vision's score, from -1 to 1.
  let score: Float
  /// Vision's mark for a screenshot, a paper, a sign and the like.
  let utility: Bool
  let blurry: Bool
  let dark: Bool
  /// Vision's feature print at length 1, so two compare by their product.
  let print: [Float]
}

/// A photo to sort: what the answer says of it, and where its picture is.
struct Sortable {
  let answer: [String: Any]
  let taken: Date?
  let favorite: Bool
  let picture: @Sendable () async -> CGImage?
}

func requireSorting() {
  if #available(macOS 15, *) { return }
  fail("Sorting photos needs macOS 15 or later, and this Mac has an older one.")
}

/// The picture's brightness, a byte a pixel.
func brightness(_ image: CGImage) -> [UInt8]? {
  let (width, height) = (image.width, image.height)
  var pixels = [UInt8](repeating: 0, count: width * height)
  let drawn = pixels.withUnsafeMutableBytes { bytes in
    guard
      let context = CGContext(
        data: bytes.baseAddress, width: width, height: height, bitsPerComponent: 8,
        bytesPerRow: width, space: CGColorSpaceCreateDeviceGray(), bitmapInfo: 0)
    else { return false }
    context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
    return true
  }
  return drawn ? pixels : nil
}

/// How much fine detail the most detailed part of the picture has: the
/// variance of its Laplacian in the best square of a 6 by 6 grid, so a sharp
/// subject before a soft background counts as sharp.
func finestDetail(_ pixels: [UInt8], width: Int, height: Int) -> Double {
  let grid = 6
  var sum = [Double](repeating: 0, count: grid * grid)
  var squares = sum
  var count = sum
  pixels.withUnsafeBufferPointer { at in
    for y in 1..<(height - 1) {
      for x in 1..<(width - 1) {
        let i = y * width + x
        let edge = Double(
          4 * Int(at[i]) - Int(at[i - 1]) - Int(at[i + 1]) - Int(at[i - width])
            - Int(at[i + width]))
        let square = (y * grid / height) * grid + x * grid / width
        sum[square] += edge
        squares[square] += edge * edge
        count[square] += 1
      }
    }
  }
  return (0..<grid * grid).map { square in
    guard count[square] > 0 else { return 0 }
    let mean = sum[square] / count[square]
    return squares[square] / count[square] - mean * mean
  }.max() ?? 0
}

/// How little blurring the picture again takes from it, 0 for a sharp one to
/// 1: the measure of Crete and others, "The Blur Effect" (2007).
func blurEffect(_ pixels: [UInt8], width: Int, height: Int) -> Double {
  let reach = 4
  var across = 0.0
  var acrossLost = 0.0
  var down = 0.0
  var downLost = 0.0
  let span = Double(2 * reach + 1)
  pixels.withUnsafeBufferPointer { at in
    for y in (reach + 1)..<(height - reach) {
      for x in (reach + 1)..<(width - reach) {
        let i = y * width + x
        // A box blur's step between two pixels is the difference of its ends.
        let stepAcross = abs(Double(at[i]) - Double(at[i - 1]))
        let softAcross = abs(Double(at[i + reach]) - Double(at[i - reach - 1])) / span
        across += stepAcross
        acrossLost += max(0, stepAcross - softAcross)
        let stepDown = abs(Double(at[i]) - Double(at[i - width]))
        let softDown =
          abs(Double(at[i + reach * width]) - Double(at[i - (reach + 1) * width])) / span
        down += stepDown
        downLost += max(0, stepDown - softDown)
      }
    }
  }
  return max(
    (across - acrossLost) / max(1, across), (down - downLost) / max(1, down))
}

@available(macOS 15, *)
func judge(_ image: CGImage) async -> Judgment? {
  let (width, height) = (image.width, image.height)
  guard max(width, height) >= leastJudgedSide, min(width, height) >= 16,
    let pixels = brightness(image),
    let (aesthetics, feature) = try? await ImageRequestHandler(image).perform(
      CalculateImageAestheticsScoresRequest(), GenerateImageFeaturePrintRequest()),
    feature.elementType == .float
  else { return nil }
  var histogram = [Int](repeating: 0, count: 256)
  for pixel in pixels { histogram[Int(pixel)] += 1 }
  var below = 0
  // The brightness 95 of 100 pixels are under.
  let brightest =
    histogram.firstIndex {
      below += $0
      return below * 100 >= pixels.count * 95
    } ?? 255
  let detail = finestDetail(pixels, width: width, height: height)
  // A night sky and a black frame have no detail either, and are not blurry.
  let blurry =
    brightest >= 30
    && (detail < 60
      || (aesthetics.overallScore < 0 && detail < 800
        && blurEffect(pixels, width: width, height: height) > 0.4))
  let raw = feature.data.withUnsafeBytes { Array($0.bindMemory(to: Float.self)) }
  let length = vDSP.sumOfSquares(raw).squareRoot()
  return Judgment(
    score: aesthetics.overallScore, utility: aesthetics.isUtility, blurry: blurry,
    dark: brightest < 60, print: length > 0 ? vDSP.divide(raw, length) : raw)
}

/// Every photo's judgment, a few at a time; nil where there was no picture
/// of it to judge.
@available(macOS 15, *)
func judgments(of photos: [Sortable]) async -> [Judgment?] {
  var found = [Judgment?](repeating: nil, count: photos.count)
  await withTaskGroup(of: (Int, Judgment?).self) { group in
    var next = 0
    func start() {
      guard next < photos.count else { return }
      let (index, picture) = (next, photos[next].picture)
      next += 1
      group.addTask {
        guard let image = await picture() else { return (index, nil) }
        return (index, await judge(image))
      }
    }
    for _ in 0..<judgedAtOnce { start() }
    for await (index, judgment) in group {
      found[index] = judgment
      start()
    }
  }
  return found
}

/// The near copies among `photos`, as groups of their places in it. Photos
/// are taken in the order they were shot, and one joins a group only when it
/// is a near copy of every photo already in it, so a slow pan doesn't string
/// a whole afternoon together.
func copyGroups(_ photos: [Sortable], _ judged: [Judgment?]) -> [[Int]] {
  let order = photos.indices.filter { judged[$0] != nil }.sorted {
    (photos[$0].taken ?? .distantFuture, $0) < (photos[$1].taken ?? .distantFuture, $1)
  }
  guard let size = order.first.flatMap({ judged[$0]?.print.count }) else { return [] }
  let prints = order.flatMap { judged[$0]?.print ?? [] }
  var groups: [[Int]] = []
  var groupOf: [Int] = []
  for (at, place) in order.enumerated() {
    var likeness = [Float](repeating: 0, count: max(at, 1))
    if at > 0 {
      prints.withUnsafeBufferPointer { all in
        vDSP_mmul(
          all.baseAddress!, 1, all.baseAddress! + at * size, 1, &likeness, 1, vDSP_Length(at), 1,
          vDSP_Length(size))
      }
    }
    func distance(_ other: Int) -> Float { 2 - 2 * likeness[other] }
    func isCopy(_ other: Int) -> Bool {
      let (one, two) = (order[other], place)
      if judged[one]?.utility == true || judged[two]?.utility == true {
        return distance(other) <= utilityCopyDistance
      }
      let together =
        photos[one].taken.flatMap { first in
          photos[two].taken.map { abs($0.timeIntervalSince(first)) <= 60 }
        } ?? false
      return distance(other) <= (together ? copyDistanceWithinAMinute : copyDistance)
    }
    let joined = Set((0..<at).filter(isCopy).map { groupOf[$0] })
      .filter { groups[$0].allSatisfy(isCopy) }
      .min { groups[$0].map(distance).min()! < groups[$1].map(distance).min()! }
    if let joined {
      groups[joined].append(at)
      groupOf.append(joined)
    } else {
      groupOf.append(groups.count)
      groups.append([at])
    }
  }
  return groups.filter { $0.count > 1 }.map { $0.map { order[$0] } }
}

/// Every photo's answer in the order given: its `score`, `blurry`, `dark` and
/// `utility`, and for a near copy its `group`'s number and whether it is the
/// `best` of it: a favorite first, then a sharp one, then the higher score.
/// One there was no picture of has a null score.
@available(macOS 15, *)
func sorted(_ photos: [Sortable]) async -> [[String: Any]] {
  let judged = await judgments(of: photos)
  var answers = photos.indices.map { index -> [String: Any] in
    var answer = photos[index].answer
    guard let judgment = judged[index] else {
      answer["score"] = NSNull()
      return answer
    }
    answer["score"] = (Double(judgment.score) * 100).rounded() / 100
    answer["blurry"] = judgment.blurry
    answer["dark"] = judgment.dark
    answer["utility"] = judgment.utility
    return answer
  }
  func worth(_ index: Int) -> (Int, Int, Float) {
    let judgment = judged[index]
    return (
      photos[index].favorite ? 1 : 0, judgment?.blurry == true ? 0 : 1, judgment?.score ?? -1
    )
  }
  for (number, group) in copyGroups(photos, judged).enumerated() {
    let best = group.max { worth($0) < worth($1) }
    for index in group {
      answers[index]["group"] = number + 1
      answers[index]["best"] = index == best
    }
  }
  return answers
}

/// `image` at most `side` on its longest side, redrawn where it is larger.
func drawn(_ image: CGImage, longest side: Int) -> CGImage? {
  let longest = max(image.width, image.height)
  guard longest > side else { return image }
  let scale = Double(side) / Double(longest)
  let (width, height) = (
    Int((Double(image.width) * scale).rounded()), Int((Double(image.height) * scale).rounded())
  )
  guard
    let context = CGContext(
      data: nil, width: max(1, width), height: max(1, height), bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpace(name: CGColorSpace.sRGB)!,
      bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
  else { return nil }
  context.interpolationQuality = .high
  context.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
  return context.makeImage()
}

/// The last preview PhotoKit sent for a photo whose full picture never came.
final class Preview: @unchecked Sendable {
  var image: NSImage?
}

/// The photo at most `longest` on its longest side, as this Mac has it: one
/// kept only in iCloud is the preview Photos has of it here, or nil. With
/// `download` it is downloaded instead, and is the preview where that fails.
func pictureHere(_ asset: PHAsset, longest: Int = judgedSide, download: Bool = false) async
  -> CGImage?
{
  let options = PHImageRequestOptions()
  options.deliveryMode = .opportunistic
  options.isNetworkAccessAllowed = download
  options.resizeMode = .exact
  let manager = PHImageManager.default()
  let preview = Preview()
  let whole: NSImage? =
    (try? await photoKitRequest(stalled: stalledFailure(asset.localIdentifier)) { heard, finish in
      options.progressHandler = { _, _, _, _ in heard() }
      let id = manager.requestImage(
        for: asset, targetSize: CGSize(width: longest, height: longest),
        contentMode: .aspectFit, options: options
      ) { image, info in
        if (info?[PHImageResultIsDegradedKey] as? Bool) == true {
          preview.image = image ?? preview.image
          heard()
          return
        }
        finish(.success(image))
      }
      return { manager.cancelImageRequest(id) }
    }) ?? nil
  return (whole ?? preview.image)?.cgImage(forProposedRect: nil, context: nil, hints: nil)
    .flatMap { drawn($0, longest: longest) }
}

/// How many bytes the photo's files take in all, which PhotoKit answers from
/// macOS 27: the original, an edit's render, a Live Photo's video.
func byteCount(_ asset: PHAsset) -> Any {
  #if compiler(>=6.4)
    if #available(macOS 27, *) {
      let sizes = PHAssetResource.assetResources(for: asset).compactMap(\.dataSize)
      return sizes.isEmpty ? NSNull() : sizes.reduce(0, +)
    }
  #endif
  return NSNull()
}

/// The library's photos the options name, sorted.
func sortPhotosAnswer() async -> [[String: Any]] {
  let photos = fetchedAssets().filter { $0.mediaType == .image }.map { asset in
    Sortable(
      answer: [
        "bytes": byteCount(asset),
        "date": iso(asset.creationDate),
        "favorite": asset.isFavorite,
        "file": originalResource(asset).flatMap(fileName) ?? NSNull(),
        "id": asset.localIdentifier,
      ],
      taken: asset.creationDate, favorite: asset.isFavorite,
      picture: { await pictureHere(asset) })
  }
  guard #available(macOS 15, *) else { return [] }
  return await sorted(photos)
}

/// Whether a file's contents are here: one iCloud keeps by name only would
/// be downloaded by opening it.
func isHere(_ file: URL) -> Bool {
  var info = stat()
  return lstat(file.path, &info) == 0 && info.st_flags & UInt32(SF_DATALESS) == 0
}

/// When a picture file says it was taken, to the hundredth of a second where
/// it says.
func takenDate(_ source: CGImageSource) -> Date? {
  let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
  let exif = properties?[kCGImagePropertyExifDictionary] as? [CFString: Any]
  guard let text = exif?[kCGImagePropertyExifDateTimeOriginal] as? String else { return nil }
  let formatter = DateFormatter()
  formatter.locale = Locale(identifier: "en_US_POSIX")
  formatter.dateFormat = "yyyy:MM:dd HH:mm:ss"
  guard let date = formatter.date(from: text) else { return nil }
  let part = (exif?[kCGImagePropertyExifSubsecTimeOriginal] as? String).flatMap { Double("0.\($0)") }
  return date.addingTimeInterval(part ?? 0)
}

func isRaw(_ file: URL) -> Bool {
  UTType(filenameExtension: file.pathExtension)?.conforms(to: .rawImage) == true
}

/// A picture file drawn small: a camera's RAW file as the preview the camera
/// put in it, where that is large enough, and any other as itself.
func pictureOf(_ file: URL) -> CGImage? {
  guard isHere(file), let source = CGImageSourceCreateWithURL(file as CFURL, nil) else {
    return nil
  }
  func drawn(_ from: CFString) -> CGImage? {
    CGImageSourceCreateThumbnailAtIndex(
      source, 0,
      [
        from: true, kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceThumbnailMaxPixelSize: judgedSide,
      ] as CFDictionary)
  }
  if isRaw(file), let preview = drawn(kCGImageSourceCreateThumbnailFromImageIfAbsent),
    max(preview.width, preview.height) >= leastJudgedSide
  {
    return preview
  }
  return drawn(kCGImageSourceCreateThumbnailFromImageAlways)
}

/// The picture files straight inside the folders `--folders` names, one per
/// line, sorted. Files of one name but another ending (a RAW file, a Live
/// Photo's video, an edit's sidecar) are one photo: the picture that isn't
/// RAW is judged, and the rest are named `beside` it. Two such pictures (a
/// photo and the copy converted from it, or two cameras' photos of one name)
/// are each judged, and the rest are named beside one alone, the HEIC where
/// there is one: beside both, they would be moved away with either.
func sortFilesAnswer() async -> [[String: Any]] {
  guard let raw = given["folders"], !raw.isEmpty else { fail("sort-files needs --folders.") }
  var photos: [Sortable] = []
  for named in raw.split(separator: "\n") {
    let folder = URL(fileURLWithPath: String(named), isDirectory: true)
    let keys: [URLResourceKey] = [.isRegularFileKey, .fileSizeKey]
    let listed: [URL]
    do {
      listed = try FileManager.default.contentsOfDirectory(
        at: folder, includingPropertiesForKeys: keys, options: .skipsHiddenFiles)
    } catch {
      fail("Couldn't read the folder \(folder.path): \(error.localizedDescription)")
    }
    // A link is left out, wherever it leads.
    let files = listed.filter {
      (try? $0.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true
    }
    let photosByName = Dictionary(grouping: files) { $0.deletingPathExtension().lastPathComponent }
    for same in photosByName.values.sorted(by: { $0[0].path < $1[0].path }) {
      let pictures = same.filter {
        UTType(filenameExtension: $0.pathExtension)?.conforms(to: .image) == true
      }.sorted { $0.path < $1.path }
      let plain = pictures.filter { !isRaw($0) }
      let judged = plain.isEmpty ? Array(pictures.prefix(1)) : plain
      let withRest =
        judged.first { ["heic", "heif"].contains($0.pathExtension.lowercased()) } ?? judged.first
      for picture in judged {
        let taken =
          isHere(picture)
          ? CGImageSourceCreateWithURL(picture as CFURL, nil).flatMap(takenDate) : nil
        let beside =
          picture == withRest
          ? same.filter { !judged.contains($0) }.map(\.lastPathComponent).sorted() : []
        photos.append(
          Sortable(
            answer: [
              "beside": beside,
              "bytes": (try? picture.resourceValues(forKeys: [.fileSizeKey]))?.fileSize
                ?? NSNull(),
              "date": iso(taken),
              "path": picture.path,
            ],
            taken: taken, favorite: false,
            picture: { autoreleasepool { pictureOf(picture) } }))
      }
    }
  }
  guard #available(macOS 15, *) else { return [] }
  return await sorted(photos)
}
