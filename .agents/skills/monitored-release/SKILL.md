---
name: monitored-release
description: Cut, watch, and publish an Instrument release end to end — tag, push, monitor CI, handle a failed leg, write the notes, check what the agent is told about the app, verify the update feed. Use when asked to ship a release or a beta, or to carry one that is already building through to published.
---

# A monitored release

One agent drives this from the tag to the published notes, with nobody watching. The workflow runs about 15 minutes and there is nothing to do while it does, so the work is all in the preflight and in reading a failure correctly.

## Which release

Run from `apps/studio`:

| Command                       | Produces                            |
| ----------------------------- | ----------------------------------- |
| `pnpm tag:release:patch:beta` | next beta on the current patch line |
| `pnpm tag:release:minor:beta` | next beta on the next minor         |
| `pnpm tag:release:patch`      | stable patch                        |
| `pnpm tag:release:minor`      | stable minor                        |

Add `--version <x.y.z[-beta.n]>` to any of them to tag that exact version instead of the next one, for a release that skips ahead (a milestone beta). It must be greater than `apps/studio/package.json`'s version.

**A stable release rewrites every channel's update file that serves an older version.** `generateUpdatesFilesForAllChannels` is on, so publishing a stable build rewrites `beta.yml` and `alpha.yml` alongside `latest.yml`, unless that channel already serves something newer (`release-channels.ts`), which a stable cut behind the betas leaves alone. Which channels the Windows leg packs is decided when it runs, so a stable and a beta cannot be in flight together. Sequence them and let the first finish before tagging the second.

## Before you tag

Six checks. Skipping one is how a release ships something nobody tried, or fails twelve minutes in.

**1. Release what is on main.** The person coordinates the sessions and says when to cut. Don't message other sessions to hold, wait, resume or vouch for their work, and don't tag around a commit because its session asks. Everything on main is meant to ship, whichever session landed it: a commit that is large, new or just landed is checked and shipped, and only a failure you have seen keeps one out. The tag takes HEAD's tree, so uncommitted work stays out on its own; never touch another session's files. Read `git log <last tag>..HEAD`, so the notes and the report cover the other sessions' commits too.

**2. Pin the registry and the ad-blocking scripts.** The script refuses to tag unless `git log HEAD..origin/main` inside `registry/` is empty.

Check that the skills repo's main is green: a red submodule pin is a red release.

```bash
pnpm scripts:update-registry     # moves the pin to the skills repo's pushed main and commits it
```

The in-app browser's ad-blocking scripts are pinned too, and block-list rules that need a newer script do nothing until the pin moves:

```bash
pnpm --filter @instrument-org/studio content-blocking-scripts:update --dry-run
```

It says when there is no newer file that is a week old. When there is one, read what changed, run it without `--dry-run` and commit the files it wrote. Leave the pin for the next release when a newer commit reverted that file ("Too new to take" lists them) or the command refuses it; neither holds the tag. A refusal goes in the release report.

Then `pnpm --filter @instrument-org/workspace script:check-download-mirror`. A pinned file it lists as missing still downloads from its original host, so it doesn't hold the tag, but once the pins are on origin's main run the "Sync download mirror" workflow (`gh workflow run sync-download-mirror.yml`) so the release starts on the mirror.

**3. Verify in a separate worktree, not this one.** A green run in the shared checkout tests other agents' uncommitted edits, not what you are about to tag. Keep `<scratch>` short, such as `$WORKTREE_ROOT/<repo>/verify`: under a long path like a session's scratchpad, the background-process tests (`bash-background`, `background-jobs`, `device-file`) fail with `Called _unsafeUnwrap on an Err` and pass at the same sha from a short one.

```bash
git worktree add --detach <scratch>/verify <sha>
.claude/hooks/worktree-setup.sh <scratch>/verify
cd <scratch>/verify && pnpm check-and-test:ci --force
```

