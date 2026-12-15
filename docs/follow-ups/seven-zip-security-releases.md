# Whether the bundled 7-Zip needs a newer release

**Status:** open · **Check after:** 2027-03-15 · **Last checked:** 2026-12-14

## What we're waiting to learn

The app ships 7-Zip as its zip extractor on every platform and as the agent's `7z` command, pinned to one release by version and sha256 (`apps/studio/scripts/download-7zip.ts`). 7-Zip parses archives people download, and has had real security fixes in recent years: a Mark of the Web bypass on Windows, a symlink path escape on Linux, a flaw in its zstd decoder. Nothing updates the pin on its own, so this is the check that a fix has not shipped without us.

## The signal

- **A 7-Zip release after the pinned one** whose notes (`History.txt` in the release, or the 7-Zip site's history page) name a vulnerability, a CVE, or a fix in archive parsing, path handling or symlinks.
- **A CVE naming 7-Zip** at a version at or above the pin.
- No new release, or only feature releases: nothing to do until the next check.

## Where to look

- `gh api repos/ip7z/7zip/releases --jq '.[] | "\(.tag_name) \(.published_at)"'` for releases, and the `digest` of each asset for its sha256.
- The NVD search for "7-Zip".

## What each answer means

- **A security fix:** bump `RELEASE` and every asset's sha256 in `download-7zip.ts`, taking the hashes from the release's own `digest`, and land it ahead of the next release build.
- **Feature releases only:** move **Check after** three months on.

## Result
