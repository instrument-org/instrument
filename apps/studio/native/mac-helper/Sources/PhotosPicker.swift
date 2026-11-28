import AppKit
import PhotosUI
import UniformTypeIdentifiers

// Apple's Photos picker, in a window of the helper's own, for the person to
// choose photos and videos to hand to a chat. The picker runs in Apple's own
// process and hands over only what was chosen, so it takes no Photos
// permission. What they choose is copied into a folder, and the answer names
// the copies: none when they cancel or close the window.

/// The picker in its window, and the copies of what was chosen.
final class PhotosPick: NSObject, NSApplicationDelegate, NSWindowDelegate,
  PHPickerViewControllerDelegate
{
  let folder: URL
  let title: String
  var window: NSWindow?
  var finished = false

  init(folder: URL, title: String) {
    self.folder = folder
    self.title = title
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    var configuration = PHPickerConfiguration()
    // Any number, photos and videos alike.
    configuration.selectionLimit = 0
    configuration.filter = .any(of: [.images, .videos])
    // JPEG and H.264 where the library keeps HEIC or HEVC, which the agent
    // and its models read.
    configuration.preferredAssetRepresentationMode = .compatible
    let picker = PHPickerViewController(configuration: configuration)
    picker.delegate = self
    // Without a size of its own the picker opens as a sliver.
    let size = NSSize(width: 900, height: 640)
    picker.preferredContentSize = size
    picker.view.frame = NSRect(origin: .zero, size: size)
    let window = NSWindow(contentViewController: picker)
    window.title = title
    window.setContentSize(size)
    window.delegate = self
    window.center()
    window.makeKeyAndOrderFront(nil)
    self.window = window
    NSApp.activate(ignoringOtherApps: true)
  }

  func windowWillClose(_ notification: Notification) {
    answer([])
  }

  func picker(_ picker: PHPickerViewController, didFinishPicking results: [PHPickerResult]) {
    window?.orderOut(nil)
    guard !results.isEmpty else {
      answer([])
      return
    }
    let group = DispatchGroup()
    let lock = NSLock()
    var copied: [(index: Int, entry: [String: Any])] = []
    var taken = Set<String>()
    for (index, result) in results.enumerated() {
      let provider = result.itemProvider
      let kind: UTType =
        provider.hasItemConformingToTypeIdentifier(UTType.movie.identifier) ? .movie : .image
      let type =
        provider.registeredTypeIdentifiers.first { UTType($0)?.conforms(to: kind) == true }
        ?? kind.identifier
      group.enter()
      // The file is the picker's only while this runs, so it is copied here.
      provider.loadFileRepresentation(forTypeIdentifier: type) { url, _ in
        defer { group.leave() }
        guard let url else { return }
        let ext = url.pathExtension
        let stem = provider.suggestedName ?? url.deletingPathExtension().lastPathComponent
        lock.lock()
        let name = freeName(stem: stem, ext: ext, taken: &taken, in: self.folder)
        lock.unlock()
        let target = self.folder.appendingPathComponent(name)
        guard (try? FileManager.default.copyItem(at: url, to: target)) != nil else { return }
        lock.lock()
        copied.append((index, ["name": name, "path": target.path]))
        lock.unlock()
      }
    }
    group.notify(queue: .main) {
      self.answer(copied.sorted { $0.index < $1.index }.map(\.entry))
    }
  }

  /// Prints what was copied, in the order it was chosen, and ends the helper.
  func answer(_ files: [[String: Any]]) {
    guard !finished else { return }
    finished = true
    emit(["files": files])
    exit(0)
  }
}

/// A name for a copy no other copy has, in the order the picker gave them.
func freeName(stem: String, ext: String, taken: inout Set<String>, in folder: URL) -> String {
  let whole = { (suffix: String) in ext.isEmpty ? stem + suffix : "\(stem)\(suffix).\(ext)" }
  var name = whole("")
  var number = 2
  while taken.contains(name)
    || FileManager.default.fileExists(atPath: folder.appendingPathComponent(name).path)
  {
    name = whole(" \(number)")
    number += 1
  }
  taken.insert(name)
  return name
}

/// Shows the picker until the person adds photos or cancels; never returns.
func pickPhotos(to folder: URL, title: String) -> Never {
  do {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  } catch {
    fail("Could not make \(folder.path): \(error.localizedDescription)")
  }
  let app = NSApplication.shared
  // A window without a Dock icon or a menu bar of its own, over the app that asked.
  app.setActivationPolicy(.accessory)
  let pick = PhotosPick(folder: folder, title: title)
  app.delegate = pick
  app.run()
  exit(0)
}
