# What the everyday case costs the packaged smoke test

**Status:** open · **Check after:** 2027-01-18, after about five releases with it · **Last checked:** never

## What we're waiting to learn

The packaged smoke test drives a person's day in one launch: files renamed, moved and copied, a web page opened, a chat answered by a stand-in model, and the agent's process crashed and started again. It is there because a break only the finished app shows (f349cf3984) reached an alpha. It was approved on the condition that it adds little time to a release. The question is whether it stays that way, and which step grows when it doesn't.

## The signal

- The case's own line in the Smoke Test workflow's log and in each release leg's "Smoke test the packaged app" step: `moves files, opens a page and answers a chat, through a crash of the agent's process <N>ms`.
- `Everyday steps: connect <N>ms, window <N>ms, files <N>ms, page <N>ms, chat <N>ms, crash <N>ms`, which the case prints whether it passes or not. A step missing from the end is the one that failed.
- The step's whole time, and a release leg's `Smoke test attempt 1 failed` warning, which names a flake a retry hid.

The baseline on 2026-12-28, from the Smoke Test workflow, whose step also builds and packages the app (a release leg's does not). Seconds; "before" is four runs of the commits just under it, "after" three runs of the branch:

| System | The case | The step before | The step after |
| --- | --- | --- | --- |
| Linux | 10 (one run) | 254 to 304 | 139 (one run) |
| Windows | 13 to 16 | 116 to 164 | 171 to 178 |
| macOS | 17 to 22 | 366 (the one run that passed) | 383 to 394 |

Linux got faster because the same change stopped every launch in the smoke test waiting 30 seconds on Playwright's socket as it let the app go. Its other two runs with the case stopped partway at the runner's missing keyring. The packaging alone varies by more than the case takes, so read the case's own line, not the step's.

## Where to look

GitHub Actions for the repo: `gh run list --workflow smoke-test.yml` and `--workflow release.yml`, then `gh run view <id> --log`.

## What each answer means

- **Under a minute on every system, and no failure of its own:** close it.
- **Over a minute on one system:** the longest step of the `Everyday steps` line is the one to cut. `connect` and `window` are the app's launch, which every case pays, so a rise there is not this case's.
- **It fails and passes on the retry:** read the end of the app's log the failure prints. Fix the wait or the product; a longer timeout is not the fix.

## Result

Not checked yet.
