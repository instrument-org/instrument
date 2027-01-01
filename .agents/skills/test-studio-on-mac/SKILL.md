---
name: test-studio-on-mac
description: Install, start, stop and drive Instrument preview builds on a macOS test host over SSH and loopback-only CDP, and reset a UTM macOS VM to a clean first launch. Use for macOS permission and privacy-prompt testing (Seatbelt, TCC dialogs, Automation), installed-product checks on a Mac other than the one you are on, or any request to test Studio on a Mac test machine. To open a branch on a person's own Mac for them to try, use `scripts/studio-remote` (studio-chrome-devtools).
---

# Test Studio on a Mac test host

```bash
HOST=<ssh-host>
MAC_HOST=.agents/skills/test-studio-on-mac/scripts/mac-studio-host.mjs
```

`studio-chrome-devtools` owns the driver for Studio's own window; `drive-host-desktop` drives everything outside it (macOS privacy dialogs, Safari during sign-in, Finder, System Settings). This skill adds the preview lifecycle and the VM reset. Its siblings, `test-studio-on-windows` and `test-studio-on-linux`, are shaped alike.

The host is a macOS test machine, not anyone's working Mac: permission tests plant canary files, grant and refuse privacy permissions, and drive apps like Mail. A UTM macOS VM is the intended host (see [references/host-enrollment.md](references/host-enrollment.md)); a person's own Mac only for a final pass they asked for.

## A run

```bash
node "$MAC_HOST" up --host "$HOST" --base <clean-vm> --vm <run-vm> (--app <path to a built .app> | --run <run-id> | --version <version>)
scripts/studio-drive snapshot --port <the port it printed>
node "$MAC_HOST" release --host "$HOST" [--keep-running]                   # when done: shuts the VM down, gives up the host
```

`up` goes from a clean VM to the app answering on a port here in one call, and its tunnel stays up by itself. Run it in the background: it waits its turn for the VM. The steps it is made of, for a run that needs one alone:

```bash
node "$MAC_HOST" reset-vm --base <clean-vm> --vm <run-vm> --host "$HOST" [--dir <folder>] [--concurrent]   # fresh clone, booted, SSH up
node "$MAC_HOST" install-app --host "$HOST" --app <path to a built .app>   # into /Applications
node "$MAC_HOST" install-preview --host "$HOST" --run <run-id>              # the same, from a cloud build
node "$MAC_HOST" install-release --host "$HOST" --version <version>      # or the published DMG, as /Applications/Instrument.app
node "$MAC_HOST" start --host "$HOST" [--name <preview-name> | --release]
node "$MAC_HOST" tunnel --host "$HOST"                                     # prints its local port
scripts/studio-drive snapshot --port <local-port>
node "$MAC_HOST" stop --host "$HOST"
node "$MAC_HOST" status --host "$HOST"
```

- **One session holds a host at a time.** Every command but `status` takes the host for the agent session running it, in `~/.instrument-test-hosts/<host>.json` on this Mac, and refuses while another live session holds it, naming that session's folder and `--purpose` (pass one on `reset-vm`). The lock lapses two hours after its last command or when its session ends; `release` it when done. `release` first shuts down the VMs this session started with `reset-vm`, without deleting them, so finish everything that uses the VM, plain `ssh` included, before it. Pass `--keep-running` only to hand the running VM to a person or another session. A refusal is the other agent's work in progress: wait, or ask the person, never delete the file to get through. `status` says who holds the host, which VMs run on this Mac and whether the host answers, so nothing needs to be read by hand first. Subagents share their session's lock, so it doesn't keep them off each other's VM: agree on turns.
- **One VM runs at a time on this Mac.** `reset-vm` waits up to 30 minutes while any other VM runs, Linux and Windows ones included. `waiting for macos-run ("Photos on macOS 15", pid 123)` is a line, not a hang: run it in the background and leave it. Don't stop the other VM to get through. Pass `--concurrent` when you were told to run VMs at the same time, by the person or in your task; it starts yours beside whatever is running.

- `reset-vm` powers off the run VM, deletes it, clones the clean base (which must stay stopped) and boots the clone. A clone shares disk with its base until it changes, so it takes seconds, but only on the base's own volume: `utmctl clone` always writes into UTM's storage on the startup disk, so a base kept on an external drive comes back as a full copy of its disk image (about 30 GB) there. For a base outside UTM's storage, pass `--dir` the folder holding its `.utm` bundle, or set it once per computer in `INSTRUMENT_VM_DIR` (say `/Volumes/<external drive>/VMs`, in your shell profile), which `reset-vm` uses when `--dir` is absent: the clone is made beside it with `cp -c` and opened in UTM as a shortcut, and deleting it at the next reset removes it from that folder. Every run after a reset is a first launch on a machine no earlier run touched: no privacy answers, no Instrument data, no leftovers.
- `install-preview` takes the run's `arm64-mac.zip` (cached locally by artifact id), unpacks it with `ditto` into `/Applications`, and reports its bundle id, signature and Gatekeeper verdict. Each preview has its own bundle id (`com.oldhabit.instrument.preview.<name>`), so macOS keeps its privacy answers apart from any other build's.
- `install-release` downloads the release's DMG inside the host, marks it quarantined as Safari would, copies the app into `/Applications` with the quarantine flag a Finder drag sets (without it macOS runs the app translocated, from a random read-only path), and reports signature, Gatekeeper, stapling and the quarantine it left. Its first `start --release` waits behind Gatekeeper's "downloaded from the Internet" dialog, which is not in the accessibility tree: click Open from a desktop screenshot with `delivery_mode=foreground`.
- `start` launches with `open -n -g -a <app> --env INSTRUMENT_TEST_COPY=1 --args --remote-debugging-port=48183`. Through `open`, the app is its own responsible process, so privacy prompts name it; launched from a shell, they would name the shell or never appear.
- `stop` sends SIGTERM to the app's main process, kills what is left after ten seconds, and kills whatever still holds the CDP port.