Do that run on a Mac. CI has none and landings run no tests, so nothing else runs every Mac-only test, and one that fails holds the tag. That run covers this platform alone, and a landing reaches main before CI has run on it, so CI has to pass on the same sha before you tag: it runs the Linux, Windows and browser tests, but of the Windows ones only the workspace package's, never Studio's. Start it alongside the local run. When main's own run on that sha finished, read that one; otherwise give the sha a run of its own, which a later push to main cannot replace:

```bash
gh run list --workflow ci.yml --commit <sha> --json databaseId,headBranch,status,conclusion
git push origin <sha>:refs/heads/land/release-<version>
node scripts/ci-state.ts --run land/release-<version> --wait # from the repo root, in the background: what failed and why, exit 0 only when it passed
git push origin --delete land/release-<version>
```

Run a failure once more with `gh run rerun <id> --failed`. One that fails again holds the tag until it is fixed, or until the person says to ship with it.

Nothing above runs Studio's own tests on Windows. When this computer's notes on other machines (the global agent instructions say where they are) name a `run-on-windows` helper, run them there from the verify worktree's `apps/studio` while the rest runs: `run-on-windows pnpm exec vitest run --maxWorkers=60% --project node --project dom`. Its results go in the release report and don't hold the tag. These tests hold on Windows, so read each failure as something a person on Windows would hit until the code says it is only the test, and name in the report the ones they would. When the PC is off or in use, go on without it and say so in the report.

**4. Read the whole result.** `--output-logs errors-only` prints nothing for a passing task, so read the final `Tasks: N successful, M total` line rather than reading a quiet log as a full run.

**5. Check what the agent is told about the app.** Start this while step 3 runs. It never holds the tag: what it finds goes in the release report, and only a finding that would have the agent tell people to do something harmful waits for a person. Take the range the notes use, from the last published release (`gh release list`) to HEAD.

- **Claims.** Read the range's diff of the hand-written files of `packages/workspace/system-skills/instrument-guide/` (`SKILL.md`, `window.md`, `chats.md`, `data.md`), `packages/workspace/src/model-text/`, and the app code those touch. Check each claim the changed lines make against the code as it stands. Then turn it around: for each change in the range a person would notice (a new menu item, a moved button, a setting), find the guide or prompt line that describes it, and say which ones no line covers or a line now gets wrong. `reference.md` and `places.md` are generated from the app, so they drift only where a generator's fixture never brings an item up (one shown only for some groups, pages or states): check the range's new menu items against `places.md`.
- **Gains the agent lacks.** For each thing a person can now do in the app, say whether the agent can do it or see it too: an `instrument` command (`packages/workspace/src/lib/capabilities/`), or a fact in what `instrument window list` prints. One the person has and the agent does not is a gap to name, not a bug.
- **The questions.** `ui-truth/questions.json` holds questions people ask about the app, each with the answer read off the code and the text it was read off. First keep the key current:

  ```bash
  node scripts/ui-truth.ts check --since <last release tag>
  ```

  An answer whose text is gone is out of date, and one whose files changed is listed. Read each listed answer against the code and correct it (and its `readOff`) in a commit of its own before asking, so the key never grades against the app as it was. Then ask a small model that has only the guide, one question at a time (about 3 seconds each):

  ```bash
  node scripts/ui-truth.ts ask --out <outside the repo>/ui-truth.md
  ```

  Grade each reply against the key: correct, partly, doesn't know, or wrong (a wrong place or name, or saying something isn't there when it is). For each wrong reply, ask that question again with `--guide-from <last release tag> --only <ids>`, which says whether this release made it wrong. Report every wrong reply, the ones new in this release first, with the guide line that misled it or the gap it fell into. "Doesn't know" is the guide being silent: count those, and name any that were answered before.

When a change adds something people will ask about, add a question in the same shape. Keep the set to questions a person would ask, with answers that can be read off the code.

**6. Check that every button takes a press.** A drag area under a control moves the window instead of pressing it, and neither a screenshot nor CI's smoke test shows that (`docs/findings/a-drag-area-under-a-screen-still-takes-the-press.md`). From the verify worktree, so it reads what you are about to tag, walk setup over a workspace, then sweep the app's screens on a workspace with a chat and a task, about three minutes:

