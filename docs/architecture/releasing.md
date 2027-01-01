# Releasing

Where a build comes from and where it goes. [auto-updater.md](auto-updater.md) is the consumer side of the same pipeline: this doc ends where that feed begins.

## Cutting one

`pnpm tag:release:patch` from `apps/studio`, or `:minor`, each with a `:beta` variant, and `tag:release:minor:alpha`, runs [`tag-release.ts`](../../apps/studio/scripts/tag-release.ts). It fetches tags, verifies the `registry` submodule has nothing newer on its remote (the pointer a tag captures is the bundled content that ships), rebases the current branch onto origin's, bumps `apps/studio/package.json`, commits that file alone as `release: vX.Y.Z`, tags it, and pushes the branch and the tag in one atomic push; the tag is what starts the build. When origin moved in between, the push is rejected and the script deletes the unpushed tag, rebases the release commit, tags it again, and retries, so the branch never takes a merge commit and the tag is always on it. `--no-push` stops after tagging.

## What the tag starts

[`release.yml`](../../.github/workflows/release.yml) matches `v*.*.*` and fans out over five targets: Linux x64 and arm64, Windows x64, macOS x64 and arm64. Each Mac architecture builds on its own runner and writes its own update manifests, one per channel, listing only its own files; the leg names them `<channel>-mac.<arch>.yml`, and the publish job merges each pair into one `<channel>-mac.yml` listing both ([`merge-mac-feeds.ts`](../../apps/studio/scripts/merge-mac-feeds.ts)), from which electron-updater picks the zip for the Mac it runs on. The merge puts those feeds in the bucket's `mac/` folder with the zips, DMGs and blockmaps they name, and fails the job, before any upload, when a leg's manifest is missing, the legs' versions differ, a file a feed names is missing or isn't the one its hash describes, or a Mac feed would be left at the bucket's root. See [The Mac feeds](#the-mac-feeds) for why. The matrix deliberately does not fail fast: a leg left to finish keeps its artifacts across re-runs, while a canceled one has to be rebuilt. Each leg smoke tests the app it just packaged and signed, so what is tested is what ships, Intel included. Each Mac leg also opens every DMG and zip it wrote and fails unless `spctl` accepts the app inside as notarized and `stapler validate` passes it ([`verify-mac-notarization.ts`](../../apps/studio/scripts/verify-mac-notarization.ts)), since packaging skips notarization without failing when the `APPLE_NOTARIZATION_ENABLED` repository variable is not `true`; the DMG itself is not signed or stapled, which Gatekeeper allows. Before it builds, each leg pulls the offer someone signed out gets from the platform API into the copy the app ships, which a window shows until the server answers ([`pull-billing-offer.ts`](../../apps/studio/scripts/pull-billing-offer.ts)); a leg fails when the server gives no answer, or one the build's contract can't read. Publishing is gated on the matrix as a whole. Before any upload, the publish job also compares each installer with the last published release's and fails when one is missing or more than 10% larger ([`check-download-sizes.ts`](../../apps/studio/scripts/check-download-sizes.ts)), since files packed by mistake change nothing else a check looks at; growth that is meant goes through by setting the `ALLOW_LARGER_DOWNLOADS` repository variable to the tag and re-running the job. [`smoke-test.yml`](../../.github/workflows/smoke-test.yml) runs the same test on demand against an unsigned build of its own.

## Where the artifacts go

To S3 first, which is what ships. The publish job syncs the installers and the electron-updater manifests (`latest.yml`, `latest-linux*.yml`, `mac/latest-mac.yml`, and the channel variants) into the `instrument-releases` bucket named in [`electron-builder.ts`](../../apps/studio/electron-builder.ts), at the endpoint held in the `BUILDER_PUBLISH_S3_ENDPOINT` repository variable. The bucket answers at `releases.instrument.work` and at `releases.tryinstrument.com`, the host builds from before 3.0 read.

