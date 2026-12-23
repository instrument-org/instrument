---
name: test-studio-on-windows
description: Start, inspect, stop, and drive Instrument Studio development or installed builds on a preconfigured Windows host through SSH and loopback-only CDP. Use for Windows-specific Electron validation, remote Studio smoke tests, installed-product checks, or any request to test Studio on a Windows machine from another host.
---

# Test Studio on Windows

Use the host profile and helper rather than embedding a machine's paths, task names, or ports in prompts or repo files.

```bash
HOST=<ssh-host>
WINDOWS_HOST=.agents/skills/test-studio-on-windows/scripts/windows-studio-host.mjs
```

`studio-chrome-devtools` owns that driver and carries what holds wherever Studio is driven: the page model, the traps, and why real input is not `element.click()`. Read it too; this skill adds only what the remote Windows host changes. Anything on the host outside Studio's window, such as a native dialog or the system browser during sign-in, goes through `drive-host-desktop`.

The SSH alias must already work noninteractively. Its shell is Windows PowerShell 5.1, so chain remote commands with `;`, not `&&`. The Windows user must remain logged in because Task Scheduler launches Electron into that interactive desktop. The host must have `%USERPROFILE%\.instrument\studio-host.json`; `status` explains when it is missing.

If the profile or either scheduled task is missing, read [references/host-enrollment.md](references/host-enrollment.md) before changing the host.

## Choose the target

