# Whether a release can be withdrawn

**Status:** closed 2026-12-24: every release since 3.1.8-beta.0 kept its feeds, and the workflow lists them going back · **Last checked:** 2026-12-24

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

## Result

3.1.7, the first release with the step, kept nothing though the step showed green, since it carries `continue-on-error`; `b4688af8be` fixed it the same day. The 12 releases since kept every feed they wrote and each Windows channel's Setup, read from the job logs rather than the step's status. The workflow ran for 3.1.16 without `apply` and listed all 15 feeds going back to 3.1.15. Putting them back has never been tried.
