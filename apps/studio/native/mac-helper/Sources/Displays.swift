import AppKit
import CoreGraphics

// The main screen's resolution, and whether the screens mirror each other.
// A change is made for this process alone (`forAppOnly`), which macOS takes
// back as the process ends, however it ends, and saved only once the person
// presses Keep changes in the dialog put up over it.

/// Every screen connected, the mirrored ones too.
func connectedScreens() -> [CGDirectDisplayID] {
  var count: UInt32 = 0
  CGGetOnlineDisplayList(0, nil, &count)
  var screens = [CGDirectDisplayID](repeating: 0, count: Int(count))
  CGGetOnlineDisplayList(count, &screens, &count)
  return Array(screens.prefix(Int(count)))
}

/// The resolutions a screen's desktop can have, the low resolution ones too.
func screenModes(_ screen: CGDirectDisplayID) -> [CGDisplayMode] {
  let options = [kCGDisplayShowDuplicateLowResolutionModes: kCFBooleanTrue!] as CFDictionary
  let modes = CGDisplayCopyAllDisplayModes(screen, options) as? [CGDisplayMode]
  return (modes ?? []).filter { $0.isUsableForDesktopGUI() }
}

func screenModeAnswer(_ mode: CGDisplayMode) -> [String: Any] {
  [
    "height": mode.height, "hz": mode.refreshRate, "pixelWidth": mode.pixelWidth,
    "width": mode.width,
  ]
}

func displaysAnswer() -> [String: Any] {
  let main = CGMainDisplayID()
  let screens = connectedScreens()
  let mirroring = screens.filter { CGDisplayMirrorsDisplay($0) != kCGNullDirectDisplay }
  let arrangement =
    screens.count < 2
    ? "one"
    : mirroring.isEmpty
      ? "extend" : mirroring.count == screens.count - 1 ? "mirror" : "mixed"
  return [
    "arrangement": arrangement,
    "connected": screens.count,
    "mode": CGDisplayCopyDisplayMode(main).map(screenModeAnswer) ?? NSNull(),
    "modes": screenModes(main).map(screenModeAnswer),
  ]
}

/// One step of a change, the same when it is tried and when it is saved.
typealias DisplayStep = (CGDisplayConfigRef?) -> CGError

func resolutionStep(width: Int, height: Int, pixelWidth: Int, hz: Double) -> DisplayStep {
  let main = CGMainDisplayID()
  guard
    let mode = screenModes(main).first(where: {
      $0.width == width && $0.height == height && $0.pixelWidth == pixelWidth
        && abs($0.refreshRate - hz) < 0.01
    })
  else { fail("The main display has no such resolution.") }
  return { CGConfigureDisplayWithDisplayMode($0, main, mode, nil) }
}

func arrangementSteps(mirror: Bool) -> [DisplayStep] {
  let main = CGMainDisplayID()
  let source = mirror ? main : kCGNullDirectDisplay
  return connectedScreens()
    .filter { $0 != main || CGDisplayMirrorsDisplay($0) != kCGNullDirectDisplay }
    .map { screen in { CGConfigureDisplayMirrorOfDisplay($0, screen, source) } }
}

func applyDisplays(_ steps: [DisplayStep], _ lasting: CGConfigureOption) {
  var config: CGDisplayConfigRef?
  var answer = CGBeginDisplayConfiguration(&config)
  for step in steps where answer == .success {
    answer = step(config)
  }
  guard answer == .success else {
    if config != nil { CGCancelDisplayConfiguration(config) }
    fail("macOS refused that display setting (\(answer.rawValue)).")
  }
  answer = CGCompleteDisplayConfiguration(config, lasting)
  if answer != .success { fail("macOS refused that display setting (\(answer.rawValue)).") }
}

/// The icon of the app this helper ships in, or a plain sign for a checkout's.
func appIcon() -> NSImage? {
  var folder = Bundle.main.executableURL?.resolvingSymlinksInPath()
  while let here = folder, here.pathComponents.count > 1 {
    if here.pathExtension == "app" { return NSWorkspace.shared.icon(forFile: here.path) }
    folder = here.deletingLastPathComponent()
  }
  return NSImage(named: NSImage.cautionName)
}

/// Asks whether to keep the change, for `seconds`, then ends the process.
final class KeepDisplaysDialog: NSObject, NSApplicationDelegate {
  let steps: [DisplayStep]
  let app: pid_t
  let server = getppid()
  let until: Date
  let alert = NSAlert()

  init(steps: [DisplayStep], app: pid_t, seconds: Int) {
    self.steps = steps
    self.app = app
    self.until = Date().addingTimeInterval(TimeInterval(seconds))
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    // Run once launching is over: the dialog's own modal loop would otherwise
    // hold this callback open.
    DispatchQueue.main.async { self.run() }
  }

  /// Whether the app and the server that asked still run.
  var isWanted: Bool {
    getppid() == server && (kill(app, 0) == 0 || errno == EPERM)
  }

  func tick() {
    let left = until.timeIntervalSinceNow
    if left <= 0 || !isWanted { end(kept: false) }
    let seconds = Int(left.rounded(.up))
    alert.informativeText =
      "Reverting to previous display settings in \(seconds) second\(seconds == 1 ? "" : "s")."
  }

  func run() {
    alert.messageText = "Keep these display settings?"
    alert.icon = appIcon()
    // First, so Return pressed by someone typing changes nothing for good.
    alert.addButton(withTitle: "Revert")
    alert.addButton(withTitle: "Keep changes")
    tick()
    let timer = Timer(timeInterval: 0.25, repeats: true) { _ in self.tick() }
    RunLoop.main.add(timer, forMode: .common)
    // Over a full-screen window too, and on whichever Space is in front.
    alert.window.level = .modalPanel
    alert.window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
    NSApp.activate(ignoringOtherApps: true)
    end(kept: alert.runModal() == .alertSecondButtonReturn && isWanted)
  }

  /// Saves the change, or leaves macOS to take it back as the process ends.
  func end(kept: Bool) -> Never {
    if kept { applyDisplays(steps, .permanently) }
    emit(["kept": kept])
    exit(0)
  }
}

/// Makes the change and asks the person to keep it; never returns.
func tryDisplays(_ steps: [DisplayStep], app: pid_t, seconds: Int) -> Never {
  let application = NSApplication.shared
  // No Dock icon or menu bar of its own, over the app that asked.
  application.setActivationPolicy(.accessory)
  // Ends the process off the main thread, for a dialog that never comes up to
  // count down: until then macOS would leave the change in place.
  DispatchQueue.global().asyncAfter(deadline: .now() + .seconds(seconds + 3)) {
    emit(["kept": false])
    exit(0)
  }
  applyDisplays(steps, .forAppOnly)
  let dialog = KeepDisplaysDialog(steps: steps, app: app, seconds: seconds)
  application.delegate = dialog
  application.run()
  exit(0)
}
