# Booting into a particular state

Choosing between a fixture and a clean room is in [SKILL.md](../SKILL.md#single-commands-and-booting).

## A real chat in a clean room

To show a real chat in a clean room, copy its records into the clean room's `.instrument/chats/<chat id>/` before booting: an eval run's `record/` folder from `eval-results.local`, or the `chat/` folder `reports files <id>` downloads. The id is the `chat` field on the session log's first line. A report's records show redacted inputs as `<N chars>`.

## As a given account: `--account`

`--account <file>` on `boot` signs a fixture, a clean room or a scenario in as a given Instrument account and points that instance at the account's API, so a run can start as an account in a particular state instead of signing in and working up to it. The file is JSON with the API's address (`api`) and a session token on it (`token`); the platform's own tooling writes them, and how is documented there. It replaces whatever session the workspace held, and an instance already running signed in as someone else is refused rather than reused, since the API it talks to is fixed when it boots.

```bash
scripts/studio-drive boot --purpose "near limit" --workspace documents --account ~/.instrument/accounts/scenario-near-limit-4fa6.json
```

## In setup: `--scenario`

Fixtures and clean rooms set `SKIP_ONBOARDING`, so they open on the app window whatever setup would say, and pin their workspace with `INSTRUMENT_WORKSPACE`, which a run that skips setup has to name. `--scenario <name>` is for the states setup reads: it builds application data of its own from `fixtures/scenarios/<name>.yaml` (a workspace, where the folder is, sentinel sign-ins, setup's record, and the notification and network status a development build takes from the environment), rebuilds it on every boot, and leaves setup to decide. Like `--workspace`, it goes on every command. Read where setup landed from its state rather than the screen: `setup.live.state` is a live route, so take its first value in an `eval`, as below. `setup.answer`, `setup.finish` and `setup.dev.reset` go through `rpc`. `fixtures/scenarios/README.md` lists the scenarios and the file's keys; the App states debug page's "Run setup again" forgets the record in any instance. `--skip-ai-setup` passes over setup's AI provider step (`SKIP_AI_SETUP=true`, read by development builds only), so `--scenario new --skip-ai-setup` walks a first launch's welcome, folder, model, apps and the rest without connecting an AI.

```bash
scripts/studio-drive boot --purpose "setup" --scenario beta-tester
scripts/studio-drive js '(async () => { const it = await window.__studioDebug.rpc("setup.live.state"); const { value } = await it.next(); await it.return?.(); return value; })()' --scenario beta-tester
```

## With its own privacy grants: `--own-privacy`

An instance started from a terminal answers to the terminal's macOS privacy grants, so it usually has Full Disk Access and never sees a protected folder refuse it or ask. `boot --own-privacy` (macOS) starts Electron through a launcher that makes it responsible for its own grants, so Documents asks on first read and a Full Disk Access folder (`~/Library/Mail`) comes back refused, the way an installed app's would. Electron stays in the instance's process group, so `stop` ends it like any other. The grants belong to the instance's dev Electron clone, not a signed build: each clone has its own bundle identifier, `com.github.Electron.<checkout folder>.<instance name>` (`devBundleId` in `apps/studio/scripts/dev-supervisor.ts`), and they outlive the instance: an answer given to a prompt holds for every later `--own-privacy` run of that checkout and purpose until `tccutil reset All <that identifier>` clears it. Reading a protected folder from one opens a system prompt on the developer's screen, so say so before a run that will.

## An installed or packaged build

Launching an installed or locally packaged build's window from a shell asks for the login keychain password for the installed app's `Instrument Safe Storage` item, on the person's screen, and its CDP port accepts connections but never answers until someone does. Say so before such a launch. `ELECTRON_RUN_AS_NODE=1` runs do not touch the keychain, and `gh workflow run smoke-test.yml --ref <branch>` checks a packaged launch on all three systems.

## On another Mac

For a person to try a branch or commit on another Mac of theirs ("boot it on my laptop"), over SSH:

```bash
scripts/studio-remote start [<ref>] --host <ssh-host>   # HEAD by default; the same command again updates and reboots it
scripts/studio-remote status --host <ssh-host>          # also stop, and remove, which deletes the copy
```

`$STUDIO_REMOTE_HOST` stands in for `--host`. Commits need no push; uncommitted changes stay behind. It keeps one copy per Mac, `~/.studio-remote/checkout`, so a start replaces whatever was being tried there. Studio opens on the `documents` fixture (`--workspace <fixture>` for another) with the stand-in model; `--with-sign-ins` copies that Mac's development sign-ins in for real turns. It returns once the window is on screen, and the instance has studio-drive's three-hour idle limit. For a check nobody will look at, pass `--hidden`. A permission or installed-build check belongs on a test machine: `test-studio-on-mac`.

## What an off-screen instance holds back

- **Its window.** `--visible` marks the instance as a person's: Checkout and the billing portal open in the system browser and replies post notifications, both held back off screen.
- **Its menu bar icon**, unless boot runs with `STUDIO_DRIVE_TRAY=1`. The icon's menu is held for the run, and the first-close notification is only logged (scope `tray`).
- **Sound**, even once taken over from the Dock, and no page counts as audible (`isCurrentlyAudible`). Boot with `STUDIO_DRIVE_SOUND=1` to check tab sound or the now-playing card, or to hand a person an instance they should hear.

## What a fixture and a clean room hold

Both are stored under `~/Library/Caches/instrument-studio-drive` on macOS, or `$STUDIO_DRIVE_CACHE_HOME/instrument-studio-drive` where that names a folder that exists, such as an external drive. One unbooted for a day is deleted (never while its instance runs), and a checkout's go with the checkout, at the next boot from any other. Chats' work folders go in `<name>-home` beside it.

**A fixture** is seeded when it or the seeder is absent or has changed. A boot that would reuse a running instance refuses when its seed is out of date, or when what answers on its port is not this checkout's app. It boots as a test copy (`INSTRUMENT_TEST_COPY`), so finished work and granted folders go in its `-home` folder too. A task is named by its session in its chat's store, and its page is `/tasks/<session>?chat=<chat-id>`. A fixture or scenario talks to the API server the developer's own instance is set to (Settings › Developer), unless `--account` names one.

**A clean room** is a second process on the developer's own application data, pinned to a blank workspace with `INSTRUMENT_WORKSPACE`. It shares the machine's toolchain and caches, so it boots as fast as a plain run, and keeps its crash and hang diagnostics in a folder of its own, so the bell shows only its own crashes. Its browser caches are emptied at any checkout's boot once it has been idle for an hour.

**`--with-sign-ins`** copies the sign-ins again on every boot, and the launch chooses a model the way signing in does. It leaves out a ChatGPT account, whose rotating refresh token would sign the developer's own instance out. The session is the developer's own, so Sign out there forgets the copy without ending it.

## Holding the page still: `--frozen`

`--frozen` turns the renderer's HMR and file watching off too, for a run whose page has to stay as it is for minutes (the wireframe kit's snapshot capture). The app then shows only what it booted with.

## Stopping on Windows

`stop` quits the app with a plain `taskkill` on its main process, the one listening on the port, and ends the instance's processes outright (`taskkill /T /F`) when they are still up 10 s later.
