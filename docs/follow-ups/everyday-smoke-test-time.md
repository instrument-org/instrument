# What the everyday case costs the packaged smoke test

**Status:** open · **Check after:** 2027-01-18, after about five releases with it · **Last checked:** never

## What we're waiting to learn

The packaged smoke test drives a person's day in one launch: files renamed, moved and copied, a web page opened, a chat answered by a stand-in model, and the agent's process crashed and started again. It is there because a break only the finished app shows (f349cf3984) reached an alpha, and it was approved on the condition that it adds little time to a release. The question is whether it stays that way, and which step grows when it doesn't.

## The signal

- The case's own line in the Smoke Test workflow's log and in each release leg's "Smoke test the packaged app" step: `moves files, opens a page and answers a chat, through a crash of the agent's process <N>ms`.
- `Everyday steps: connect <N>ms, window <N>ms, files <N>ms, page <N>ms, chat <N>ms, crash <N>ms`, which the case prints whether it passes or not. A step missing from the end is the one that failed.
- The step's whole time, and a release leg's `Smoke test attempt 1 failed` warning, which names a flake a retry hid.

## Where to look

GitHub Actions for the repo: `gh run list --workflow smoke-test.yml` and `--workflow release.yml`, then `gh run view <id> --log`.

## What each answer means

- **Under a minute on every system, and no failure of its own:** close it.
- **Over a minute on one system:** the longest step of the `Everyday steps` line is the one to cut. `connect` and `window` are the app's launch, which every case pays, so a rise there is not this case's.
- **It fails and passes on the retry:** read the end of the app's log the failure prints. Fix the wait or the product; a longer timeout is not the fix.

## Result

Not checked yet.
