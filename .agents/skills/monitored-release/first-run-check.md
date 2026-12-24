# First-run check of a published release

Run after a stable release is on the update feed: install the build a new person downloads, on a machine that has never seen Instrument, and walk the first minutes of use. It answers "does a new person's first run work", not "does every feature work": no edge cases, no migrations, no recent fixes for their own sake.

Tiers run in order, each building on the last; stop at the first that fails and report it. Tiers 1 and 2 are macOS in a UTM clone on this Mac (`test-studio-on-mac`); tier 3 repeats them on the Windows test host (`test-studio-on-windows`) and tier 4 on the Linux VM (`test-studio-on-linux`). Studio's own window is driven over CDP with `scripts/studio-drive ... --port <tunnel port>`; everything outside it (Gatekeeper, macOS privacy prompts, Safari during sign-in, the Windows installer, the Linux password prompt) with `drive-host-desktop`. A packaged build takes `--remote-debugging-port`; only `--inspect` is fused off.

```bash
V=<version>                     # as on the feed, such as 3.1.0
MAC_HOST=.agents/skills/test-studio-on-mac/scripts/mac-studio-host.mjs
DESK=.agents/skills/drive-host-desktop/scripts/desk.mjs
```

For each step record a screenshot (`studio-drive shot`) and what went wrong, if anything. At the end of each tier, read the app's `main.log` for errors and warnings (`~/Library/Application Support/Instrument/logs/main.log` on macOS, `%APPDATA%\Instrument\logs\main.log` on Windows, `~/.config/Instrument/logs/main.log` on Linux, or `<copy>/logs/main.log` in a test copy of its own).

## Tier 0: the published files (no setup, a minute)

From this Mac:

