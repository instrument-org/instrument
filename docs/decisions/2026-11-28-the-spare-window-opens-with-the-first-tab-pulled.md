# The spare window opens with the first tab pulled off its row

Date: 2026-11-28

Partly supersedes [A pulled tab keeps its window](2026-11-04-a-pulled-tab-keeps-its-window.md): a pulled tab still opens in a spare window, but no hidden renderer runs until a session first pulls a tab off its row.

## Context

The earlier decision kept a spare window booted from four seconds after any window opened, and booted it again on every wake and every GPU process exit, so that a window was ready whenever a tab was let go. Measured on an installed build with one window open, that was a second app renderer at about 200 MB resident (146 MB of footprint its own) for as long as the app ran. Most sessions never pull a tab off its row.

A drag also took its spare at the press, before anything said the tab would leave its row. With one always waiting that cost nothing. With none waiting, every reorder along a row would have opened a window and left it running.

## Decision

- No spare window exists until a drag needs one. A drag takes its spare as the tab first leaves its row, which is the moment its picture comes up at the pointer, and a move from a menu takes one only when it opens a window of the tab's own. The first one a session takes is opened there and then ([`tab-carry.ts`](../../apps/studio/src/electron-main/windows/tab-carry.ts), `spareFor`).
- From the first spare a drag takes, one is kept booted and hidden as before, started again on a wake or a GPU process exit ([`waiting-spare.ts`](../../apps/studio/src/electron-main/windows/waiting-spare.ts)). A person who pulled one tab off is likely to pull another.
- A release that comes before a spare opened for the drag is up waits for its page, up to ten seconds, with the tab's picture grown to where the window will stand. No window is shown before it has something of its own drawn.

## Alternatives

**Opening the spare at the press, and closing it when the drag ends on its row.** It gives the boot the longest head start. It also makes the commonest drag, a reorder, open a window: making one holds the main thread for a moment just as the drag starts, and a renderer's boot is spent on a window thrown away a second later.

**Opening it only on the release.** The simplest rule, and the whole boot then lands after the person has let go. Leaving the row is as sure a sign, and comes earlier by however long the tab is held off it.

**Closing a spare whose drag came back to its row.** It keeps a session that only strayed off the row once at one renderer. It also means the next drag off the row waits again, and it adds a second rule for when a spare goes. Off its row means sixteen pixels past the window's edge, where the tab's picture is already at the pointer.

## Consequences

- A session that never pulls a tab off its row runs one renderer per window, at launch and after a wake.
- The first tab a session lets go in the open can stand as a picture for as long as a window takes to open, less the time it was held off its row. In a development build on a fast computer, driven off screen, a release straight after leaving the row was answered in about 0.8 s, against 0.35 s for one held three seconds, by which time the spare was up. A window that takes more than ten seconds to open sends a tab group's tab back to its row.
- The first Move Tab to New Window of a session waits for a window to open, as New Window does.
- Dragging a tab from one window's strip to another's takes it off its row on the way, so that too starts keeping a spare.

## Implementation

- `60402e623`: the spare taken as the tab leaves its row, the keep-ready rule, and the wait on a release.