- Use `dev` to validate the source in the configured remote checkout. Electron Vite hot reloads renderer, preload, and main-process changes. `state`, `goto`, and `modal` work because this build exposes `window.__studioDrive`.
- Use `dev-seeded` for that same build against a disposable workspace built from a committed fixture, so what the app shows is the fixture rather than whatever that machine did last. It has its own scheduled task, CDP port, and user data directory; everything downstream works unchanged.
- Use `installed` to validate the installed packaged product. It uses the production user data and can mutate real local application state. Route helpers do not exist, so use generic `eval`, `click`, `press`, `wait`, and `shot` operations.
- Use `preview` to test a branch's packaged app without touching the installed one. Start a cloud build only when the person asked for one or their request clearly calls for one, since each takes a long time. Where only a packaged build can answer the question (signing, installing, updating, system permission prompts), say what it would answer and ask first. `gh workflow run preview.yml --ref <branch> -f os=windows` (or `all`) builds it; then:

  ```bash
  node "$WINDOWS_HOST" install-preview --host "$HOST" --run <run-id>
  node "$WINDOWS_HOST" start --host "$HOST" --target preview [--name <preview-name>]
  node "$WINDOWS_HOST" tunnel --host "$HOST" --target preview
  node "$WINDOWS_HOST" stop --host "$HOST" --target preview
  node "$WINDOWS_HOST" purge-recycled --host "$HOST" --path 'C:\Users\<user>\<your test folder>' --since <ISO time the test started>
  node "$WINDOWS_HOST" remove-preview --host "$HOST" --all-but-latest    # or --name <a>,<b>
  ```

  Each build installs and keeps data under its own name, about a gigabyte apiece, so `remove-preview` uninstalls superseded ones silently and deletes their data (a running one is skipped) and reports the free space left. It deletes names Windows' usual paths cannot reach, such as a file a test left named `trailing-dot.`, and lists anything it still could not delete under `notRemoved` rather than stopping.

  `tunnel` without `--local-port` takes the first free port from the conventional one up (another host's tunnel may hold it) and names it in its first line; wait for that line before probing. `status` lists installed previews and which is running. `purge-recycled` empties from the Recycle Bin only what was deleted from inside the named folder at or after `--since`, without Explorer's confirmation, so a test that deletes files cleans up after itself and leaves what was in the bin before it alone. Note the time before the test deletes anything (`date -u +%Y-%m-%dT%H:%M:%SZ`; the time needs a zone) and pass it; what came from the folder earlier is listed under `kept`. It refuses to run without `--since`, and refuses a drive root or the home folder. `install-preview` fetches the run's installer (cached locally by artifact id), copies it over and installs it silently, beside Instrument, as `Instrument Preview (<name>)` in `%LOCALAPPDATA%\Programs\instrument-preview-<name>`, with its own user data. `start` launches the named preview, or the most recently installed, without a console window on the desktop. `window.__studioDrive` is attached, so route helpers work. Every build is a first launch, since the run number is part of its name; for another first launch, build again. A preview's output folder is still `Documents\Instrument`, shared with the installed app. Its main log is `%APPDATA%\Instrument Preview (<name>)\logs\main.log`, with `last-crash.log` beside `logs\`. A fresh preview starts with Developer Mode on. Google sign-in leaves Brave in front of the app, with a "Signed in" tab open, so the app window is covered until it is brought back (`desk.mjs ... bring_to_front`), and a covered window draws nothing.

- The installed and preview targets validate a packaged build, not the remote checkout. The dev targets validate the remote checkout's exact Git state, not uncommitted changes on the primary machine.

## Establish source identity

Run status before every test and report the returned commit, branch, and dirty state:

```bash
node "$WINDOWS_HOST" status --host "$HOST"
```

Do not claim Windows coverage for a local diff unless that source exists on Windows. Use Git as the transfer mechanism: push a task branch or temporary validation ref from its owning machine, then fetch that exact commit on Windows. Do not let two machines write the same branch.

For the configured persistent checkout, update only when it is clean and the user intends to move it:

```powershell
$profile = Get-Content "$HOME\.instrument\studio-host.json" -Raw | ConvertFrom-Json
Set-Location $profile.repo
$env:PATH = $profile.nodeHome + ";" + $env:PATH
git pull --ff-only
git submodule update --init --recursive
& (Join-Path $profile.nodeHome "pnpm.cmd") install --frozen-lockfile
```

Record `git rev-parse HEAD` after updating. A branch name alone is not evidence of the tested source.

## Start and connect

Start waits until the expected executable owns the loopback CDP listener and the expected Studio renderer target appears:

```bash
node "$WINDOWS_HOST" start --host "$HOST" --target dev
node "$WINDOWS_HOST" start --host "$HOST" --target installed
```

A launch that refuses its workspace (one made by a newer build, or a folder it cannot read) shows only a window of its own, with no renderer behind it. `start` still returns once that window is up, with `refusal: true` and a line saying so; drive it with `studio-drive`'s `--page refusal`.

The installed task must set `INSTRUMENT_TEST_COPY=1`, which keeps the host's own data but checks for updates only when asked and is never counted as a copy in use, and pass `--remote-debugging-port=<port>` to the executable. Confirm both in `status`; do not run an installed-product test if the task omits either. A packaged app already running without CDP must be closed first because its single-instance lock prevents a second launch from adding the debug flag.

Open a foreground SSH tunnel. Choose an unused local port, especially when local Studio instances are running:

```bash
node "$WINDOWS_HOST" tunnel --host "$HOST" --target dev --local-port 49160
node "$WINDOWS_HOST" tunnel --host "$HOST" --target installed --local-port 49161
```

Keep the tunnel process alive while driving. CDP stays bound to Windows loopback and is never exposed directly to the LAN.

The tunnel command can print its forwarding message before SSH has finished binding the local port. From the driving shell, wait for this probe to succeed before calling `studio-drive`:

```bash
curl --fail --retry 10 --retry-all-errors --retry-delay 1 http://127.0.0.1:49160/json/version
```

## Start against a seeded workspace

This target needs two things, and `status` only reports the first: `devSeeded` enrolled in the host profile, and a checkout new enough to contain the seeder and the fixtures. Pointing an older checkout at it fails in the seeder rather than in the helper, so check `fixtures/workspaces/` exists at the commit `status` reports before concluding the host is misconfigured.

`start --target dev-seeded --workspace <fixture>` builds the workspace from `fixtures/workspaces/<fixture>` on the host, then starts the seeded task against it. Driving is unchanged; it is another port:

```bash
node "$WINDOWS_HOST" start --host "$HOST" --target dev-seeded --workspace documents
node "$WINDOWS_HOST" tunnel --host "$HOST" --target dev-seeded --local-port 49162
scripts/studio-drive goto /chats/red-and-blue-squares --port 49162
```

Seeding is idempotent, so starting the same fixture again reuses what is on disk. Pass `--fresh` to rebuild a workspace the app has written to since. Neither seeds a workspace a running instance has open: stop that target first.

`seed` does the seeding on its own, which is what to reach for when enrolling a host or working out why a fixture will not build:

```bash
node "$WINDOWS_HOST" seed --host "$HOST" --workspace documents
```

The directory holds one fixture at a time, so naming a different one rebuilds it. `status` reports which fixture is in it, and the chats and tasks it seeded, under `devSeeded.workspace`.

A seeded workspace has no provider credentials and must not have any, so the composer reads "No models available". That is the tell that the workspace is the seeded one and not the developer's.

## Drive and collect evidence

Against a development build:

```bash
scripts/studio-drive state --port 49160
scripts/studio-drive goto /release-notes --port 49160
scripts/studio-drive click --text "New chat" --port 49160
scripts/studio-drive shot /tmp/windows-dev.png --port 49160
scripts/studio-drive rpc workspace.chats.byId '{"id":"<chat-id>"}' --port 49160
scripts/studio-drive wait --idle --chat <chat-id> --port 49160
```

Every `--port` here is the local end of the tunnel, so the whole driver works against a remote host unchanged: it only ever needs a CDP endpoint. That includes running a chat end to end without the UI (`studio-chrome-devtools`), with one caveat this platform adds nothing to — the seeded workspace carries no credentials, so a live turn needs the `dev` target rather than `dev-seeded`.

Against an installed build:

```bash
scripts/studio-drive wait 'document.readyState === "complete"' --port 49161
scripts/studio-drive js --port 49161 '({ title: document.title, readyState: document.readyState })'
scripts/studio-drive js --port 49161 'Array.from(document.querySelectorAll("button, a, [role=button]"), (element) => element.innerText?.trim() || element.getAttribute("aria-label")).filter(Boolean)'
scripts/studio-drive click --text "<visible control from the inspection>" --port 49161
scripts/studio-drive press Escape --port 49161
scripts/studio-drive shot /tmp/windows-installed.png --port 49161
```

Do not use `state`, `goto`, or `modal` against the installed build. They wait for a dev-only handle that packaged builds intentionally omit.

`rpc` is the exception, and it is why enumerating the DOM should not be the first move on this target. It goes through a different handle (`window.__studioDebug`) that does ship in a packaged build, so the installed product can be asked what it holds rather than read off what it painted:

```bash
scripts/studio-drive rpc workspace.chats.tasks '{"id":"<chat-id>"}' --port 49161
```

Two things it needs on a remote host. Developer Mode has to be on in that machine's own settings, because the preference is checked per call and the bridge cannot turn itself on; a call made while it is off says exactly that. And `wait --idle` needs an explicit `--chat` here, since without one it asks the dev-only handle which chat the active tab is showing.

Treat screenshots as supporting evidence. Also assert the expected DOM or state, inspect relevant logs, and include the remote commit or installed version in the result.

## Stop

```bash
node "$WINDOWS_HOST" stop --host "$HOST" --target dev
node "$WINDOWS_HOST" stop --host "$HOST" --target dev-seeded
node "$WINDOWS_HOST" stop --host "$HOST" --target installed
```

Stopping either dev target terminates every Studio development process whose command line belongs to the configured checkout, and stops both dev tasks: they run the same command from the same checkout, and a process does not carry which workspace it was pointed at. Do not use it when another person or agent is intentionally using that same checkout.

## Measuring anything that runs a program

A command run straight over SSH lands in a session-0 / network-logon token,
and that alone fails things that have nothing to do with what is being
tested: every binary importing USER32 dies with `STATUS_DLL_INIT_FAILED`
(`0xC0000142`) whatever policy it was given. A sandbox bake-off run that way
recorded node and git as unable to start under MXC, which went into an
architecture doc as a blocker and was wrong for two months.

So anything whose result depends on a program actually starting -- a sandbox
probe, a native command, a benchmark -- runs in the interactive session, the
way the scheduled tasks here already do, and not through a bare `ssh host
<command>`. Reading files, inspecting state and running the test suite are
unaffected and stay as they are.

The tell is a failure that is the same for every policy, including the most
permissive one you can write. A containment result that does not change when
you grant everything is measuring the session, not the sandbox.

## Troubleshooting

- `start` reports an interactive-session failure: log into or unlock the Windows account, then retry.
- Remote CDP works but the local driver cannot connect: keep the tunnel alive and permit the Node driver to access localhost if the agent sandbox restricts network calls.
- `curl` reaches the forwarded endpoint but `studio-drive` reports no debug endpoint: the command runner is blocking Node's localhost access; rerun the driver with local-network permission.
- Dev starts with the wrong Node or pnpm: the scheduled task must prepend the configured Node installation to `PATH` and run `pnpm.cmd run dev` from `apps/studio`, bypassing the root Turbo/Corepack re-entry.
- The seeded target starts but only an onboarding window appears: its task is missing `SKIP_ONBOARDING=true`. `status` reports it as `devSeeded.validation.onboardingSkipped`.
- The seeded target exits at once: its task sets `SKIP_ONBOARDING=true` without `INSTRUMENT_TEST_COPY` naming `devSeeded.userDataDir`, so it has no workspace to open. `status` reports it as `devSeeded.validation.seededWorkspaceConfigured`.
- Seeding fails: the seeder's own message comes back on the remote command's stderr. Run `seed` alone to read it without a start timeout in the way.
- `start --target dev-seeded` reports the running instance holds another fixture: stop that target, then start it again with the fixture you want.
- Main-process hot reload loses CDP with `bind() failed: Address already in use`: stop the configured dev target and start it again.
- `status` reports a dirty checkout: identify ownership of every change before updating, switching commits, or deleting generated state.
- An external link leaves the window on the app but no browser appears: the host may have no working `http`/`https` association, which makes every `openExternal` path look broken. `Start-Process "https://example.com"` can report success and still start nothing. Run that control before blaming the app, and treat the hand-off to a browser as unverified on that host.