- `curl -s https://releases.instrument.work/mac/latest-mac.yml | head -3`, `curl -s https://releases.instrument.work/velopack/releases.latest.json | head -c 400`, `.../latest-linux.yml` and `.../latest-linux-arm64.yml` all name `$V`.
- `curl -sI https://releases.instrument.work/mac/Instrument-mac-$V-arm64.dmg` and `.../velopack/Instrument-latest-Setup.exe` answer 200.
- Every download link on `https://instrument.work/download` (Mac, Windows, and Linux .deb, .rpm and AppImage for x64 and arm64; the home page shows only the one for the visitor's system) resolves to a `$V` file: `curl -sL -r 0-0 -o /dev/null -w '%{http_code} %{url_effective}\n' <link>`.

## Tier 1: macOS, a clean first launch, no account (about 10 minutes)

```bash
node "$MAC_HOST" reset-vm --base macos-test --vm macos-run --host macos-vm --purpose "first-run check $V"
node "$MAC_HOST" install-release --host macos-vm --version $V
```

`install-release` downloads the DMG inside the VM, marks it as Safari would, and copies the app out as a Finder drag does. It reports `signature: valid`, `gatekeeper: accepted` and `stapled: yes`; anything else fails the tier. To check the DMG window itself, run `open ~/Downloads/Instrument-mac-$V-arm64.dmg` over SSH instead, read it with `get_window_state window="Instrument $V" include_screenshot=true`, and drag the app onto Applications with `drag ... delivery_mode=foreground`.

Start it in the background (it waits for CDP, which comes only after Gatekeeper):

```bash
node "$MAC_HOST" start --host macos-vm --release --timeout 120     # run_in_background
node "$DESK" macos-vm get_desktop_state                              # Gatekeeper: "downloaded from the Internet"
node "$DESK" macos-vm click scope=desktop x=<Open x> y=<Open y> delivery_mode=foreground
node "$MAC_HOST" tunnel --host macos-vm --local-port 49183           # run_in_background
```

The Gatekeeper dialog is not in the accessibility tree; click Open by its place in the desktop screenshot. A background click is dropped there, so pass `delivery_mode=foreground`. CuaDriver may ask first to record the screen (its own periodic macOS prompt); Allow it the same way.

Then, over CDP:

1. Welcome to Instrument: Get started.
2. Where do you want to place your Instrument folder? It proposes `Documents/Instrument`. Continue, and answer any macOS prompt for Documents with Allow. `~/Documents/Instrument` exists afterward.
3. Which AI should Instrument use? Three choices show. This is where tier 1 ends.
4. Quit with ⌘Q (`studio-drive press Meta+q`), start again: it reopens on the AI step, not the welcome.

## Tier 2: macOS, signed in, the first chat (about 20 minutes)

Uses `macos-signup-base`, whose Safari is signed in to Google as a test identity, so the sign-up needs no password. The first run on production creates that identity's account and starts its trial; a later run signs the same account in again.

```bash
node "$MAC_HOST" reset-vm --base macos-signup-base --vm macos-run --host macos-vm --purpose "first-run check $V"
```

Install and start as in tier 1, walk steps 1 and 2, then:

1. Sign in to try Instrument’s AI free. Safari opens; finish Continue with Google there (`drive-host-desktop` on Safari), then `desk.mjs macos-vm bring_to_front` the app. The app shows the account signed in, on a trial.
2. The apps step: pick Calendar, and one web app such as Gmail. Allow the macOS prompt for Calendar.
3. It lands on a New Tab with a prompt typed. Send it: the agent replies, and the side panel lists the apps to set up.
4. In a new tab (⌘T), on Auto: "Make me a packing list for a weekend in the mountains as a Markdown file." The reply streams, a file is made, and opening it shows it.
5. "Open the weather for Paris": a browser tab opens and loads the page.
6. Quit and start again: both chats are there with their replies, still signed in.
7. Instrument › Check for Updates…: it says this is the newest version.

## Tier 3: Windows (about 30 minutes)

On the Windows test host, which must be awake. Its installed app and data are someone's, so a first run puts them aside rather than deleting them, and puts them back after.

1. Quit Instrument there, then rename `%LOCALAPPDATA%\Instrument`, `%APPDATA%\Instrument` and `Documents\Instrument` with a `.before-first-run-check` suffix.
2. Download `https://releases.instrument.work/velopack/Instrument-latest-Setup.exe` on the host, check `Get-AuthenticodeSignature` is Valid and signed by the company, and run it with `--silent` (which installs without launching).
3. The installed task (`windows-studio-host.mjs status`) must set `INSTRUMENT_TEST_COPY=1` and `--remote-debugging-port`; re-enroll it per the skill if not. `start --target installed`, `tunnel --target installed`.
4. Walk tier 1's steps, then tier 2's with the host's default browser for sign-in and Outlook or a web app in place of Calendar.
5. Afterward quit, remove the new folders, and rename the old ones back.

## Tier 4: Linux (about 20 minutes)

The Linux VM is long-lived and its installed app (a .deb, run by a systemd unit with `INSTRUMENT_TEST_COPY=1`) is on the previous stable, so it covers the update first and then a first run in a test copy of its own. It is arm64: it says nothing about the x64 packages.

```bash
LINUX_HOST=.agents/skills/test-studio-on-linux/scripts/linux-studio-host.mjs
node "$LINUX_HOST" vm-start --host <linux-host> --vm "<UTM name>"   # with the Mac's screen locked: utmctl start --hide "<UTM name>"
node "$LINUX_HOST" start --host <linux-host> --target installed
node "$LINUX_HOST" tunnel --host <linux-host> --target installed --local-port 49181   # run_in_background
```

1. Command menu › Check for updates: it downloads `$V` and shows Update in the sidebar's foot. Press it: the app quits and the desktop asks for the account password to install the package (polkit). Cancel it once: the app comes back on the old version. Then install as a person who typed the password would: `sudo -n apt-get install -y ~/.cache/instrument-updater/pending/*.deb`, `start` again, and check the user agent says `$V`, the chats are there, and a new chat gets a reply.
2. `stop`, then start a first run beside it: `mkdir -p ~/<copy>-home` (the copy's stand-in home folder must exist), `systemd-run --user --unit=<copy> -p ExitType=cgroup -E INSTRUMENT_TEST_COPY=$HOME/<copy> /opt/Instrument/instrument --remote-debugging-port=48172`, and tunnel that port with `ssh -N -L`.
3. Walk tier 1's steps and tier 2's. The folder step says there is no Documents folder and offers the home folder; Continue takes it. Sign-in hands off to Firefox and back. Linux has no notifications step.
4. Quit with `systemctl --user kill -s TERM --kill-whom=main <copy>`, start it again, check the chats came back, then quit and delete `~/<copy>` and `~/<copy>-home`.

## Report

One line per tier: passed, or the first failure with its screenshot and the `main.log` lines around it. Shut the VM down (`ssh macos-vm sudo -n /sbin/shutdown -h now`; `macos-signup-base` clones ask a password for it, so stop those with `utmctl stop macos-run`) and `release` the hosts.