Beside them goes `contents/<version>.json`, the packages and programs the release contains, its skills' included, with the platforms each is on. Each leg writes its part as it packages ([`app-contents.ts`](../../apps/studio/electron-builder/app-contents.ts)), never into the app, and the publish job joins them ([`merge-contents.ts`](../../apps/studio/scripts/merge-contents.ts)). The team's reports Worker compares it with published vulnerabilities. A program added to the app that no npm package names goes in `PROGRAMS` there, or nobody hears about its bugs. LibreOffice, which the app downloads when it first needs it, isn't in the list, and neither are gawk, sed and PDFium, whose bugs no source the Worker reads has.

Before anything is uploaded the job signs the Linux feeds, and fails if it can't ([the Linux feed key](#the-linux-feed-key)).

### The Mac feeds

Squirrel.Mac installs an update only when it satisfies the running app's designated requirement, which names the bundle identifier. 3.0 changed it from `com.finalpoint.instrument` to `com.oldhabit.instrument` (`APP_BUNDLE_ID`), so a build from before 3.0 would download every later build and fail to install it, every time. The Mac feeds are kept apart by where they are:

- Builds from before 3.0 read the bucket's root: `<channel>-mac.yml`, and `latest-x64-mac.yml` for Intel installs from before the shared feed. Nothing writes those any more, so they stay at the last build with the old identifier, which those builds install and then find nothing newer.
- Builds from 3.0 on read `mac/<channel>-mac.yml` (`MAC_UPDATE_FEED_URL`), and the zips beside it, which only the publish job's merge writes. electron-updater resolves a feed's file names against the feed's own folder, and looks for the installed version's blockmap there by the same name, so a build downloads only what changed once the release it runs is in the folder too. For that to be little, packaging rewrites each zip so a file of the app that did not change is the same bytes in every version ([`mac-update-zip.ts`](../../apps/studio/electron-builder/mac-update-zip.ts), [measured](../findings/a-mac-update-fetches-the-whole-asar.md)).

