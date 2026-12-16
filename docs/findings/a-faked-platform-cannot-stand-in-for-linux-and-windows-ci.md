# A faked `process.platform` on a Mac cannot stand in for Linux and Windows CI

**Status:** closed as not workable, measured 2026-12-16. The off-Mac result still comes only from CI, after the push.

Landing checks run on the Mac that lands, and node tests also run on Linux and Windows in CI. A test whose answer depends on `process.platform` can therefore pass every local check and turn all eight Tests shards red after the push. That happened when the app directory began leaving Mac-only apps out off the Mac: 17 tests in 8 workspace files read the directory through `getAppCatalog()` and failed on both other platforms for 16 CI runs in a row, behind an unrelated browser test failure that had already made main red.

The idea measured here was a cheap local check: run the workspace suite on the Mac with `process.platform` set to `win32` and then `linux`, and fail the landing on anything that breaks.

## What the run showed

A setup file set `process.platform` in `beforeAll` and restored it in `afterAll`, merged into the package's config, over the whole workspace suite (651 files, 11,728 tests) on a tree where CI's 17 failures were already fixed.

| Faked as | Files failed | Tests failed |
| -------- | ------------ | ------------ |
| `win32`  | 90 of 651    | 515          |
| `linux`  | 64 of 651    | 432          |

One of the Linux failures was real and had nothing to do with the platform: a test that also failed on the Mac unfaked. None of the rest is a failure CI reports. The largest groups:

- **Programs built for the real platform.** Code picks a native program by `process.platform` and the Mac has only its own: `@agent-browser/<platform>` (about 70 tests each way), `@vscode/ripgrep` (16), the Linux and Windows sandboxes (about 80 tests as Linux report that no sandbox is available).
- **Real paths and a real file system.** Path handling switches to the other platform's rules while every path under it is still a Mac path: `cwd` rejections, exit codes, permission rules over folders, case sensitivity.
- **Tests that skip or branch by platform**, which then run a branch the machine cannot serve.

Setting the platform earlier, at the setup file's import, catches module-level reads that the `beforeAll` form misses (a top-level `getAppCatalog()`), but imports of platform packages then fail outright and the file never runs.

So the signal is about 1 real failure in 30 at best, and the check would be switched off within a day. Narrowing it to a hand-kept list of "pure" files moves the problem to keeping the list.

## What holds up instead

- A test of behavior that belongs to one platform pins it: `stubPlatform` (`packages/workspace/src/test/helpers/stub-platform.ts`) with `onTestFinished`, or `afterAll` at file level when the read is at module level. A test that should hold on every platform asserts something that does.
- `scripts/land-checks.sh after-push` reports what a push turned red in CI to the session that pushed. It only helps while main is otherwise green: a new break behind a standing red one reads as more of the same, which is how 17 failures went 16 runs unnoticed.
- The faked run stays useful by hand for one file: when a test reads the directory or another pure function of `process.platform`, running that file with the platform faked reproduces CI's failure locally in seconds.
