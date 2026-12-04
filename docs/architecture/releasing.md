# Releasing

Where a build comes from and where it goes. [auto-updater.md](auto-updater.md) is the consumer side of the same pipeline: this doc ends where that feed begins.

## Cutting one

`pnpm tag:release:patch` from `apps/studio`, or `:minor`, each with a `:beta` variant, and `tag:release:minor:alpha`, runs [`tag-release.ts`](../../apps/studio/scripts/tag-release.ts). It fetches tags, verifies the `registry` submodule has nothing newer on its remote (the pointer a tag captures is the bundled content that ships), rebases the current branch onto origin's, bumps `apps/studio/package.json`, commits that file alone as `release: vX.Y.Z`, tags it, and pushes the branch and the tag in one atomic push; the tag is what starts the build. When origin moved in between, the push is rejected and the script deletes the unpushed tag, rebases the release commit, tags it again, and retries, so the branch never takes a merge commit and the tag is always on it. `--no-push` stops after tagging.

## What the tag starts

[`release.yml`](../../.github/workflows/release.yml) matches `v*.*.*` and fans out over five targets: Linux x64 and arm64, Windows x64, macOS x64 and arm64. Each Mac architecture builds on its own runner and writes its own update manifests, one per channel, listing only its own files; the leg names them `<channel>-mac.<arch>.yml`, and the publish job merges each pair into one `<channel>-mac.yml` listing both ([`merge-mac-feeds.ts`](../../apps/studio/scripts/merge-mac-feeds.ts)), from which electron-updater picks the zip for the Mac it runs on. The merge puts those feeds in the bucket's `mac/` folder with the zips, DMGs and blockmaps they name, and fails the job, before any upload, when a leg's manifest is missing, the legs' versions differ, a file a feed names is missing, or a Mac feed would be left at the bucket's root. See [The Mac feeds](#the-mac-feeds) for why. The matrix deliberately does not fail fast: a leg left to finish keeps its artifacts across re-runs, while a canceled one has to be rebuilt. Each leg smoke tests the app it just packaged and signed, so what is tested is what ships, Intel included. Before it builds, each leg pulls the offer someone signed out gets from the platform API into the copy the app ships, which a window shows until the server answers ([`pull-billing-offer.ts`](../../apps/studio/scripts/pull-billing-offer.ts)); a leg fails when the server gives no answer, or one the build's contract can't read. Publishing is gated on the matrix as a whole. [`smoke-test.yml`](../../.github/workflows/smoke-test.yml) runs the same test on demand against an unsigned build of its own.

## Where the artifacts go

To S3 first, which is what ships. The publish job syncs the installers and the electron-updater manifests (`latest.yml`, `latest-linux*.yml`, `mac/latest-mac.yml`, and the channel variants) into the `instrument-releases` bucket named in [`electron-builder.ts`](../../apps/studio/electron-builder.ts), at the endpoint held in the `BUILDER_PUBLISH_S3_ENDPOINT` repository variable. The bucket answers at `releases.instrument.work` and at `releases.tryinstrument.com`, the host builds from before 3.0 read.

### The Mac feeds

Squirrel.Mac installs an update only when it satisfies the running app's designated requirement, which names the bundle identifier. 3.0 changed it from `com.finalpoint.instrument` to `com.oldhabit.instrument` (`APP_BUNDLE_ID`), so a build from before 3.0 would download every later build and fail to install it, every time. The Mac feeds are kept apart by where they are:

- Builds from before 3.0 read the bucket's root: `<channel>-mac.yml`, and `latest-x64-mac.yml` for Intel installs from before the shared feed. Nothing writes those any more, so they stay at the last build with the old identifier, which those builds install and then find nothing newer.
- Builds from 3.0 on read `mac/<channel>-mac.yml` (`MAC_UPDATE_FEED_URL`), and the zips beside it, which only the publish job's merge writes. electron-updater resolves a feed's file names against the feed's own folder, and looks for the installed version's blockmap there by the same name, so a build downloads only what changed once the release it runs is in the folder too.

A person on a build from before 3.0 moves by downloading 3.0 and installing it over the app. Its data folder is named for the product, so chats, settings and sign-ins stay; macOS asks once to let the new identity read the keychain's Instrument Safe Storage item, and asks again for the privacy grants it keys by bundle identifier (notifications, contacts, calendars, automation, protected folders). Once 3.0 has been out a week the reports service's stuck-build notice offers that download to builds still behind it ([auto-updater.md](auto-updater.md#a-build-that-stopped-updating)).

Before anything of the app loads, a packaged Mac build runs `instrument-keychain-check` ([`keychain-check.ts`](../../apps/studio/src/electron-main/lib/keychain-check.ts), source in `apps/studio/native/mac-helper/keychain-check/`), which sits in `Contents/MacOS` signed with the app's own identifier and team (`electron-builder/mac-sign.ts`), so the Safe Storage item takes it for the app. The last 2.x build hands that item to 3.0 before it installs it, keeping the password in a stash item ("Instrument Safe Storage Handoff") while it deletes the item and adds it again trusting both apps; whenever the helper finds a stash, it puts the item back from it, as 2.x's own `--restore` does, since Chromium mints a new key when it finds no item. It then reads the item with keychain interaction off, which fails at once rather than asking, and says whether this app reads it silently. When the item is there and reading it would ask (an install from the website with no handoff, a failed one, another user on the Mac), the keychain guide ([`keychain-guide.ts`](../../apps/studio/src/electron-main/windows/keychain-guide.ts)), a native alert since any window of the app's reads the keychain as it opens, comes up before the launch's first safeStorage read, asks for Always Allow, and puts up the prompt; after a Deny it offers Ask again, which relaunches, or Start without them. A restore, or a run that couldn't tell, goes to `instrument-3-install.log` in userData.

Windows (Velopack, and the NSIS bridge) and Linux kept their identity, so their feeds are where they were and every build reads them.

The GitHub release then gets the installers a person downloads, beside each leg's source maps: both DMGs, the AppImages, debs and rpms, and the Velopack Setup for the release's own channel, renamed `Instrument-win-<version>-x64-Setup.exe` to match the others. The update feeds, the Mac zips, the NSIS installer and the Velopack packages stay on S3 alone, since only an installed app reads them. Releases here are immutable, so everything is attached while the release is still a draft.

### Windows: Velopack

Windows installs and updates through [Velopack](https://github.com/velopack/velopack), not electron-builder's NSIS installer. The Windows leg still runs electron-builder, which signs the app and leaves it unpacked in `win-unpacked/`, and then [`velopack-pack.ts`](../../apps/studio/scripts/velopack-pack.ts) packs that folder with `vpk`, once per channel the version is released on (a stable release on `latest`, `beta` and `alpha`; a beta on `beta` and `alpha`; an alpha on `alpha`, as electron-builder's update files are), leaving out a channel whose feed already serves a newer version, as a stable cut behind the betas would otherwise move the beta channel back to it. The publish job does the same to electron-builder's update files ([`release-channels.ts`](../../apps/studio/scripts/release-channels.ts)). For each channel it first downloads that channel's previous release from the feed, so the package comes with a delta from it, then writes the full package, the delta, the channel's `Instrument-<channel>-Setup.exe`, and `releases.<channel>.json`. `vpk` signs every executable in the package that is not signed already, Velopack's own `Update.exe` and launcher included, through the same cloud HSM (`--signTemplate` running [`win-sign-file.js`](../../apps/studio/electron-builder/win-sign-file.js)), and the leg's signature check covers the Setups too. `vpk` is the version of the `velopack` package the app loads, which the workflow reads from `apps/studio/package.json`, since the `Update.exe` a package carries is `vpk`'s and has to speak the SDK's protocol. The packages carry `WINDOWS_APP_USER_MODEL_ID` as their shortcuts' AppUserModelID, which the app sets for itself and Windows matches toasts by. It is the bundle identifier from before 3.0, kept on Windows because the shortcuts an install already made carry it.

The leg uploads them under `velopack/`, and the publish job syncs that folder to the bucket's `velopack/` with the rest, holding `releases.*.json` back with the `.yml` manifests until everything they name is there. `releases.<channel>.json` lists the releases in the folder the leg packed: the channel's previous release and this one. An app further behind finds no delta from its version and downloads the full package.

The NSIS installer and `latest.yml` are still built and published, for the move: an install made before Velopack updates through electron-updater to the newest NSIS build, and that build, finding itself installed by NSIS, moves to the Velopack install (`update-bridge.ts`, [auto-updater.md](auto-updater.md#windows-velopack)). Both keep the app's data under its product name in AppData, so nothing moves with it. The NSIS installer's uninstall entry is keyed by electron-builder's `appId`, which on Windows is `WINDOWS_APP_USER_MODEL_ID`, so a newer NSIS build updates the install it finds rather than adding a second one. The NSIS half can stop once no install older than the first Velopack release is left to update.

There is no Windows arm64 build. Windows on ARM runs the x64 app under emulation, so a gap only it shows is a known one rather than a bug to chase, and an ARM VM cannot stand in for x64 hardware when checking how Windows draws.

## The draft, and why the build is already live

That sync is the release. Once the manifests land, every running app can see the new version and will offer it.

Builds that overlap can finish in either order, so a build behind a higher version of its own channel (stable, beta or alpha) skips publishing and leaves the feeds alone, and its commits roll into the next release's notes. A stable release counts only stable tags, since one is often cut from a commit behind the betas. A higher tag whose run failed or was canceled does not count. Re-running the workflow publishes the tag anyway.

A stable release is created as a draft anyway, because the GitHub release exists for the notes rather than the bits. A draft is invisible to the unauthenticated GitHub API, and the app reads release bodies back through it to show the changelog for the build someone is running, so the notes reach users only once the draft is published. Publishing is not what ships the build, and leaving it drafted holds nothing back except the notes.

Prereleases are published immediately for the same reason read the other way: beta users need the notes, and `prerelease: true` keeps them off the "Latest" badge and lets stable clients filter them out.

## Winget

Stable releases go to the Windows Package Manager as `OldHabit.Instrument` (`winget install OldHabit.Instrument`); betas and alphas never do. Publishing a stable release's draft starts [`winget.yml`](../../.github/workflows/winget.yml), since the draft's Setup can't be downloaded until then. It runs [Komac](https://github.com/russellbanks/Komac), pinned by version and checksum, which downloads the release's `Instrument-win-<version>-x64-Setup.exe`, carries the previous version's manifests forward, and opens a pull request in [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) from a fork, as the account behind the `WINGET_TOKEN` secret. Microsoft's validation and moderators merge it, and until then `winget` still offers the previous version. Running the workflow by hand with a tag retries one. Without `WINGET_TOKEN` the workflow does nothing.

The manifest describes the Velopack Setup: an `exe` installer, scoped to the user, silent with `--silent` (which also skips launching the app), installing to `%LocalAppData%\Instrument`. Velopack writes the uninstall entry under `HKCU` keyed by the package id `Instrument`, with `Old Habit Software, LLC` (`COMPANY_NAME`, vpk's `--packAuthors`) as its publisher, so the package id is the manifest's `ProductCode`. A Setup from before 3.0 names Finalpoint, LLC instead, so the package's first version is a 3.0 release or later. An installed app updates itself through Velopack whatever installed it, and `winget upgrade` reads the version that entry shows.

Komac only adds versions to a package winget-pkgs already has, so the package's first version goes in by hand from [`apps/studio/winget/`](../../apps/studio/winget/), templates that differ by release only in version, Setup URL and SHA-256. Once the package is in winget-pkgs, its manifests there are the ones that count: a moderator's fix lands there and Komac keeps it. To submit by hand (the first version, or replacing one):

1. An account that will open the pull requests (a bot account, or a person's) forks microsoft/winget-pkgs, and makes a classic personal access token with the `public_repo` scope.
2. `node apps/studio/scripts/winget-manifests.ts --tag v<version>` writes the manifests for a published stable release and prints their folder.
3. Optionally, on a Windows machine, `winget validate --manifest <folder>`, then `winget install --manifest <folder>` after `winget settings --enable LocalManifestFiles` from an administrator shell.
4. `GITHUB_TOKEN=<token> komac submit <folder>`, or on Windows `wingetcreate submit --token <token> <folder>`. On a first pull request from that account, the Microsoft CLA bot asks for the CLA to be accepted on it.
5. Once it is merged, the token goes in the repository's `WINGET_TOKEN` secret. The workflow pushes to the token account's own fork; when the fork is somewhere else, the repository variable `WINGET_FORK_OWNER` names its owner.

## The notes

The notes travel in the tag. `tag-release.ts --notes <file>` makes them the annotated tag's message, written with the `release-notes` skill before tagging: a one-line summary, then bullets grouped by product area, each led by one short sentence. The publish job reads that message back and uses it twice:

- **Slack** gets a card with the version and the summary line, and a thread reply with the full notes, the change counts and a link to the release. A stable release's card is tagged "Notes in draft" with a button to review the draft, and the thread asks someone to publish it. When the release is published or unpublished, whoever does it, [`release-card.yml`](../../.github/workflows/release-card.yml) redraws the card to match, using the channel and `ts` the publish job kept as its `slack-card` artifact. [`release-summary.ts`](../../apps/studio/scripts/release-summary.ts) builds both, deterministically and with no model.
- **The release body** is the notes followed by the compare links, and is what the app shows as the changelog.

A `## What's new` section, when the notes have one, holds the features the app's What's new page leads with, each a bullet led by its name in bold. Their pictures and videos can follow after publishing: an HTML comment under the heading says `status: pending` until they are in, then `status: ready`, and each feature's media is an HTML comment on a line under its bullet, holding a still or a still linked to an MP4, so a build older than What's new, which shows a newer release's notes in its update card, never draws it. The files live in the release bucket's `whats-new/<version>/` folder, the one place the app loads them from, so GitHub's list of release files stays the installers. Notes name them on `releases.tryinstrument.com`, which every build reads; builds from 3.0 also read them on `releases.instrument.work` (`WHATS_NEW_MEDIA_URLS`). Editing the release with `gh release edit` reaches every app within about five minutes. A release still pending a day after publishing reads as words alone. The `monitored-release` skill has the steps.

A feature's bullet may end with one link to try it, written as a link to the website's open page carrying the app's address (`[Open Help](https://tryinstrument.com/open#screen/help)`), since GitHub shows an `instrument://` link as plain text. Notes keep the open page on tryinstrument.com, which redirects to instrument.work on the web and which every build reads as the app's address; only builds from 3.0 read instrument.work's. On GitHub the website hands it to the app or offers the download; in the app it becomes a button under the feature ([deep links](deep-links.md)). A build older than that button draws the link as its raw Markdown, so links go into a release's notes, and into older releases' notes, only once a release carrying the button is out. The `release-notes` skill says which addresses to use.

The job re-fetches the tag before reading it, because `actions/checkout` rewrites a pushed annotated tag as a lightweight one and the message would read as empty.

A tag cut without notes still ships. The card says so, and its Slack thread lists the range's commits grouped by scope with the plumbing scopes (`dx`, `docs`, `lint` and the like) dropped, and the body is the commit list, with a `Skills` section when the registry pointer moved.

The range starts at the last published release, so a tag whose build failed folds into the next one. Its notes have to as well: the next tag's notes cover everything since the last release anyone could install.

## Which build someone was running

Feedback sent from the app names its version, so trust that first. For feedback from anywhere else (Slack, email, a call), a timestamp narrows it down. The tags are the release history, with their notes as the message:

```sh
git fetch --tags
git tag -l 'v*' --sort=-creatordate --format='%(creatordate:iso) %(refname:short)'
git tag -n99 v2.0.0-beta.130   # that release's notes
```

A tag's date is when it was cut, not when it reached anyone: the build lands in the feed only once every leg finishes. `gh release list --json tagName,publishedAt,isPrerelease` gives the publish time, the moment the feed moved. Stable releases stay drafts, so for those the tag's build run finishing is the moment.

That gives the newest build someone could have had at that time, not the one they had. An install updates when it next checks the feed and restarts ([auto-updater.md](auto-updater.md#restarting-while-the-app-is-not-in-use)), so someone may be several releases behind, and stable and beta users were on different lines. When the version matters, ask for it.