A person on a build from before 3.0 moves by downloading 3.0 and installing it over the app. Its data folder is named for the product, so chats, settings and sign-ins stay; macOS asks once to let the new identity read the keychain's Instrument Safe Storage item, and asks again for the privacy grants it keys by bundle identifier (notifications, contacts, calendars, automation, protected folders). Once 3.0 has been out a week the reports service's stuck-build notice offers that download to builds still behind it ([auto-updater.md](auto-updater.md#a-build-that-stopped-updating)).

Before anything of the app loads, a packaged Mac build runs `instrument-keychain-check` ([`keychain-check.ts`](../../apps/studio/src/electron-main/lib/keychain-check.ts), source in `apps/studio/native/mac-helper/keychain-check/`), which sits in `Contents/MacOS` signed with the app's own identifier and team (`electron-builder/mac-sign.ts`), so the Safe Storage item takes it for the app. The last 2.x build hands that item to 3.0 before it installs it, keeping the password in a stash item ("Instrument Safe Storage Handoff") while it deletes the item and adds it again trusting both apps; whenever the helper finds a stash, it puts the item back from it, as 2.x's own `--restore` does, since Chromium mints a new key when it finds no item. It then reads the item with keychain interaction off, which fails at once rather than asking, and says whether this app reads it silently. When the item is there and reading it would ask (an install from the website with no handoff, a failed one, another user on the Mac), the keychain guide ([`keychain-guide.ts`](../../apps/studio/src/electron-main/windows/keychain-guide.ts)), a native alert since any window of the app's reads the keychain as it opens, comes up before the launch's first safeStorage read, asks for Always Allow, and puts up the prompt; after a Deny it offers Ask again, which relaunches, or Start without them. After a read it runs the helper again, and when reading would still ask (the person picked Allow, which Return chooses once the password is typed and which lets in that launch only), it says the Mac will ask again next time and offers Ask again. A restore, or a run that couldn't tell, goes to `instrument-3-install.log` in userData. When reading would ask, the helper also prints why (whether the app's signature holds, and each app the item trusts, by the requirement it was recorded with and whether this app meets it: a designated requirement holds across updates, a `cdhash` only for one build), which the launch writes to the main log a problem report sends.

Windows (Velopack, and the NSIS bridge) and Linux kept their identity, so their feeds are where they were and every build reads them.

The GitHub release then gets the installers a person downloads, beside each leg's source maps: both DMGs, the AppImages, debs and rpms, and the Velopack Setup for the release's own channel, renamed `Instrument-win-<version>-x64-Setup.exe` to match the others. The update feeds, the Mac zips, the NSIS installer and the Velopack packages stay on S3 alone, since only an installed app reads them. Releases here are immutable, so everything is attached while the release is still a draft.

### Windows: Velopack

Windows installs and updates through [Velopack](https://github.com/velopack/velopack), not electron-builder's NSIS installer. The Windows leg still runs electron-builder, which signs the app and leaves it unpacked in `win-unpacked/`, and then [`velopack-pack.ts`](../../apps/studio/scripts/velopack-pack.ts) packs that folder with `vpk`, once per channel the version is released on (a stable release on `latest`, `beta` and `alpha`; a beta on `beta` and `alpha`; an alpha on `alpha`, as electron-builder's update files are), leaving out a channel whose feed already serves a newer version, as a stable cut behind the betas would otherwise move the beta channel back to it. The publish job does the same to electron-builder's update files ([`release-channels.ts`](../../apps/studio/scripts/release-channels.ts)). For each channel it first downloads that channel's previous release from the feed, so the package comes with a delta from it, then writes the full package, the delta, the channel's `Instrument-<channel>-Setup.exe`, and `releases.<channel>.json`. `vpk` signs every executable in the package that is not signed already, Velopack's own `Update.exe` and launcher included, through the same cloud HSM (`--signTemplate` running [`win-sign-file.js`](../../apps/studio/electron-builder/win-sign-file.js)), and the leg's signature check covers the Setups too. `vpk` is the version of the `velopack` package the app loads, which the workflow reads from `apps/studio/package.json`, since the `Update.exe` a package carries is `vpk`'s and has to speak the SDK's protocol. The packages carry `WINDOWS_APP_USER_MODEL_ID` as their shortcuts' AppUserModelID, which the app sets for itself and Windows matches toasts by. It is the bundle identifier from before 3.0, kept on Windows because the shortcuts an install already made carry it.

The leg uploads them under `velopack/`, and the publish job syncs that folder to the bucket's `velopack/` with the rest, holding `releases.*.json` back with the `.yml` manifests until everything they name is there. `releases.<channel>.json` lists the releases in the folder the leg packed: the channel's previous release and this one. An app further behind finds no delta from its version and downloads the full package.

The NSIS installer and `latest.yml` are still built and published, for the move: an install made before Velopack updates through electron-updater to the newest NSIS build, and that build, finding itself installed by NSIS, moves to the Velopack install (`update-bridge.ts`, [auto-updater.md](auto-updater.md#windows-velopack)). Both keep the app's data under its product name in AppData, so nothing moves with it. The NSIS installer's uninstall entry is keyed by electron-builder's `appId`, which on Windows is `WINDOWS_APP_USER_MODEL_ID`, so a newer NSIS build updates the install it finds rather than adding a second one. The NSIS half can stop once no install older than the first Velopack release is left to update.

There is no Windows arm64 build. Windows on ARM runs the x64 app under emulation, so a gap only it shows is a known one rather than a bug to chase, and an ARM VM cannot stand in for x64 hardware when checking how Windows draws.

## The draft, and why the build is already live

That sync is the release. Once the manifests land, every running app can see the new version and will offer it, except that a stable release reaches the `latest` channel's copies a share at a time ([Gradual rollout](#gradual-rollout)).

Builds that overlap can finish in either order, so a build behind a higher version of its own channel (stable, beta or alpha) skips publishing and leaves the feeds alone, and its commits roll into the next release's notes. A stable release counts only stable tags, since one is often cut from a commit behind the betas. A higher tag whose run failed or was canceled does not count. Re-running the workflow publishes the tag anyway.

A stable release is created as a draft anyway, because the GitHub release exists for the notes rather than the bits. A draft is invisible to the unauthenticated GitHub API, and the app reads release bodies back through it to show the changelog for the build someone is running, so the notes reach users only once the draft is published. Publishing is not what ships the build, and leaving it drafted holds nothing back except the notes.

Prereleases are published immediately for the same reason read the other way: beta users need the notes, and `prerelease: true` keeps them off the "Latest" badge and lets stable clients filter them out.

## Who has a fix

Customers run stable. Betas and alphas are for the team: the app's only ways onto beta are typing `!beta` in the command menu and the Developer tab in Settings, which developer mode adds. A fix on `main` or in a beta has not reached a customer, and they can't update to it.

Stable patches can be cut from the last stable tag while `main` is on the next minor version, so a newer stable release can lack an older fix. To check a fix, run `git tag --contains <sha>` and look for a published version with no `-beta` or `-alpha`. A backport has its own sha: find it with `git log <stable tag> --grep=<sha>`, which reads the line `git cherry-pick -x` adds.

## Gradual rollout

A stable release reaches the copies on the `latest` channel over a set time rather than all at once, so a bad build reaches a few copies before someone notices. Copies on the `beta` and `alpha` channels, the team's among them, get every stable release at once, since their feeds are not gated.

A Cloudflare Worker in the internal repo, its rollout app, whose README covers it, sits in front of the five `latest` feeds. Every update check names its copy by the id its updater keeps (electron-updater's `x-user-staging-id` header, Velopack's `stagingId` query parameter), and the Worker serves a copy outside the share the feed the release replaced, the one the publish job keeps under `feeds/before-<version>/` for withdrawing. Mac, Linux and Windows copies go through one decision, and the app needs nothing of its own.

What this repo does is write the record the Worker reads, `rollout/latest.json` in the bucket, in the publish job's "Start the rollout" step, just before the feeds go up: the version, when its rollout started and how many hours it takes to reach every copy, from the `ROLLOUT_HOURS` repository variable, 24 when unset. A record that already names the version is left alone, so running the job again keeps a rollout someone changed. Only this step should start a version's record: one written while the feeds still serve the previous release replaces that release's record, and the Worker then offers the previous release to every copy, one still rolling out, paused or stopped included. The Worker can hold a copy back only with the feed the release replaced, so unless the record sends the release to every copy, the step fails, before any feed goes up, when one of the five `latest` feeds the release writes has no kept copy under `feeds/before-<version>/`, or when the record does not go up. Fix the cause and run the job again, or set `ROLLOUT_HOURS` to 0 to send the release to every copy.

The internal repo's rollout CLI changes a rollout (every copy now, stop, pause, resume, a new length) and runs `release-card.yml` with a `rollout` line, so the release's Slack card says where it stands. Stopping or pausing tags the card "Rollout stopped" or "Rollout paused", and that change, or letting the release out again, is also posted as a thread reply that shows in the channel, with the reason given to the CLI's `--reason` and no mention. Copies see a change at their next update check, at most an hour away. Stopping keeps the release from any copy that has not taken it; [withdrawing](#withdrawing-a-release) also takes it off the feeds of the copies inside the share.

The Worker passes the feed through unchanged whenever it can't decide, a check with no id included (the release jobs' own reads, a browser, the feed check in the `monitored-release` skill), so it can only hold a release back, never stop updates. What it leaves:

- **Downloads.** The website and GitHub hand every new download the newest version whatever the share.
- **Check for Updates.** A copy outside the share is told it is up to date.
- **The next release.** A copy outside the share when the next release ships gets the feed that release replaced, which offers the release before it, so a release still growing reaches every copy then. A release stopped or paused is the exception: the publish job gives the next release the feeds kept before the stopped one (and records that in `rollout/held-back-before-<version>` for a rerun), so a copy that never took it is not offered it.
- **Signed feeds.** A Linux feed carries its signature inside the file, so a kept feed goes out signed as it was published, as long as the Worker serves it unchanged.

## Withdrawing a release

A release that turns out to be bad is taken off the update feeds first, and fixed with a higher version after. Withdrawing stops every copy that has not downloaded the build; it reaches nothing that has. A copy that has downloaded it installs it a minute after its screen locks, fifteen minutes after the person's last input, or on its next quit ([auto-updater.md](auto-updater.md#restarting-while-the-app-is-not-in-use)), and a copy already running it stays on it, since the updater never installs a lower version. So every minute before the withdrawal counts, and the fix can take the time it takes.

The publish job keeps what each release replaces in the bucket's `feeds/before-<version>/`: every feed it is about to write, as it is served at that moment ([`release-channels.ts keep`](../../apps/studio/scripts/release-channels.ts)), and the Windows Setup of each channel it packs, which has one name per channel and is otherwise written over. [`withdraw-release.yml`](../../.github/workflows/withdraw-release.yml) puts them back:

```sh
gh workflow run withdraw-release.yml -f version=<version>                # lists what would go back
gh workflow run withdraw-release.yml -f version=<version> -f apply=true  # puts it back
node scripts/ci-state.ts --wait --run "$(gh run list --workflow=withdraw-release.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
```

It leaves a feed alone when a later release has written it since, and changes nothing at all when a file a kept feed names is no longer in the bucket, which pruning old builds since the release can cause. The step that keeps the feeds holds up only a stable release that rolls out (above), so a beta, or a release sent to every copy, whose step failed has nothing to go back to. In either case the fix is the only way out. The feeds are served uncached: a running app sees the change at its next check, at most an hour away, and the download page within about a minute. The `monitored-release` skill's feed check then shows each channel back at its earlier version.

Never delete a release's installers in place of this: the feeds go on naming files that are gone, and every update fails to download.

What withdrawing leaves, each handled by hand:

- **The GitHub release.** A beta or alpha is published there with its installers: say at the top of its notes that it was withdrawn (`gh release edit v<version> --notes-file <path>`). A stable release is a draft unless someone published it, and stays one, which also keeps it out of winget.
- **Winget**, for a stable release that was published: close its pull request in microsoft/winget-pkgs while it is open. Once merged, winget hands that version out until the fix's pull request is.
- **The version number**, which is used. The fix is the next version, cut as any release is, and its Windows packages take their delta from the version the feeds went back to.
- **Copies already on the build.** They take the fix through the updater as they would any release, and a build whose updater broke is told so by the reports service a week after the fix ([auto-updater.md](auto-updater.md#a-build-that-stopped-updating)).

## Winget

Stable releases go to the Windows Package Manager as `OldHabit.Instrument` (`winget install OldHabit.Instrument`); betas and alphas never do. Publishing a stable release's draft starts [`winget.yml`](../../.github/workflows/winget.yml), since the draft's Setup can't be downloaded until then. It runs [Komac](https://github.com/russellbanks/Komac), pinned by version and checksum, which downloads the release's `Instrument-win-<version>-x64-Setup.exe`, carries the previous version's manifests forward, and opens a pull request in [microsoft/winget-pkgs](https://github.com/microsoft/winget-pkgs) from a fork, as the account behind the `WINGET_TOKEN` secret. Microsoft's validation and moderators merge it, and until then `winget` still offers the previous version. Running the workflow by hand with a tag retries one. Without `WINGET_TOKEN` the workflow does nothing.

The manifest describes the Velopack Setup: an `exe` installer, scoped to the user, silent with `--silent` (which also skips launching the app), installing to `%LocalAppData%\Instrument`. Velopack writes the uninstall entry under `HKCU` keyed by the package id `Instrument`, with `Old Habit Software, LLC` (`COMPANY_NAME`, vpk's `--packAuthors`) as its publisher, so the package id is the manifest's `ProductCode`. A Setup from before 3.0 names Finalpoint, LLC instead, so the package's first version is a 3.0 release or later. An installed app updates itself through Velopack whatever installed it, and `winget upgrade` reads the version that entry shows. `RequireExplicitUpgrade` keeps `winget upgrade --all` from reinstalling it over the app's own updates, as Discord's Squirrel install does; `winget upgrade OldHabit.Instrument` still upgrades it.

Komac only adds versions to a package winget-pkgs already has, so the package's first version goes in by hand from [`apps/studio/winget/`](../../apps/studio/winget/), templates that differ by release only in version, Setup URL and SHA-256. Once the package is in winget-pkgs, its manifests there are the ones that count: a moderator's fix lands there and Komac keeps it. To submit by hand (the first version, or replacing one):

1. An account that will open the pull requests (a bot account, or a person's) forks microsoft/winget-pkgs, and makes a classic personal access token with the `public_repo` scope.
2. `node apps/studio/scripts/winget-manifests.ts --tag v<version>` writes the manifests for a published stable release and prints their folder.
3. Optionally, on a Windows machine, `winget validate --manifest <folder>`, then `winget install --manifest <folder>` after `winget settings --enable LocalManifestFiles` from an administrator shell.
4. `GITHUB_TOKEN=<token> komac submit <folder>`, or on Windows `wingetcreate submit --token <token> <folder>`. On a first pull request from that account, the Microsoft CLA bot asks for the CLA to be accepted on it.
5. Once it is merged, the token goes in the repository's `WINGET_TOKEN` secret. The workflow pushes to the token account's own fork; when the fork is somewhere else, the repository variable `WINGET_FORK_OWNER` names its owner.

## The keys that publish

The bucket's key (`AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY`) and the Linux feed key are secrets of the GitHub environment `release`, which gives them only to a run from `main` or a `v*` tag. A repository-level secret is readable by a workflow on any pushed branch, so never put a copy of these there. A job that reads one names the environment, with `deployment: false` because its runs aren't deployments. Nothing waits for an approval.

Two rulesets decide who can reach those refs: **Limit who creates release tags** and **Limit who pushes main** let only the two owners. A tag's run uses the workflow in the tagged commit, so a release cut from another branch needs that branch to have these jobs' `environment` lines, or its publish job finds no keys.

The Apple and Windows signing keys stay at repository level, because [`preview.yml`](../../.github/workflows/preview.yml) signs builds of any branch. A signed build reaches nobody through the update feeds without the bucket's key.

## The Linux feed key

The Linux app installs an update only when its feed is signed with a key the app trusts ([auto-updater.md](auto-updater.md#who-signed-a-linux-update)). The private half is the `ELECTRON_BUILDER_UPDATE_SIGN_KEY` secret of the [`release` environment](#the-keys-that-publish), which only the publish job's signing step reads: the PEM file, base64-encoded on one line. The public half is in `UPDATE_FEED_PUBLIC_KEYS` (`packages/shared/src/constants.ts`). Both `tag-release.ts` and the publish job refuse a release without a usable public key, and the publish job refuses one whose secret is missing or matches none of them, with nothing uploaded. Fixing the secret and re-running the failed job publishes the same tag; fixing the public key takes a new one.

To create a key, outside any checkout:

```bash
node -e '
const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
fs.writeFileSync("update-feed-key.pem", privateKey.export({ format: "pem", type: "pkcs8" }), { flag: "wx", mode: 0o600 });
console.log(publicKey.export({ format: "der", type: "spki" }).toString("base64"));
'
```

It prints the line for `UPDATE_FEED_PUBLIC_KEYS`. Keep `update-feed-key.pem` in the password manager, then delete the file. For the key that signs, set the secret first:

```bash
base64 < update-feed-key.pem | tr -d '\n' | gh secret set ELECTRON_BUILDER_UPDATE_SIGN_KEY --repo instrument-org/instrument --env release
```

List two keys from the start, the one that signs and a spare whose private half is only in the password manager.

Every installed build keeps the list it shipped with, and one that trusts none of a feed's signers can't update again except by a new download from the website. So:

- **Never replace the list and the secret together.** The release check passes, because the new app trusts the new key, and every copy already installed is left behind.
- **To change keys,** add the new public key to the list and release with it. Until few people run a build from before that release, sign with both: the secret can hold several PEM files one after the other, encoded once (`cat old.pem new.pem | base64 | tr -d '\n'`). Then drop the old one.
- **If the signing key leaks or is lost,** put the spare in the secret; every build that shipped with the spare listed takes it. Take the leaked key off the list in the same release, and add a new spare.
- **A Linux feed changed by hand in the bucket has to be signed again,** in anything but its release date. Put the feeds in a folder and run `sign-linux-feeds.ts` over it, with the old `signature` and `signatures` lines removed. It needs `yq`.

## The notes

The notes travel in the tag. `tag-release.ts --notes <file>` makes them the annotated tag's message, written as the `monitored-release` skill's [release-notes.md](../../.agents/skills/monitored-release/release-notes.md) says, before tagging: a one-line summary, then bullets grouped by product area, each led by one short sentence. The publish job reads that message back and uses it twice:

- **Slack** gets a card with the version and the summary line, and a thread reply with the full notes, the change counts and a link to the release. A stable release's card is tagged "Notes in draft" with a button to review the draft, and the thread asks someone to publish it. When the release is published or unpublished, whoever does it, [`release-card.yml`](../../.github/workflows/release-card.yml) redraws the card to match, using the channel and `ts` the publish job kept as its `slack-card` artifact. [`release-summary.ts`](../../apps/studio/scripts/release-summary.ts) builds both, deterministically and with no model.
- **The card goes up before the release does.** As soon as the tag is pushed, the run's `announce` job posts the card to #releases saying the version is building, with one line per platform, and its `progress` job redraws it every 20 seconds as each build moves through its steps, finishes or fails, linking a failed step's log. Against the timings of the last release that went through, each running build gets a bar and its minutes so far against the usual, and the headline says about how long is left; the bar moves by the usual length of each step finished, so a step running long holds it and the headline says the run is taking longer than usual. Once the builds pass it says the version is publishing, and if the run fails, is skipped for a newer tag or is canceled, it says so. The publish job's Slack step then redraws that same message as the release card above and adds the thread reply, so the build's card has no mention: Slack notifies on a new message and never on an edit, and the thread reply is where someone is asked to act. Both card jobs continue on error, so Slack can never hold up a release, and when the first post fails the publish job posts the release card new, as it would without them. Re-running only the failed jobs leaves the card at its failed state until the publish job redraws it. [`release-progress.ts`](../../apps/studio/scripts/release-progress.ts) builds it from the run's jobs, and `node apps/studio/scripts/release-progress.ts preview --tag <tag> --run <id>` prints it for any past run.
- **The release body** is the notes followed by the compare links, and is what the app shows as the changelog.

A `## What's new` section, when the notes have one, holds the features the app's What's new page leads with, each a bullet led by its name in bold. Their pictures and videos can follow after publishing: an HTML comment under the heading says `status: pending` until they are in, then `status: ready`, and each feature's media is an HTML comment on a line under its bullet, holding a still or a still linked to an MP4, so a build older than What's new, which shows a newer release's notes in its update card, never draws it. The files live in the release bucket's `whats-new/<version>/` folder, the one place the app loads them from, so GitHub's list of release files stays the installers. Notes name them on `releases.tryinstrument.com`, which every build reads; builds from 3.0 also read them on `releases.instrument.work` (`WHATS_NEW_MEDIA_URLS`). Editing the release with `gh release edit` reaches every app within about five minutes. A release still pending a day after publishing reads as words alone. The `monitored-release` skill has the steps.

A feature's bullet may end with one link to try it, written as a link to the website's open page carrying the app's address (`[Open Help](https://instrument.work/open#screen/help)`), since GitHub shows an `instrument://` link as plain text. Builds from before 3.0 read only tryinstrument.com's open page as the app's address, so they open the link on the website, which hands it to the app. On GitHub the website hands it to the app or offers the download; in the app it becomes a button under the feature ([deep links](deep-links.md)). A build older than that button draws the link as its raw Markdown, so links go into a release's notes, and into older releases' notes, only once a release carrying the button is out. [release-notes.md](../../.agents/skills/monitored-release/release-notes.md) says which addresses to use.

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
