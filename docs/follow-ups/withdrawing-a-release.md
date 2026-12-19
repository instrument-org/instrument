# Whether a release can be withdrawn

**Status:** open · **Check after:** 2026-12-24, or the first release whose publish job has the "Keep the feeds this release replaces" step · **Last checked:** never

## What we're waiting to learn

The publish job keeps the feeds a release replaces in the bucket's `feeds/before-<version>/`, and `withdraw-release.yml` puts them back ([releasing.md](../architecture/releasing.md#withdrawing-a-release)). The script both run was checked against the live feeds, read-only. Neither the publish job's step nor the workflow has run, and the first time the workflow is needed is the worst time to find that it does not.

## The signal

- The publish job's "Keep the feeds this release replaces" step passed, and `https://releases.instrument.work/feeds/before-<version>/` holds each feed the release wrote and the Setup of each Windows channel it packed.
- `gh workflow run withdraw-release.yml -f version=<version>`, without `apply`, lists each of those feeds going back to the version before and exits clean.

## What each answer means

- **Both hold:** close this.
- **The step failed, or kept less than the release wrote:** fix it before the next release, since that release cannot be withdrawn.
- **The run without `apply` fails:** fix the workflow.

Running it with `apply` is never part of this check.
