# How the voice's download goes on people's computers

**Status:** open · **Check after:** two weeks after the first stable release that downloads the voice · **Last checked:** never

## What we're waiting to learn

The app downloads its speech model and 42 voices, 76 MB, in the background after the first launch ([how it works](../architecture/speech.md#getting-the-model)). We want to know that it is there by the time people press Listen, that it arrives on the networks people have, and that the installers are smaller by what it weighed.

**The mirror has to have the files first.** Run the "Sync download mirror" workflow once the change that pins them is on `main`. Until then every file comes from Hugging Face, which some offices block.

## The signal

- **The mirror:** `pnpm --filter @instrument-org/workspace script:check-download-mirror` names no speech file.
- **Failures:** in problem reports' logs, `Could not download the speech model and voices` is the background's and `Couldn't download the voice` is one a person waited on. Count the reports whose log reaches a minute past a launch too, since those are the ones that could have either line.
- **The size:** v3.2.0-beta.7 is the one published release with the voice packed in. The release after it should be about 64 MB smaller on every platform, near v3.2.0-beta.5.

| Installer | v3.2.0-beta.5 | v3.2.0-beta.7 |
| --- | --- | --- |
| Mac, Apple silicon, `.dmg` | 287 MB | 356 MB |
| Mac, Intel, `.dmg` | 308 MB | 377 MB |
| Windows x64, Setup | 415 MB | 481 MB |
| Linux x64, AppImage | 332 MB | 399 MB |
| Linux x64, `.deb` | 285 MB | 350 MB |
| Linux x64, `.rpm` | 239 MB | 302 MB |
| Linux arm64, AppImage | 317 MB | 383 MB |
| Linux arm64, `.deb` | 257 MB | 322 MB |
| Linux arm64, `.rpm` | 218 MB | 281 MB |

## Where to look

Problem reports (the `problem-reports` skill), and `gh release view <tag> --json assets`.

## What each answer means

- **No failures, or a few that a later try fixed:** what was expected. Close this.
- **The same failure on several computers:** read its words. A refused or reset connection is a network that blocks both hosts, and a wrong SHA-256 is a proxy that rewrites downloads.
- **People waiting on it, not failing:** the minute's wait or the Python base ahead of it is too long. Start it sooner.
- **The size did not drop:** the model is still packed. Look for `resources/speech` in the unpacked app.
