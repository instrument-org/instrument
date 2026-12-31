# What the voice model added to the download and the installed app

**Status:** open · **Check after:** the first published release that carries the voice model, and again once an update from that release to the next is out · **Last checked:** never

## What we're waiting to learn

Every build carries the speech model and its 42 voices ([how speech works](../architecture/speech.md)): 72 MB on disk, 64 MB zipped. We want the change each person sees: the installer, the installed app and what an update downloads, on every platform.

**The first release with the voice will be stopped by its size check.** [`check-download-sizes.ts`](../../apps/studio/scripts/check-download-sizes.ts) refuses an installer more than 10% larger than the last published one, and 64 MB is about 15% to 30% of these. The growth is meant, so allow that one tag, `gh variable set ALLOW_LARGER_DOWNLOADS --body <tag>`, and re-run the failed job. The limit stays as it is: the release after it is compared with the larger one.

## The signal

Compare the last release without the voice with the first one with it. When this was written the last one without it was v3.2.0-beta.5; take a later one if it shipped before the voice did.

| Installer | v3.2.0-beta.5 |
| --- | --- |
| Mac, Apple silicon, `.dmg` | 286.8 MB |
| Mac, Intel, `.dmg` | 307.8 MB |
| Windows x64, Setup | 414.8 MB |
| Linux x64, AppImage | 332.4 MB |
| Linux x64, `.deb` | 284.5 MB |
| Linux x64, `.rpm` | 238.8 MB |
| Linux arm64, AppImage | 316.6 MB |
| Linux arm64, `.deb` | 257.1 MB |
| Linux arm64, `.rpm` | 218.0 MB |

- **Installers:** `gh release view <tag> --json assets`, or the table the size check writes in the release run's summary.
- **The installed app:** each of the two unpacked or installed on one computer per platform, measured with `du -sh` on the app or the folder's size in File Explorer. Expect about 72 MB more, plus the engine's few.
- **What an update downloads:** the update that brings the voice, and the one after it, from the updater's lines in the log of a computer that took both, or from the two releases' blockmaps. The first has to fetch the model whole. The second should fetch none of it, since its files haven't changed.

## Where to look

The two GitHub releases and the release run's summary; the main log of one test computer per platform that updates rather than reinstalls.

## What each answer means

- **About 64 MB more per installer, and later updates no larger than before:** what was expected. Record the numbers here and close this.
- **Much more than that:** something else came along. List both packages' files by size.
- **Later updates fetch the model again:** its files are not lined up between builds, as `releasing.md` describes for the Mac zip. Fix the packaging, since everyone pays for it at every update.
