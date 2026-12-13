# Extracting zips in the app

Status: open. Accepted: extraction runs in the app with each system's own extractor, on all three platforms. Built (`extract-archive.ts`, `use-zip-extractions.ts`, the archive viewer's Extract), checked on macOS and on a Linux test host with `unzip`. Windows opens a zip in place and its Extract hands the zip to File Explorer, since `tar.exe` fails on names outside the code page. Accepted next: bundle 7-Zip as the one extractor on every platform, and give the agent a `7z` command.

## Problem

Double-clicking a zip in Files opens the archive viewer beside the group, as every double-clicked file opens (`files-screen.tsx`, `openFile`). The viewer draws the members as a folder tree with item counts, so it reads as the unzipped folder when nothing was unpacked. A Finder user expects the zip to unpack beside itself with the result selected.

The viewer's Extract button hands the zip to the default app (`useFileOpenControl`). On a Mac that is Archive Utility, which shows in the Dock and puts up its own progress window on a large archive; on Windows and Linux it is Explorer or an archive manager's window. Either way the work leaves the app, which reads as the app not doing what was asked.

## What each platform does with a double-click

- **macOS Finder:** unpacks beside the zip and selects the result.
- **GNOME Files** (its default setting): unpacks beside the zip.
- **Windows Explorer:** unpacks nothing. The zip opens like a folder, with Extract all in its toolbar.

## Design

### One screen for a zip

The archive viewer stays the one screen a zip shows as, on every platform and from every way in: a file chip in a chat, an agent's reply files, a link, the command menu, the side panel's recent files, the preview pane, a file tab. A click there asks to see the file, and showing what is inside is that. Only Files' double-click differs by platform:

| | macOS, Linux | Windows |
| --- | --- | --- |
| Double-click in Files | extract beside the zip, select the result | open the viewer in the same tab |
| A zip shown anywhere else | the viewer | the viewer |
| The viewer's Extract | extract, then show the result selected in Files | the same |

The viewer's size line says what the members come to uncompressed, not "unpacked", which reads as already done.

### The extractor

Each platform's own, run from main with no window:

- **macOS:** `ditto -x -k --sequesterRsrc`, the engine under Archive Utility. It folds `__MACOSX` back into the files' resource forks as the Finder does.
- **Windows:** none of its own that works. `tar.exe` (bsdtar) cannot write a name outside the system code page, so Chinese, Japanese or Greek names fail on a US-English system, and a zip from a Mac, whose UTF-8 names carry no flag, comes out garbled. Extract hands the zip to File Explorer until 7-Zip is bundled.
- **Linux:** `bsdtar`, else `unzip`. With neither, Extract falls back to the default app.

The renderer never inflates: zip.js there is slow on a large archive (`b1c65b391`). A process also cancels cleanly by being killed.

### Where the result goes

Archive Utility's naming: an archive with one item at its top comes out as that item; one with several comes out as a folder named after the zip; a name taken gets " 2", " 3". `archive-tree.ts` already finds the one wrapping folder.

The extractor writes into a hidden temporary folder beside the zip, on the same volume, and the result is renamed into place when it finishes. No half-written folder is ever listed, and canceling deletes the temporary folder.

### While it runs

The result's row appears at once, selected, with a progress ring on its icon. Progress is members written (the extractor's verbose listing) over the member count the listing already read. One that finishes within about 300 ms shows no ring. Escape cancels.

A failure is a toast, "Couldn’t extract “name.zip”", with the reason. These tools cannot ask for a password, so a password-protected zip opens the viewer with a line saying so.

## Later

- **Bundle 7-Zip (`7zz`)**, vendored the way `download-uutils.ts` vendors uutils, when people bring formats the system tools miss: `.7z`, `.rar`, and zips whose names or methods bsdtar refuses. It gives one tool on every platform and a true percentage (`-bsp1`). Against it: another binary to sign and notarize, and on a Mac `__MACOSX` folders left behind unless excluded.