## Bases

On the Mac Studio, in `INSTRUMENT_VM_DIR`:

- `macos-test`: the current release of macOS, with the Command Line Tools. `--host macos-vm`.
- `macos-15`: macOS 15 Sequoia, for people on an older macOS and the app's pre-26 paths (the `.icns` icon, no Liquid Glass). It answers as `macos-15.local`, so pass `--host macos-15`.
- `macos-demo`: signed in to Instrument, ChatGPT and Slack, for a run that needs accounts.
- `macos-signup-base`: Safari signed in to a test Google identity, for sign-up runs.

Each base clones into `macos-run`, the slot `reset-vm` replaces. Every base is enrolled as [references/host-enrollment.md](references/host-enrollment.md) describes.

## Local builds without CI

Build here first. Start a cloud build (`preview.yml`) only when the person asked for one or their request clearly calls for one, since each takes a long time; where only a signed build can answer the question, say what it would answer and ask first. A local build: `INSTRUMENT_PREVIEW_NAME=<name> TARGET_PLATFORM=darwin pnpm run build`, then `electron-builder --mac dir --arm64 --config.mac.identity=null`, which gives the build its own bundle id and data. A privacy grant follows the designated requirement, so an ad-hoc signature asks again on every rebuild; sign it in the VM with a self-signed identity made in a keychain there (`codesign --options runtime` with the inherit entitlements, every Mach-O deepest first, the app last), which keeps one requirement across rebuilds. Each rebuild still stops at a keychain prompt for `<product> Safe Storage` before its window opens, with CDP listening and silent: `security delete-generic-password -s "<product> Safe Storage"` before launch clears it, at the cost of the stored provider key.

## Focus and ordering bugs

A race between a real press and the window's focus (a page losing the keyboard after a click) never shows over CDP input. The recipe, a VM, real presses through `drive-host-desktop` and the window slowed with `run --slow`, is in [states-and-input.md](../studio-chrome-devtools/references/states-and-input.md) under "Ordering bugs".

## Privacy prompts

macOS asks once per app for Desktop, Documents, Downloads, removable volumes, Automation of another app, and the rest, and remembers the answer per bundle id. The dialogs are drawn by the system; read and answer them with `drive-host-desktop` (`get_desktop_state` to see them, `get_window_state` / `click` on the dialog's window, or `press_key`, `hotkey` and `type_text` with `scope=desktop` for keys). Record the order dialogs appear in: the app's own card first, then macOS's dialog.

## Traps

- **Sign-in goes through Safari.** On the VM, Safari keeps a Google session from enrollment; "Continue with Google" completes through the app's local callback, then Safari stays in front of the app. Bring the app back with `desk.mjs <host> bring_to_front`.
- **`/usr/bin/python3` and `/usr/bin/git` are stubs** on a Mac without Apple's command-line tools: running them raises "install command line developer tools". The agent's own Python and git do not use them, but a test or a person's command can trigger the dialog.
- **A wedged UTM looks like a running base.** UTM can stop answering scripting while its window still draws (after a system-level error, say), and every `utmctl` call then hangs; the script gives up after 20 seconds and says so. If `pgrep -fl Virtualization.VirtualMachine` finds no VM running, `pkill -x UTM` and run the command again: the script reopens UTM behind the person's windows.
- **A clone beside another VM is reached by its IP.** `reset-vm` gives each clone its own MAC address, so it can run while a base or another clone does, but every macOS VM here answers to the same `.local` name, and the SSH alias reaches whichever answers first. With two running, look the clone's address up by its MAC (`config.plist`'s `Network` entry) in `/var/db/dhcpd_leases`, which drops leading zeros (`36:69:22:54:f:e1`), and SSH to that IP with the alias's key and user. Each running macOS VM takes 8 GB of this Mac's memory.
- **Start a VM only through `reset-vm`.** It hides UTM around the start; a bare `utmctl start`, `--hide` included, opens the VM's window on the screen of the person at the Mac and takes their focus. Clicking UTM in the Dock shows the window again.
