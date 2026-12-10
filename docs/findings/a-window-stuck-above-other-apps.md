# A window stuck above other apps that macOS reports as normal

**Status:** open, seen twice, on 2.1.0-beta.22 (macOS 27.0) and 3.0.10-beta.0 (macOS 27.0.1, 2026-12-10), and not reproduced. Restarting macOS's window manager clears it; nothing in the app is known to cause it.

## What it looked like

One of two app windows stayed stacked above the frontmost app's windows, would not tile, and ignored other apps' always-on-top rules, while the other window behaved normally. That window had been restored after an automatic update restart, and around the time it went wrong a link opened from the app while its windows sat on two different Spaces.

## What the window's own state showed

Read from outside the process while it was stuck (the packaged app has no inspector port):

- `CGWindowList`, the accessibility tree and SkyLight's window iterator (`SLSWindowQueryWindows`, then the iterator's tags, attributes, level and sub-level, as yabai reads them) gave the stuck window and the healthy one the same values: level 0, sub-level 0, the same Space, the same tag and attribute bits, no parent window. `CGSGetWindowTags` returns zeros for another process's windows, so it cannot answer this.
- The main process sat near 0% CPU, so nothing in the app was raising the window again.
- Only the stacking order was wrong: the window sat at level 0 above the frontmost app's level 0 window.

`killall WindowManager` put it back in order at once, with the app untouched. So the state that went wrong was the window manager's, not a flag the app set on the window.

## What was ruled out

- **The update restore.** A window the app shows after restarting for an update goes up below other apps by a one-level drop until its first focus (`on-screen.ts`, `setAlwaysOnTop(true, "normal", -1)`, undone on `focus`). A standalone Electron 45.4.1 script with the same calls left the window at level 0 after its first focus, tiling and stacking normally.
- **A link opened across Spaces.** With windows on two Spaces, a link opened in the window on the current Space, switched Spaces when it was already open in the other one, and went back to the current Space after that tab group closed. No window stuck on top.
- **A change in the release.** The window code (`src/electron-main/windows/`) is unchanged between beta.21 and beta.22.

## The second sighting

One of three app windows, spread over two displays, stayed above the frontmost app (a terminal) just after the person moved windows between Spaces and displays; clicking the other app windows did not bring them in front of it. The app had launched about four hours earlier from an update the person chose to install, so the restart path's one-level drop never ran (no `Back from an automatic restart` line in the log), and no app code changes this window's level or Spaces outside tab carry, which logs nothing to say whether it ran.

Read while stuck: `CGWindowList` put it first among level 0 windows, above the active app's; SkyLight gave it and both healthy app windows level 0, sub-level 0, and the one current Space of its display (not every Space). WindowManager's log showed only drags ending and window order changes around the time. The main process was idle apart from a brief spike.

## If it happens again

Leave it stuck and read the stacking order and each window's level, sub-level, tags and Spaces through SkyLight before anything else; compare against a healthy window of the same app. Note what was done just before: Spaces moved, a display attached, a tab dragged to a new window (`tab-carry.ts` shows its spare window on every Space when the tab comes from a full-screen window). `killall WindowManager` is the workaround.
