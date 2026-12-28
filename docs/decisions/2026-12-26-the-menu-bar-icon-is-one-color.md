# The menu bar icon is one color

Date: 2026-12-26

Partly supersedes [The menu bar shows what is scheduled and working](2026-12-22-the-menu-bar-shows-what-is-scheduled-and-working.md) and [Keep running behind a menu bar icon](2026-12-07-keep-running-behind-a-menu-bar-icon.md): the color of the dot that says a chat is working.

## Context

The icon had a green dot while a chat worked. Everywhere else in the app a green dot is something unread, and work is a spinner, so the icon said a reply was waiting when none was. A color also kept the icon with a dot from being a template image on macOS, so its glyph was black or white by the system's appearance, which is not always what the menu bar over the wallpaper has.

## Options

- **Keep green.** The menu bar has no unread dot to confuse it with, but the person learns the color in the app.
- **An animated icon.** Says work as the app does, and moves at the edge of the screen for as long as a chat works.
- **A dot in the icon's own color.** Says something is going on and claims nothing else.

## Decision

A dot in the icon's own color. The icon is a template image on macOS in both states, tinted by the system. On Windows it stays black or white by the taskbar's theme, and on Linux white. The clear ring around the dot is wider than the colored one needed, since the two are told apart by the gap alone.

## Implementation

- [The images](../../apps/studio/scripts/generate-menu-bar-icons.ts)
- [Which image each bar gets](../../apps/studio/src/electron-main/tray/tray.ts)
