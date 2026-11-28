# A Mac update fetches the whole asar again

**Status:** open, measured 2026-11-28 on the arm64 zips of 2.1.0-beta.6, 7, 8 and 10. An update downloads 36 to 39 MB of a 263 MB zip, 30.4 to 30.7 MB of it `app.asar`. Nothing was built: no layout the packager supports for the Mac zip gets near the 10 MB a split into two archives was expected to give, and the one that helps most needs a change to electron-builder and a larger zip.

On macOS electron-updater downloads the blocks of the new zip that the last downloaded zip does not have (`MacUpdater.ts` and `differentialDownloader/downloadPlanBuilder.ts` in electron-updater). `app.asar` is one deflated member of that zip, and a deflate stream differs from its first changed byte to its end: each release below fetched the whole member again, and a two-string edit fetches 23.4 of its 28.9 MB. The Windows installer stopped paying this when `nsis.differentialPackage: "store-asar"` stored the asar uncompressed ([the Windows differential follow-up](../follow-ups/windows-differential-update-failures.md)). electron-builder 26.18.1 has no such option for the Mac zip: `archive()` takes `storedPaths`, and only the NSIS target passes it, where `ArchiveTarget.ts` builds the zip without it and the blockmap with the default chunker.

## What an update downloads today

Read from the published blockmaps the way electron-updater plans a download, and placed in the zip by its central directory. All figures are MB.

| From, to | Downloaded | In `app.asar` | Outside it |
| --- | --- | --- | --- |
| beta.6 to beta.7 | 36.47 | 30.68 | 5.79 |
| beta.7 to beta.8 | 36.35 | 30.38 | 5.97 |
| beta.8 to beta.10 | 38.54 | 30.68 | 7.86 |

The blockmap, 0.28 MB, is fetched whole on top of each.

## What changes between releases

Inside the asar (111.7 MB, 30.7 MB deflated) by content hash, beta.7 to beta.8, with each row of the other two pairs within a megabyte of it:

| Part | Files | MB | Files changed or renamed | MB | Deflated one by one |
| --- | --- | --- | --- | --- | --- |
| `out/renderer/assets` | 638 | 55.0 | 323 | 39.5 | 10.0 |
| `node_modules` | 4449 | 38.2 | 0 | 0 | 0 |
| `out/main` | 209 | 15.6 | 18 | 8.8 | 2.4 |
| the rest of `out/` | 29 | 1.4 | 1 | 0 | 0 |

Half of the renderer's files change name in every release, the vendor chunks included (mermaid's diagram chunks, the PDF and SQLite viewers), and nearly all of it is the name alone: a chunk's file name carries a hash of its contents, its contents name the chunks it imports, and the startup chunk every one of them imports changes with any edit to the app. Two local builds of one commit that differ by two strings, one in main and one in a renderer component, change 2 of main's 209 files and 320 of the renderer's 636.

Outside the asar, 2.7 to 2.8 MB of each update is members whose bytes did not change at all. Each member's header in the zip carries the file's modification time, which is the time of the build, and the icons, registry skills and license texts are small enough that every block of them holds a header: all 800 or so unchanged members differ from the release before by their timestamp alone. `Assets.car` (1.45 MB deflated) is different in every build, two local builds from the same icon included. The rest is binaries signed again.

## What each layout would have downloaded

For the same three pairs, plus the two local builds that differ by two strings, whose asar is 10 MB smaller than the releases'. Stored figures come from electron-builder's own chunker (`buildBlockMap`) run over each release's asar, which is what a stored member's region of the blockmap holds; the two-archive sizes are each half's bytes deflated with zlib and scaled by 0.96, the ratio between zlib and the real member.

| Layout | 6 to 7 | 7 to 8 | 8 to 10 | Two strings | Zip |
| --- | --- | --- | --- | --- | --- |
| Today | 36.5 | 36.4 | 38.5 | 28.8 | 263 |
| Two archives, `out/` and `node_modules`, both deflated | 36.2 | 28.1 | 38.2 | | 263 |
| Two archives, the `out/` one stored | 33.9 | 14.8 | 26.1 | | 312 |
| One archive, stored, default 8/16/32 KB blocks | 30.7 | 19.8 | 22.8 | | 344 |
| One archive, stored, 4/8/16 KB blocks as NSIS uses | 25.8 | 14.8 | 17.9 | 10.3 | 344 |
| Every file its own member (floor) | 18.9 | 18.4 | 20.5 | | |

- **Two archives.** The `out/` half deflates to 22.1 MB and is rewritten whole by any change, and in two of the three pairs a dependency moved, which rewrites the other half (8.3 MB) as well. The split saves 0.3 to 8.3 MB. It would also have to be made to resolve: Node finds `node_modules` by walking up from the importing file, which never enters a second archive. Integrity is not the obstacle. With `enableEmbeddedAsarIntegrityValidation`, Electron refuses any asar inside the bundle that has no entry in the Info.plist's `ElectronAsarIntegrity` (`shell/common/asar/archive.cc`), and electron-builder writes an entry for every `.asar` in Resources or brought by `extraResources` (`asar/integrity.ts`); `onlyLoadAppFromAsar` constrains where the app itself loads from (`shell/browser/app_package.cc`) and nothing else.
- **Stored.** The download becomes the blocks of the asar that changed, uncompressed: 8.8 to 20.0 MB. Of that, 4.4 to 4.9 MB is 530 to 590 files that each lose a block or two to a renamed import, 2.1 to 6.1 MB is the renderer's startup chunk, and 0.3 to 1.3 MB is the asar's own header. The zip grows by the 81 MB the asar no longer deflates away, and the zip is what a fresh install downloads in full for its first update, since there is no earlier zip in the updater's cache to build on. A zip made this way with electron-builder's `archive()` and `storedPaths` unpacks with `ditto` to the same bundle, symlinks and signature included.
- **Every file its own member.** Not available: `onlyLoadAppFromAsar` loads the app from `app.asar` alone. The figure is the changed files deflated one by one plus today's bytes outside the asar, before the timestamp cost of 5,300 more headers.

## What might come next

In the order of what each is worth per update:

- **Store the asar in the Mac zip**, as the Windows installer does: 10.7 to 21.6 MB less per update, 81 MB more for every full download. It needs `ArchiveTarget.ts` to pass `storedPaths` and the stored region to the blockmap, upstream or as a patch.
- **Stop the renames.** Chunk names that do not carry the hash of what they import (an import map, or stable names for vendor chunks) would take 4.4 to 4.9 MB off a stored update, and are what any file-level layout needs before it can work.
- **Give unchanged files the same modification time in every build**, 2.7 MB per update. Check first what reads those times: `folder-fingerprint.ts` and `skill-package-fingerprint.ts` tell a changed file by its size and time, and a packaged file whose time never moves would read as unchanged to anything like them.
- **A reproducible `Assets.car`**, 1.45 MB per update.