```bash
scripts/studio-drive boot --purpose "release drag" --scenario quit-after-chatgpt
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/drag-audit.mjs --args '{"setup":true}' --scenario quit-after-chatgpt --quiet
scripts/studio-drive stop --scenario quit-after-chatgpt
scripts/studio-drive boot --purpose "release sweep" --workspace documents
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/sweep-screens.mjs --workspace documents --quiet
scripts/studio-drive stop --workspace documents
```

`clean: false` from the audit, or a `window drag` problem from the sweep, names the control and the drag area over it, and holds the tag: a button nobody can press is a broken release. A `not shown` or an exception from the sweep is a screen that did not open: open it yourself before tagging.

Booting the packaged app is CI's job, not yours. Past step 6, boot locally only when the release turns on something a boot would expose, and then use `studio-drive.mjs boot --purpose <purpose> --workspace <fixture>` for a disposable instance. Never drive an instance you did not start; someone is using it.

## Write the notes

Once a release is approved, write the notes and tag without stopping to show them; they go in the report afterward.

The notes go in before the tag, not after the build: the tag's message is the release notes. The workflow posts their summary line and the lead sentence of each section's first bullets to Slack, links the rest, and publishes them as the release body. Slack cannot be edited afterwards, so what the tag carries is what the channel reads.

1. Read `.agents/skills/release-notes/SKILL.md` for the range and the voice. It is user-invocable only, so read the file rather than invoking the skill.
2. End each `## What's new` feature that has a place in the app with a link that opens it, `[Open Help](https://instrument.work/open#screen/help)`, as that skill's step 6 says: the app turns it into a button under the feature. Check each name against `apps/studio/src/shared/instrument-screens.ts` (an app is `app/<slug>` from the catalog), since a guessed one opens nothing. A feature with no place gets no link.
3. Write the notes to a file outside the repo, and preview what Slack will show:

```bash
node apps/studio/scripts/release-summary.ts preview --tag v<version> --release-url <release page url> --notes <path> --commits <file of `git log --format='%h %s'` over the range>
```

The range runs from the last **published** release, not the last tag. A tag whose build failed never published, so its changes belong in the next tag's notes: carry them over rather than writing only what is new since the failed tag.

## Tag and push

From the verify worktree, so the tag is what you checked:

```bash
cd apps/studio && pnpm tag:release:patch:beta --notes <absolute path> --onto main
```

`--onto` names the branch on origin to release to, which a detached worktree has none of. Tagging from the primary checkout instead pushes every commit its local main holds that origin lacks, other sessions' unverified ones included. Afterward the primary checkout's main is behind origin's, and `scripts/land.sh` refuses every landing until it merges `origin/main`, so do that merge once the tag is pushed.

The script rebases the branch onto origin's, bumps `apps/studio/package.json`, commits that file alone as `release: vX.Y.Z` (anything another agent has staged stays out), creates the tag with the notes as its message, and pushes the branch and the tag together in one atomic push. Without `--notes` it still tags, and Slack and the release page fall back to the commits grouped by scope. The tag is what triggers the workflow.

The rebase brings in whatever reached origin since you verified. The script prints those commits; name them in your report as unverified.

If origin moves between the rebase and the push, the push is rejected, and the script deletes its unpushed tag, rebases the release commit, tags it again, and retries. GitHub can start a release run from the rejected push all the same: its jobs fail at checkout, since the tag names another commit, and it posts no Slack card, so watch the run whose sha is the tag's. Never fix a rejected release push with `git merge origin/main`: that leaves a merge commit on main. If the script gives up, HEAD is the untagged release commit and its error prints the tag-and-push command to run after you rebase by hand. Do not rerun the script, which would bump the version again.

A pushed tag cannot be moved. A mistake costs the next version number.

The script runs `git fetch origin --tags` without `--force` before it bumps anything, so a clone whose local tags disagree with origin's dies there with a wall of `would clobber existing tag` lines and no version change. Every such tag so far has been a leftover of a history rewrite: same tree, date, and message as origin's, a different sha, and not on `origin/main`. Confirm it on one tag: `git ls-remote origin refs/tags/<tag>` for origin's sha, then `git rev-parse <tag>^{tree} <sha>^{tree}` should print the same tree twice. Then `git show-ref --tags > <backup>` and `git fetch origin --tags --force`, and rerun. Tag refs live in the common git dir, so the force-fetch reaches every worktree of the clone.

