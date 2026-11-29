# The Mac window's corner shows two curves

**Status:** open, working as Electron draws it; checked 2026-11-29 on macOS 26.6 with Electron 45 (2.1.0-beta.12), dark theme.

In dark mode, each top corner of an app window shows a small bump: the window's outline and the light line just inside it separate around the curve, with a black sliver between them, though they lie side by side along the straight edges.

## What the pixels say

Read from a screenshot of the top left corner, from the desktop inward:

| Band | Color | Drawn by |
| --- | --- | --- |
| Outline | about `rgb(63 63 63)` | the system's window frame |
| Gap | about `rgb(10 10 10)` to `rgb(18 18 18)` | the frame |
| Inner highlight | about `rgb(68 66 65)` | the frame |
| Ground | `rgb(21 19 18)` | the page, dark `--ground` |

The page paints only `--ground` out to the window's edge; the card everything stands on is inset from it (`WINDOW_CARD_GAP`, [window-frame.tsx](../../apps/studio/src/client/components/window/window-frame.tsx)). No CSS of ours draws a line there. Studio's own window edge was only ever drawn under X11 and went in 6a76dea92. So the two curves are the outline and the inner highlight of the native frame, traced at two different radii.

## Why it is not fixed here

macOS 26 gives windows more than one corner radius (a plain window's and a larger one for a window with a toolbar), and Electron picks one of them for its frame ([electron#47514](https://github.com/electron/electron/issues/47514), [electron#47833](https://github.com/electron/electron/issues/47833)). A maintainer there doubts it can be fixed without a new window option. The workaround in that thread, an empty unified toolbar, needs the traffic lights at their default place, and Studio moves them with the app's zoom (`setWindowButtonPosition`, [traffic-lights.ts](../../apps/studio/src/electron-main/windows/traffic-lights.ts)).

The app window keeps the native frame on the Mac (`frame` and `titleBarStyle: "hiddenInset"`, [app-window-options.ts](../../apps/studio/src/electron-main/windows/app-window-options.ts)), since a frameless window cannot host sheets, so drawing the edge ourselves is not on the table either.

## What would close it

- An Electron release that matches the frame's highlight to the window's radius: look at a dark window's top corner after each Electron upgrade.
- A window option in Electron for the radius, should one land.
