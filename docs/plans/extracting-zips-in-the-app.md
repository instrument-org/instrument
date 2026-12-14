# Extracting zips in the app

Status: open. Accepted: extraction runs in the app with a bundled 7-Zip, the one extractor on all three platforms, and the agent's shell has it as `7z`. Built (`extract-archive.ts`, `use-zip-extractions.ts`, the archive viewer's Extract, `download-7zip.ts`, the agent's `7z` in `shell-commands/seven-zip.ts`), checked on macOS. Left: checking both on the Windows and Linux test hosts, and a signed Windows build's `7z.exe` and `7z.dll`.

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

7-Zip 26.06, Igor Pavlov's own builds from the official release at github.com/ip7z/7zip, each asset pinned by sha256 and vendored by `scripts/download-7zip.ts` into `resources/7zip/` with its `License.txt`, as uutils and ffmpeg are: `7zz` on macOS, the static `7zzs` on Linux (the dynamic one needs libstdc++), and `7z.exe` with `7z.dll` on Windows, taken from the installer so RAR reads there as everywhere else (the standalone `7za.exe` reads none). It runs from main with no window.

Why one bundled tool rather than each system's own:

- **Windows** has none that works. `tar.exe` (bsdtar) cannot write a name outside the system code page, so Chinese, Japanese or Greek names fail on a US-English system, and a zip from a Mac, whose UTF-8 names carry no flag, comes out garbled. 7-Zip reads an unflagged name from a Unix-made zip as UTF-8 and writes any name the disk can hold.
- **Linux** may have neither `bsdtar` nor `unzip`.
- **One tool** behaves the same everywhere, reads `.7z` and `.rar` should the app take them later, and reports a true percentage (`-bsp1`).

What it costs: about 3 MB a platform, another binary to sign (`7z.dll` through `win.signExts`, since electron-builder signs only `.exe` files by default) and notarize, and a Mac's `__MACOSX` resource forks are left out rather than folded back in as `ditto` folds them.

How it is run (`sevenZipArgs`):

- **`-p`**: an empty password. Without it 7-Zip waits on a password-protected zip for a password it can never get; with it the zip fails at once as `Wrong password`, which ends as the password-protected state the zip's own flag already gives.
- **`-aou`**: members that differ only by case or Unicode normalization, which APFS and NTFS fold together, come out as `a.txt` and `A_1.txt` rather than one replacing the other.
- **`-x!__MACOSX -xr!.DS_Store`**, which the viewer also leaves out.
- **`-snz`** on Windows: the zip's Mark of the Web passes to what it holds. On a Mac 7-Zip copies no quarantine, so the zip's `com.apple.quarantine` is written onto everything extracted afterward.
- **`LC_ALL=C.UTF-8`** outside Windows, so a Linux with no locale set still writes UTF-8 names.

A zip whose names are in a Windows code page with no flag (an older File Explorer's) comes out with those bytes kept as private-use characters on macOS and Linux, where 7-Zip ignores `-mcp`; `ditto` read them as Mac Roman, no better.

The renderer never inflates: zip.js there is slow on a large archive (`b1c65b391`). A process also cancels cleanly by being killed.

### The agent's `7z`

The agent's shell runs the same 7-Zip as `7z`, also by the names `7zz` and `7za`, launched as `ffmpeg` is (`execShim`, held by the same sandbox). It puts `-y` ahead of the agent's switches, and `-p` ahead of a command that reads an archive when the agent gave none, so no bash call waits at an overwrite or password prompt; a bare `-p` on a command that writes one would itself ask, so those keep the agent's switches alone.

### Where the result goes

Archive Utility's naming: an archive with one item at its top comes out as that item; one with several comes out as a folder named after the zip; a name taken gets " 2", " 3". `archive-tree.ts` already finds the one wrapping folder.

The extractor writes into a hidden temporary folder beside the zip (a leading dot, and the Hidden attribute on Windows), on the same volume, and the result is named for what actually landed there, since 7-Zip rewrites a name Windows can't hold. It is renamed into place when it finishes, by a rename that never replaces what is there (`renameExclusive`: one step on a Mac, a check just before the rename elsewhere), and taken names are found by asking the disk, which on APFS folds case and normalization. No half-written folder is ever listed, and canceling deletes the temporary folder, retrying while Windows Defender still holds a file in it.

### While it runs

The result's row appears at once, selected, with a progress ring on its icon. Progress is 7-Zip's own percentage. One that finishes within about 300 ms shows no ring. Escape cancels.

A failure is a toast, "Couldn’t extract “name.zip”", with the reason. The app asks for no password, so a password-protected zip opens the viewer with a line saying so, and its Extract hands it to the computer's own archive tool, which can ask.
