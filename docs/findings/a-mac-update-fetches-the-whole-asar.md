# A Mac update fetches the whole asar again

**Status:** the asar's part fixed in the build, checked 2026-12-26 on the released arm64 zips of 3.1.15 to 3.1.17: compressing it one packed file at a time takes an update from 58 to 31 MB and from 69 to 40 MB. A signed app updated through rewritten zips in [a test VM](#seen-in-an-installed-app). What is outside the asar, 15 to 21 MB of each, is open.

On macOS electron-updater downloads the blocks of the new zip that the last downloaded zip does not have (`MacUpdater.ts` and `differentialDownloader/downloadPlanBuilder.ts` in electron-updater). `app.asar` is one deflated member of that zip, and a deflate stream differs from its first changed byte to its end: each release measured below, from before the fix, fetched the whole member again, and a two-string edit fetched 23.4 of its 28.9 MB. The Windows installer stopped paying this when `nsis.differentialPackage: "store-asar"` stored the asar uncompressed ([the Windows differential follow-up](../follow-ups/windows-differential-update-failures.md)). electron-builder 26.18.1 has no such option for the Mac zip: `archive()` takes `storedPaths`, and only the NSIS target passes it, where `ArchiveTarget.ts` builds the zip without it and the blockmap with the default chunker.

## The fix

[`mac-update-zip.ts`](../../apps/studio/electron-builder/mac-update-zip.ts), electron-builder's `artifactBuildCompleted` hook, rewrites the asar's member with a full flush of the compressor at each packed file's offset. A full flush ends on a byte and forgets what came before, so a file's compressed bytes depend on that file alone, and one that did not change is the same bytes in every version. It is still one ordinary deflate stream. The hook then corrects the zip's sizes and offsets, builds the blockmap again with electron-builder's own chunker, and sets the hash and size the feed gets. It fails the build when the asar read back from the new zip is not the original's bytes.

The released arm64 zips, before and after rewriting both sides of each pair, by electron-updater's own `computeOperations`. All figures are MB.

| From, to | Downloaded before | After | Of it `app.asar` | Outside it | Zip before | After |
| --- | --- | --- | --- | --- | --- | --- |
| 3.1.15 to 3.1.16 | 58.0 | 30.9 | 16.0 | 14.9 | 268.9 | 272.3 |
| 3.1.16 to 3.1.17 | 69.3 | 40.1 | 19.2 | 20.9 | 274.7 | 278.2 |

The first update to a rewritten zip has an old one to build on and shares none of the asar with it: 3.1.16 as released to 3.1.17 rewritten downloads 72.8 MB.

Two variations buy little. Flushing only around files of 16 KB and up gives back 1.4 of the 3.5 MB the zip grows by and downloads 0.1 and 0.4 MB more. NSIS's finer 4/8/16 KB blocks over the asar's region save 1.1 and 1.4 MB and add 0.05 MB to the blockmap, which is fetched whole.

What was checked on those zips: `ditto -xk`, which is how Squirrel.Mac unpacks an update (`SQRLZipArchiver.m`), gives the same files, permissions, links and extended attributes as from the released zip; the app passes `codesign --verify --deep --strict`, `spctl` and `stapler validate`; the 3.1.17 one meets the designated requirement of 3.1.16, which is what Squirrel.Mac asks of an update; and following the updater's plan over the old zip and the new one rebuilds the new one to its hash.

electron-builder awaits the hook before it passes the zip on (`emitArtifactBuildCompleted` in its `packager.ts`), and the feed is written from the same `updateInfo` object once everything is built. It announces the blockmap before the zip, so packaging with `--publish` would upload the blockmap from before the rewrite; releases package with `--publish never` and upload the output folder. A feed with the wrong hash would stop every Mac's updates, so [`merge-mac-feeds.ts`](../../apps/studio/scripts/merge-mac-feeds.ts) checks each file against its hash before anything is uploaded.

## Seen in an installed app

Two signed and notarized builds of one preview, 3.1.17 and 3.1.18, on a macOS 15.8 VM. Each time the app downloaded the update, restarted itself into 3.1.18 and passed `codesign --verify --deep --strict`, `spctl` and `stapler validate`; Squirrel.Mac logged `Installation completed successfully`, and `Cannot download differentially` never showed.

| 3.1.17's zip in the updater's cache | The updater's own line |
| --- | --- |
| Rewritten | `Full: 297,021.36 KB, To download: 19,110.59 KB (6%)` |
| As electron-builder makes it, for a person's first update to a rewritten zip | `Full: 297,021.36 KB, To download: 69,808.52 KB (24%)` |
| None, as after a fresh install | a full download |

The two builds share their code, so these show that the path works and that the plan's figure is what is fetched; the table above is what a release saves. The second row's zip was packed again from the preview, since a released app has another identity and Squirrel.Mac refuses it the preview.

To run it again:

1. Run `preview.yml` for macOS with `update_test_version` set to a version above the branch's. It uploads two signed zips and neither blockmap nor feed.
2. Build each zip's blockmap with `buildBlockMap(zip, "gzip", "<zip>.blockmap")` from electron-builder's `app-builder-lib/out/targets/blockmap/blockmap.js`, and write a `latest-mac.yml` naming the second zip with the `sha512` and `size` that call returns.
3. Serve the zips, blockmaps and feed from one folder, by a server that answers a request for several ranges with `multipart/byteranges`, and with both zips named as electron-builder named them, since the updater finds the old blockmap by putting the running version in the new zip's name.
4. Unpack the first zip into `/Applications` with `ditto -xk`, and copy it to `update.zip` in `~/Library/Caches/<updaterCacheDirName>/`, the name in the app's `Contents/Resources/app-update.yml`, which each preview has its own of.
5. Start it with `open --env INSTRUMENT_TEST_UPDATE_FEED=<address>`, without `INSTRUMENT_TEST_COPY`, under which it never checks. Left alone, it installs the update by itself within a couple of minutes.

## What an update downloaded before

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

## What other layouts would have downloaded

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

- **Stop the renames.** Chunk names that do not carry the hash of what they import (an import map, or stable names for vendor chunks) would leave the renamed files alone from one release to the next: up to the renderer's 10.0 MB in the table above.
- **Give unchanged files the same modification time in every build**, by taking the time from the content as the zip is rewritten: 30.9 to 20.4 MB for 3.1.15 to 3.1.16 and 40.1 to 36.5 MB for 3.1.16 to 3.1.17, measured by writing each member's checksum into its header as its time. The unpacked app's files would then show made-up dates. Check first what reads those times: `folder-fingerprint.ts` and `skill-package-fingerprint.ts` tell a changed file by its size and time, so a time that did not move with the content would read as unchanged to anything like them.
- **A reproducible `Assets.car`**, 1.45 MB per update.