## Watching

```bash
gh run list --workflow=release.yml --limit 3
node scripts/ci-state.ts --run <id> --wait # from the repo root, in the background
```

Five platform legs (macOS arm64 and x64, Windows x64, Linux x64 and arm64), about fifteen minutes. Each leg smoke tests the app it just signed, and **publishing is gated on every leg succeeding**, so a build that cannot start never reaches the update feed. The smoke test boots the packaged app, runs a bash command from inside the archive, and exercises the vendored binaries the sandbox shells out to.

`fail-fast: false`, so one leg's flake does not discard the other legs' artifacts. Re-run the failed jobs rather than the whole workflow.

- **Transient** — signing or notarization timeouts, runner networking, an artifact upload. `gh run rerun <id> --failed`.
- **Real** — a compile error, a failing test, a package the build cannot find. Fix it on the branch and cut a new tag. There is no way to reuse the number.

## Publish

A beta or alpha tag publishes immediately as a prerelease. **A stable tag lands as a draft**: the release page and the app's changelog stay hidden until someone publishes it, but the update feeds on releases.instrument.work serve the new version as soon as the workflow passes, so the build is shipped then. A stable release then reaches the `latest` channel's copies a share at a time over `ROLLOUT_HOURS` (24 when unset), and the Slack card says how far: [releasing.md](../../../docs/architecture/releasing.md#gradual-rollout). For a release that should reach every copy at once, such as one being announced, run `pnpm --filter @instrument/rollout rollout everyone <version>` in the internal repo as soon as `https://releases.instrument.work/rollout/latest.json` names the version, which is just before its feeds go up. Never run it earlier: until then that record is the previous release's, and replacing it sends that release to every copy, one still rolling out, paused or stopped included. Change a rollout only when told to.

Once a stable release is on the feed, [first-run-check.md](first-run-check.md) installs it as a new person would, on a clean macOS VM, the Windows test host and the Linux VM, and walks the first minutes of use.

While `docs/plans/winget-first-submission.md` is open, `winget.yml` submits nothing: on a stable release, say in the report where that plan's `Status:` line stands. Publishing a stable draft also starts `winget.yml`, which opens the winget-pkgs pull request for the version: `gh run list --workflow=winget.yml --limit 1`, and put the pull request's link (in the run's log) in the report. A failed run is retried with `gh workflow run winget.yml -f tag=v<version>`. The one-time setup, and submitting by hand, are in `docs/architecture/releasing.md#winget`.

The release body is the tag's notes followed by the **Full Changelog** and **Skills Changelog** compare links. Open it and check it rendered. A correction goes in with `gh release edit v<version> --notes-file <path>`, which reaches the release page and the app's changelog, but not the Slack post already made.

## What's new pictures

When asked to follow the release with What's new pictures or videos, the notes go out with words alone and the media follows once it is approved, so nobody waits on it before publishing.

1. Before tagging, put this note on its own line under the notes' `## What's new` heading. The app reads it, and Slack, GitHub and older builds show nothing of it:

   ```markdown
   <!-- whats-new
   status: pending
   -->
   ```

   While a release is pending, an open What's new page asks again every 10 minutes and fills in when the media lands. A day after publishing the app stops waiting and shows the words alone.

2. Once the release is published, post an Instrument page with the candidate features to show, and take only the ones approved. Take them from a clean room (the `studio-walkthrough` skill), then post a review page of the takes with each feature's line.
3. For each approved feature, make a still (JPEG or PNG) and, for one that moves, an H.264 MP4 with no sound (`render --plain`, cropped to what matters, about 1200 pixels wide). Upload them to the release bucket's `whats-new/<version>/` folder under names of lowercase letters, digits and dashes:

   ```bash
   wrangler r2 object put instrument-releases/whats-new/<version>/zoom.mp4 --file zoom.mp4 --content-type video/mp4 --remote
   ```

   They are served from `https://releases.tryinstrument.com/whats-new/<version>/`. Use that address in the notes: every build reads it, and only builds from 3.0 read `releases.instrument.work`. A retake goes up under a new name, since the edge may keep the old file a while.
4. Edit the notes: set the note to `status: ready`, and under each feature's bullet add its media in an HTML comment on an indented line of its own, a still alone or a still linked to its video:

   ```markdown
   - **Zoom into pictures.** Click a large picture to zoom in right where you clicked.

     <!-- [![Zoom into pictures](https://releases.tryinstrument.com/whats-new/2.0.11/zoom.jpg)](https://releases.tryinstrument.com/whats-new/2.0.11/zoom.mp4) -->
   ```

   The comment keeps the line out of builds older than What's new, which show a newer release's notes in their update card and would draw a blocked picture there. `gh release edit v<version> --notes-file <path>` reaches every app within about 5 minutes, and the app and the website read the comment and play the video.
5. If the follow-up is dropped, edit the note to `status: ready` with no media, and the features show as words.

## Verify the feed

```bash
for f in mac/beta-mac.yml mac/latest-mac.yml beta-linux.yml latest-linux.yml velopack/releases.beta.json velopack/releases.latest.json; do
  echo "$f: $(curl -s https://releases.instrument.work/$f | grep -oiE '"?version"?: ?"?[0-9][^",]*' | sort -u | tr '\n' ' ')"
done
```

The Mac feeds are JSON despite their `.yml` names, and a Velopack feed lists the channel's previous release beside the new one, so match the version field rather than a line number. The Velopack feeds are what installed Windows apps read, and `instrument.work/download` hands Windows `velopack/Instrument-latest-Setup.exe`.

The channel you cut shows the new version. Every other channel shows what it showed before, unless you cut a stable release. The Mac feeds at the bucket's root (`https://releases.instrument.work/latest-mac.yml`) are what Mac builds from before 3.0 read, and stay at the last of those builds whatever you cut ([releasing.md](../../../docs/architecture/releasing.md#the-mac-feeds)).

The publish job's "Keep the feeds this release replaces" step can fail without failing the run, and a release it kept nothing for cannot be withdrawn. Check the channel you cut:

```bash
curl -s https://releases.instrument.work/feeds/before-<version>/mac/<channel>-mac.yml | grep -oiE '"?version"?: ?"?[0-9][^",]*'
```

It shows the version that channel served before. A 404 goes in the report. These checks send no updater id, so the rollout Worker passes them the feed as it is. For a stable release, `curl -s https://releases.instrument.work/rollout/latest.json` names it with the hours it rolls out over, and a few made-up ids show the Worker holding it back:

```bash
for id in a b c d e f g h; do curl -s -H "x-user-staging-id: $id" https://releases.instrument.work/mac/latest-mac.yml | grep -oE '"version": "[^"]+"'; done
```

Within the first hour nearly every id gets the previous version, and more get the new one as the hours pass. Every id getting the new version at once, with no `held` in the record, goes in the report.

## Withdrawing one

While a stable release is still rolling out, `pnpm --filter @instrument/rollout rollout stop <version> --reason "<what is wrong, in a sentence>"` in the internal repo keeps it from every copy that has not taken it, and posts the reason to #releases. A release found to be bad comes off the feeds with `withdraw-release.yml`, run first without `apply` to see what goes back: [releasing.md](../../../docs/architecture/releasing.md#withdrawing-a-release) has the commands, what it reaches and what is left to do by hand. Withdraw before starting on the fix, and only when told to.

## Reporting it

Name the sha you verified and where you verified it, and which checks passed and failed. "Tests pass" from the shared checkout is not a claim about the tag. Name anything you left out and the failure that kept it out. Leave out talk of sessions holding or resuming. Then what step 5 found: claims the code no longer bears out, changes the guide doesn't cover, what the person gained that the agent did not, and the questions' tally with every wrong reply, the ones new in this release first.
