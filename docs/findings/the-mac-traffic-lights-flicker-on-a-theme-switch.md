# The Mac traffic lights flicker on a theme switch

**Status:** accepted as is, Electron's doing; checked 2026-11-30 on macOS 26 with Electron 45 (2.1.0-beta.15).

Switching the theme (⌘⇧L, or Settings) makes the window's traffic lights jump to the window's top for about a frame, their top third cut off by its edge, before they drop back into place. Nothing else moves, and it happens on a theme switch alone.

## Why

Studio places the traffic lights well down from the window's top, centered in the band above the card and moved with the app's zoom (`setWindowButtonPosition`, [traffic-lights.ts](../../apps/studio/src/electron-main/windows/traffic-lights.ts)). Electron does that by making the title bar's container taller than the system's own and placing the buttons in it (`WindowButtonsProxy`). A theme switch sets `nativeTheme.themeSource` ([theme-utils.ts](../../apps/studio/src/electron-main/lib/theme-utils.ts)), the window's appearance changes, and AppKit lays the title bar out again at its own height. The buttons are placed from the container's bottom edge, so the shorter container carries them up past the window's top. Electron's `OnNativeThemeUpdated` posts a redraw that sets the container back, which is the drop back into place.

A window whose buttons sit where the system puts them never shows it, since its container is already the system's height; the deeper ours sit, the further they jump.

## Why it is left

It lasts a frame, only on a theme switch, and is in released builds. Hiding the buttons around the switch would trade the jump for a blink, and a real fix is Electron's, in how its redraw follows an appearance change.

## What would close it

- An Electron release that keeps the buttons' place through an appearance change: switch the theme after each Electron upgrade.
