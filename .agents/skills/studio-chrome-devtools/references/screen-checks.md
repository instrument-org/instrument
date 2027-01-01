# Checking screens

The scripts named here are in `.agents/skills/studio-chrome-devtools/scripts/`. `scripts/studio-drive` is at the repo root.

## Sweeping the screens for errors

`sweep-screens.mjs` walks every screen of the app window and reports the console errors, warnings and uncaught exceptions each one produced, named by screen:

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/sweep-screens.mjs --workspace documents
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/sweep-screens.mjs --workspace documents --allow-reload --args '{"reload":true}'
```

The screens come from `SCREEN_HREFS` and `SETTINGS_HREFS` in `apps/studio/scripts/drive-routes.ts`, where a new screen is a type error until it is listed. An app, a chat, its Context page and one of its tasks are read off the running app, so no id written down here goes stale; `skipped` names what the workspace has none of, which is why the run wants a fixture with a chat and a task. An address the window did not go to is a `not shown` problem. `reload` restarts the renderer first, which is the only way to see what a screen logs while it _mounts_; it costs the wait, so it is off by default.

Enabling the `Runtime` domain replays the console buffer, so a run would otherwise open by reporting whatever the window logged earlier — an older run's errors, or a person's — as its own findings. Nothing is recorded until the walk starts, and the reload happens before the enable so the buffer it clears is not the one that replays.

The event subscription behind it (`app.cdp.on`) is available to any sequence; the domain that emits them still has to be enabled (`app.cdp.send("Runtime.enable")`).

It also reports each control a press cannot reach because it lies in the window's drag area, which neither a screenshot nor `click` shows: Electron takes every `drag` box in the page whatever is drawn over it. `drag-audit.mjs` runs that check alone, on the screen up now, or with `--args '{"setup":true}'` on each setup step in turn (boot a `--scenario` that opens setup with a workspace behind it, such as `quit-after-chatgpt`). Run it after changing a drag area or anything drawn over one.

`align-audit.mjs` finds what sits a pixel or two off what it should line up with: an icon (an `svg`, the tile it sits on, or a small ringed mark such as a choice's number) whose middle is off the middle of its label's capitals, and a row in a stack whose first letter or first icon's middle starts 1 to 4px from where the other rows' do. It walks a new tab, a chat's transcript and task, Files, the browser's start page, Apps, What's new, a stand-in chat with a question card, the command menu and each Settings section, a page at a time down each scroller, opening every popup trigger and resting the pointer on each kind of row that shows more under it. Each offset of `threshold` px or more (default 1) is written to `out` as three crops: as drawn, with the measurement drawn beside it, and moved by the offset. `findings.json` lists them worst first, with the components they sit in. `zoom` sweeps at another UI zoom, and `here` measures only the screen up now. Icons in this app sit about 0.4px above the capitals' middle, so that is the baseline, not a finding.

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/align-audit.mjs --workspace documents --args '{"out":"<dir>","chat":"red-and-blue-squares","threshold":0.75}'
```

## Checking for flicker

`flicker.mjs` reads every frame the window draws during an action (a CDP screencast at half size; `burst`'s pictures are 50 ms apart and would miss a flash of a frame or two) and reports what flickered: a region that left a look it had held and was back at it within 400 ms, and an area that dropped to the window's bare background between two looks. It opens a new tab, opens a chat in a new tab, switches tabs, opens and switches tab groups, and streams a long Markdown reply from the stand-in model, paced a few words at a time.

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/flicker.mjs --quiet --clean-room flicker --args '{"out":"<folder>"}'
```

Per action it gives the frames read, the frames with flicker, the largest area, the frames with a bare area, and each finding with the box around it and three pictures in `out`: the frame before, its worst frame and the frame after. `only` names the actions to run. It detects only: a mark meant to pulse once and settle reads as a finding, and the pictures tell which it is.

## Checking for jumps on a slow computer

`jumps.mjs` finds what moves or changes its words as main's answers land. A fast computer hides it, since they land together: the script holds every question the window asks main and lets them through one at a time. Run it after adding a section, a row or a line that waits on a read.

```bash
scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/jumps.mjs --quiet --allow-reload --workspace documents --args '{"screens":["/apps/"]}'
```

It takes about 30 seconds a screen, and looks at each twice: opened in a running window, and with the window reloaded on it. `jumps` names the route whose answer moved something, how far, and the words that moved or changed. `shifts` is what Chromium itself saw move, including a jump that is back a frame later. It reports and passes no judgment: a transcript arriving is meant to move. `finished: false` means the run hit its limit and its list is partial. A window remembers how much some sections showed last time, so the first launch of a fresh fixture jumps where later ones do not. The installed app logs `Layout shifts:` for the same thing in real use ([layout-shifts](../../../../docs/follow-ups/layout-shifts.md)).
