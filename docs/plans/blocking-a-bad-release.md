# Block a bad release

Status: dropped. Not built. A downloaded update installs within minutes of the person stepping away (a minute after the screen locks, fifteen without input) and on any quit, so by the time a release is known to be bad, few copies have it downloaded and not installed, and those are all a list could still stop; on macOS the system installs a downloaded build on quit whatever the app decides. Pointing a channel's update files back at the previous version ([withdrawing a release](../architecture/releasing.md#withdrawing-a-release)) already stops every copy that has not downloaded, on every version in use, with nothing new in the app. Kept so the idea is not proposed again on the same premise.

## Why

A release installs by itself on macOS and Windows once the person steps away, and on any quit after it has downloaded. Once a build is published, nothing takes it back: reverting the feed stops new downloads, but a copy already downloaded still installs, and the only lever left is a higher version, which a build that dies at launch cannot fetch ([the audit](../reviews/2026-12-17-launch-and-self-start-audit.md), finding E). The same gap is what a release published by someone who should not have been able to would use: every install takes it within hours and nothing says stop.

The cases this covers: a release that turns out to crash, lose data or lock people out, found minutes to hours after it went out, and a release that should never have been published at all.

## What it is

A list of versions no copy of the app installs, served by the reports service, which already answers each build about itself ([`GET /notices`](../architecture/auto-updater.md#a-build-that-stopped-updating)). The app reads the list wherever it decides about an update and never installs, downloads or keeps a version on it.

The list can only stop an install. It never names a version to install, never allows a downgrade and never changes which feed is read, so whoever can write it can at worst hold updates back until it is put right. It is served apart from the bucket the builds and their feeds are on, so writing to the bucket alone cannot clear it.

## The answer

`GET /releases/blocked`, with the `platform`, `arch` and `channel` the notices ask already sends:

```json
{ "blocked": [{ "version": "3.1.6" }, { "version": "3.2.0-beta.2", "platforms": ["win32"] }] }
```

An entry with no `platforms` holds everywhere. The app keeps the last answer in the machine state at the data folder's root with the time it was read, so a quit with no network still knows what the last check knew. Nothing is blocked until a first answer arrives, a failed read keeps the last answer, and an entry the app cannot parse is skipped, so the answer can grow.

## Where the app reads it

1. **With every check.** The poll (hourly, every 15 minutes while an update waits) reads the list beside the feed. A blocked version the feed offers reads as no update, so it is never downloaded. A blocked version already downloaded is discarded the way a stale one is, and the Update pill goes with it.
2. **Before an install.** `quitAndInstall` already checks the feed first, within `VERIFY_TIMEOUT_MS`; it reads the list in the same wait. `resolveInstallDecision` gains `blocked`, checked ahead of `install`: the staged build is discarded and nothing restarts. A list that cannot be reached in time decides from the kept answer, as an unreachable feed already leaves the decision to what is known, so an install the person asked for is never held up by the network.
3. **On an ordinary quit**, from the kept answer, since a quit cannot wait on the network:
   - Windows: the app starts Velopack's apply from its own `quit` event and does not start it for a blocked package.
   - Linux: `autoInstallOnAppQuit` goes off when the staged version becomes blocked.
   - macOS: Squirrel has the build by then and ShipIt installs it once the app is gone, whatever the app decides at quit. A blocked build has to be taken back from Squirrel when the list is read, and how is not known yet (stage 3).
4. **In every updater the app makes.** The list is read inside `createStudioAppUpdater`'s port, from the machine state and the network only, so an updater made with no workspace open reads it too.

A version on the list that is already running is outside this plan: the app keeps running, and what reaches it is the next release, as today. The notices answer is where such a build would be told about itself.

## Stages

1. **The service.** The endpoint, the store behind it, and a command that adds and removes a version. Each change is recorded with who made it and why.
2. **Check and install.** The port's read and the kept answer, `blocked` in `resolveInstallDecision` and in what a check may download, the discard, and the tests against the fake port: a blocked version offered, one already staged, one that becomes blocked between the pre-install check and the quit prompt, an unreachable list, and an answer with entries a build cannot read.
3. **The macOS spike.** On a signed build with an update staged by Squirrel, find what makes ShipIt install nothing on the next quit and leaves a later update able to stage: handing Squirrel a different build, removing its staged state, or nothing short of a relaunch. The outcome decides item 3's macOS line; if nothing works, a blocked build staged on a Mac stays installable on a plain quit and the list still stops every download and every install the app starts.
4. **On quit.** Windows and Linux, then macOS by what stage 3 found.
5. **The runbook.** [releasing.md](../architecture/releasing.md) says how a release is blocked, what blocking does not do (a copy already installed), and that the fix still ships as a higher version.

It ships to the beta channel first: a mistake here stops updates, which is the failure this plan is about.

## Not doing

- **A staged rollout.** It limits how many installs a bad build reaches, and slows every good one by the same amount. Worth another look once the list exists, since the same answer could hold a version back for a share of installs.
- **Reading a withdrawn release from the feed** (the feed now offers less than what is downloaded). A cached manifest at one edge reads the same as a release taken back, and each wrong guess throws away a download of the whole app.
- **Rolling an installed build back.** Downgrades stay off; a build that cannot start needs a way to the updater that does not depend on it starting (the same audit, finding D).
