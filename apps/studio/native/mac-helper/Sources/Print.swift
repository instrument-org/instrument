import AppKit
import PDFKit

// The system's print dialog for a PDF or picture, run in the helper's own
// process. Chromium runs it app-modal, which stops every window of the app
// until it closes; from here the app stays usable while the person sets up
// the print. A PDF prints at its own size, as Preview prints it at 100%; a
// picture is fitted to the paper.

/// The document to print, or why it can't be.
func printableDocument(_ file: URL) -> PDFDocument {
  if file.pathExtension.lowercased() == "pdf" {
    guard let document = PDFDocument(url: file) else {
      fail("Couldn’t open \(file.lastPathComponent) as a PDF.")
    }
    if document.isLocked {
      fail("\(file.lastPathComponent) is locked with a password.")
    }
    if !document.allowsPrinting {
      fail("\(file.lastPathComponent) doesn’t allow printing.")
    }
    return document
  }
  guard let image = NSImage(contentsOf: file), let page = PDFPage(image: image) else {
    fail("Couldn’t open \(file.lastPathComponent) as a picture.")
  }
  let document = PDFDocument()
  document.insert(page, at: 0)
  return document
}

final class PrintDialog: NSObject, NSApplicationDelegate {
  let document: PDFDocument
  let title: String
  let fitToPaper: Bool

  init(document: PDFDocument, title: String, fitToPaper: Bool) {
    self.document = document
    self.title = title
    self.fitToPaper = fitToPaper
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    // Run once launching is over: the dialog's own modal loop would otherwise
    // hold this callback open.
    DispatchQueue.main.async { self.run() }
  }

  func run() {
    let info = NSPrintInfo.shared.copy() as! NSPrintInfo
    guard
      let operation = document.printOperation(
        for: info, scalingMode: fitToPaper ? .pageScaleDownToFit : .pageScaleNone,
        autoRotate: true)
    else {
      fail("Couldn’t prepare \(title) for printing.")
    }
    operation.jobTitle = title
    operation.showsPrintPanel = true
    operation.showsProgressPanel = true
    operation.printPanel.options.formUnion([
      .showsCopies, .showsPageRange, .showsPaperSize, .showsOrientation, .showsScaling,
      .showsPreview,
    ])
    NSApp.activate(ignoringOtherApps: true)
    let printed = operation.run()
    emit(["result": printed ? "printed" : "canceled"])
    exit(0)
  }
}

/// Shows the print dialog until the person prints or cancels; never returns.
func printFile(_ file: URL, title: String, fitToPaper: Bool) -> Never {
  let document = printableDocument(file)
  let app = NSApplication.shared
  // No Dock icon or menu bar of its own, over the app that asked.
  app.setActivationPolicy(.accessory)
  let dialog = PrintDialog(document: document, title: title, fitToPaper: fitToPaper)
  app.delegate = dialog
  app.run()
  exit(0)
}
