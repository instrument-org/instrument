# Plan: the agent prints for the person

Status: open. Built and shipped, on macOS since 3.0.6 and on Windows since 3.0.7: the `printers` commands, the preview and the print card. Left: Options… opens the system dialog without the card's printer, copies, sides or paper (only the prepared PDF is handed over), and checks on real printers of Options… and Cancel Printing on both systems, of a PDF on Windows, and of where a printer that honors no scaling puts a page smaller than the paper. Not built and not planned: a choice between versions on the card, Linux, and printing Office or Markdown files, which is separate work.

## What this is for

An agent that makes something meant for paper (a return label, a form, a boarding pass) should be able to print it, and understand what will come out before it does: which printer, which pages, one side or two, and whether the page looks right. Printing is to the agent what browsing is: a device it has to read and drive, not a button it presses blind.

The case that shaped it: a two-page return PDF, label on page 1 and mailing instructions on page 2, sent to a printer that defaults to two-sided. Pressing ⌘P prints the instructions on the back of the label. An agent that read the printer's defaults and previewed the job would print page 1, one-sided.

## The shape

A planned print behind a card:

1. The agent learns the printers and what each can do (`printers list`, `printers show`).
2. It previews the job with the settings it chose (`printers preview`) and looks at the pages, as it reads a screenshot in the browser.
3. It asks to print (`printers print`), which puts up a card and ends the turn, as every card does (exit code 2 from a capability command).
4. The card shows every page, dimming those left out, and the printer, pages, copies and sides as controls the person can change, with **Print**, **Don’t print** and **Options…**. Print sends the job with no dialog; Options… opens the system print dialog on the same PDF.
5. The card follows the job (printing, Cancel Printing, a stuck printer's reason) and folds to one line; the agent is woken with what printed and any setting the person changed.
6. On a later turn the agent can read how other jobs went (`printers jobs`).

Ruled out:

- A button that only opens the system dialog: the agent learns nothing about what will print.
- Printing with no card: paper is an outside action, and the app asks before those.
- A top-level `print` command: zsh has a `print` builtin, Debian-family systems usually ship a `print` shortcut to the printer, and every agent command is a group and a verb.

## Commands

All in one group, so `printers --help` covers the topic. Output below is illustrative.

```text
$ printers list
Office_Laser   Office Laser   default · idle
  black & white · 2-sided by default · Letter

$ printers show Office_Laser
Office Laser (default printer)
state:     idle, accepting jobs, no alerts
color:     black & white only
2-sided:   off | long edge (default) | short edge
paper:     Letter
quality:   normal
queue:     empty

$ printers preview "return-label.pdf" --pages 1 --sides one
file:      2 pages, Letter, portrait
printing:  page 1 of 2 · 1 copy · one-sided · black & white · 100% scale
preview:   print-preview/page-1.png
notes:     printer default is 2-sided; --sides one overrides it
           file has color; this printer prints it in gray

$ printers print "return-label.pdf" --printer Office_Laser --pages 1 --sides one
Card up: Print “return-label.pdf”?

$ printers jobs
Office_Laser-42   return-label.pdf   completed 17:41
```

`list`, `show`, `preview` and `jobs` read only and need no card. The group name is acceptable rather than loved (`printers print` reads doubled); revisit it with the wireframes.

## Where each answer comes from

Nothing is bundled: Electron and what each system already has cover it.

- **Every system, Electron:** the printer list (`webContents.getPrintersAsync()`: name, display name, status; Electron 45 leaves out which printer is the default, so that comes from the system, `lpstat -d` on macOS) and the print itself (`webContents.print` with `silent`, `deviceName`, `copies`, `pageRanges`, `duplexMode`, `color`, `landscape`, `pageSize`, `margins`, `scaleFactor`). On macOS `pageRanges` honors one range. The preview is `printToPDF` with the same settings in the same hidden window, then a picture of each page.
- **macOS and Linux, CUPS:** what a printer can do and how a job ended. CUPS answers IPP, whose fields read cleaner than `lpoptions` text: `sides-supported`, `color-supported`, `media-supported`, `printer-state`, `printer-state-reasons`; jobs from `lpstat` or IPP Get-Jobs. Electron's print callback says only that the job was handed to the system, so CUPS is the only way to know it printed or stuck. `lpoptions`, `lpstat` and `ipptool` ship with macOS; on Linux the CUPS client tools are common but not guaranteed, and without them the agent gets Electron's list and printing alone.
- **Windows, PowerShell:** `Get-Printer` for the list and each printer's state, .NET's `PrinterSettings` for the default, paper sizes, printable areas and two-sided printing, `Get-PrintConfiguration` for the default sides, `Get-PrintJob` and `Remove-PrintJob` for jobs (`packages/workspace/src/lib/printing/windows.ts`). The print itself is Electron's silent print in main with no margins (`apps/studio/src/electron-main/lib/print-silently.ts`), so the page is never cut to the printable area; a PDF is drawn to page pictures first. A job Windows has already dropped from its queue reads as printed.

The real design work is one small vocabulary the agent sees (`--sides one|long|short`, `--paper letter|a4|…`, `--color gray|color`), which each system's answers are mapped into: CUPS says `two-sided-long-edge` and `na_letter_8.5x11in`, Windows `TwoSidedLongEdge` and `Letter`.

Preview notes come from cheap checks: the file's page count and page size against the paper, color content on a black-and-white printer, and printer defaults the chosen settings override. Clipping is not detected; the agent sees it in the page picture.

## What the paper tests found

A calibration page (millimeter and inch rulers from the paper's edges, crosshairs at known places, a 100 mm and a 2 in square) printed on a black-and-white laser printer shared from another Mac:

- Chromium's PDF is exact: `printToPDF` with `preferCSSPageSize` and no margins gives a true Letter page with everything where the CSS puts it.
- The print system shrinks a full-size page to fit the printer's printable area (here 12 pt unprintable on every side, so about 96%, centered). It did so through Electron's silent print and through `lp -o print-scaling=none` alike: the fitting happens past this computer and can't be switched off from it.
- A PDF whose page is exactly the printable area, with the drawing shifted by the unprintable margin, prints at true size: the 100 mm square measured 100 mm and the 1 in crosshair sat at 1 in. Fit-to-page has nothing to shrink.
- Paper feed moves a sheet by about 1.5 mm between top and bottom margins, which label sheets tolerate.
- `printToPDF` takes its own margins (`top`, `bottom`, `left`, `right` in inches, 1 cm by default) and ignores `marginType`, which only `print()` reads. A page without `@page { margin: 0 }` comes out shrunk to fit inside 1 cm margins, so every page the agent builds sets its margins in CSS, and `printToPDF` gets numeric zeros as well.
- On Windows, Electron's silent `print()` to a Microsoft Print to PDF printer comes out at true size (within 0.1%), and `printToPDF` is exact. With default margins and no CSS margin, `print()` adds about 1 cm and shrinks the content to fit (about 91%).
- Electron's printer list on Windows has only `name`, `displayName`, an empty `description` and empty `options`: no default, no status, no capabilities. .NET's `System.Drawing.Printing.PrinterSettings` reports each printer's default, paper and `PrintableArea` / `HardMarginX` / `HardMarginY` from PowerShell; on virtual printers those margins are 0. A real laser printer added over IPP (Windows' own IPP class driver) reports 0.1667 in on every side, the same margins CUPS gives for it on macOS; that driver also claims color for a black-and-white printer.
- On Windows, Electron's silent `print()` of a Letter page with `@page { margin: 0 }` and `marginType: "none"` to that real printer prints at true size and in place, with no page cut to the printable area: the 100 mm square measured 100 mm and the 1 in crosshair sat at about 1 in. What falls in the unprintable margin is lost, as on macOS. So Windows needs the printable area for the preview's notes, not for the PDF sent.
- Silent printing to the stock Microsoft Print to PDF waits on its Save As dialog, so a Windows check prints to a copy of that printer on a file port.

So printing exact layouts works by building every page at the chosen printer's printable area: the preview, the PDF sent, and the agent's layout all use it. macOS reports the printable area per printer (`*ImageableArea` in the printer's PPD, `media-*-margin` over IPP). The page is sent with `lp` on macOS and Linux, which also gives a job number for `printers jobs`.

## When printing goes wrong

The agent knows three ways to print, tries them in order, and says which one it used:

1. Print on the card: the PDF straight to the printer with the agent's settings.
2. Options…: the system print dialog, for whatever the person wants to set by hand.
3. Open the file in the system's PDF viewer or default browser and print from there, for a printer or driver that misbehaves.

## Steps

The prototype goes first, each step able to stop the work:

1. Paper geometry (done on macOS): exact sizes on paper via a page sized to the printable area.
2. The agent builds a layout (done): the `label-sheet-avery-5160` eval gives it last year's labels as a Word 97 file and the product's name. On Claude Haiku 5.5, every run so far put every address inside a true 5160 label on the 5160 pitch, so the app needs no label templates. Its layouts are built on the whole Letter page; sizing them to the printable area is the `printers` commands' job.
3. The loop without a card: `printers` commands behind a developer flag; the agent previews, reads the page pictures, fixes its own mistakes, and prints when told to in the chat.
4. The card and a choice between versions; a plain-paper test page before label stock. The card is built (no choice between versions yet): it shows every page, dims those left out, sets printer, pages, copies and sides in place, follows the job until it prints, and tells the agent what changed on it.
5. Windows (done): .NET reports the printable area, used for the preview's notes only, and Electron's own silent print lands at true size with no cut. The `printers` commands and the card work on Windows as on macOS, printing through Electron rather than `lp`.

Then the build:


1. The card: the page picture, the settings line, Print and Options…, and its states (printing, printed, failed, printer offline, canceled).
2. Main process: the printer list and capabilities (Electron plus CUPS on macOS), the preview, and printing with settings, reusing `print-file.ts`'s hidden window.
3. The capability commands in `packages/workspace/src/lib/capabilities/` and a print ask kind for the card, built as the existing permission cards are (`docs/architecture/chat-records.md` for asks).
4. Job status from CUPS, read by `printers jobs`.
5. Windows through PowerShell (done).

## Open questions

- Whether the system dialog that Options… opens comes up with the agent's printer and settings already set. Chromium may open it on its own defaults, which would make Options… a fresh start.
- On a printer that truly honors no scaling, whether a page smaller than the paper is centered or placed at a corner. Centered prints true; a corner shifts everything by the unprintable margin. Needs a second printer.
- Formats the app draws itself (Word, PowerPoint, Excel, CSV, Markdown) have nothing of Chromium's to print yet; printing them means printing what the viewer drew, a separate piece of work.
