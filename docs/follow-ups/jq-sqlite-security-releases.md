# Whether the bundled jq and sqlite3 need newer releases

**Status:** open · **Check after:** 2027-03-15 · **Last checked:** 2026-12-23

## What we're waiting to learn

The app ships `jq` on every platform and `sqlite3` on Windows for the agent's shell, each pinned to one release by version and hash (`apps/studio/scripts/download-data-tools.ts`). Both parse files people download, and both have had memory-safety fixes. Nothing updates the pins on its own, so this is the check that a fix has not shipped without us.

## The signal

- **A release after the pinned one** whose notes name a CVE, a memory-safety fix, or a wrong answer.
- No new release, or only features: nothing to do until the next check.

## Where to look

- jq: `gh api repos/jqlang/jq/releases --jq '.[] | "\(.tag_name) \(.published_at)"'`, and the `digest` of each asset for its sha256.
- SQLite: the release history and CVE pages on sqlite.org, and the download page for each file's SHA3-256.

## What each answer means

- **A security fix or a wrong answer fixed:** bump the version, the year in `SQLITE_URL` and every hash in `download-data-tools.ts`, and land it ahead of the next release build.
- **Feature releases only:** move **Check after** three months on.

## Result
