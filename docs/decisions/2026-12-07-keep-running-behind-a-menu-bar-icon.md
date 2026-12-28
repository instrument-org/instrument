# Keep running behind a menu bar icon

Date: 2026-12-07

Partly supersedes [Stay in the Dock when the last window closes, on macOS](2026-10-15-stay-in-the-dock-when-the-last-window-closes.md) and [Closing a window stops the chats at work in it](2026-11-24-closing-a-window-stops-its-chats.md): Cmd+Q on macOS and closing the last window on Windows and Linux no longer quit while the icon is up.

What its menu lists and its dots are superseded by [The menu bar shows what is scheduled and working](2026-12-22-the-menu-bar-shows-what-is-scheduled-and-working.md), and the working dot's color by [The menu bar icon is one color](2026-12-26-the-menu-bar-icon-is-one-color.md).

Carried out for [scheduled chats](../plans/scheduled-chats.md), which run only while the app runs.

## Context

On Windows and Linux closing the last window quit the app, and on macOS Cmd+Q did, so work the person meant to leave running (a chat at work, and soon a schedule) stopped the moment they put the app away. Staying resident needs somewhere to come back from with no window: the Dock does that only on macOS, and only until Cmd+Q. A menu bar or tray icon is that place on every platform, and the one people already know from other apps that run in the background.

The design was settled over the menu bar wireframe rounds of 2026-11-14 (final pick: a plain glyph with a dot for state, a menu of what needs the person and what is working) and the scheduled chats rounds of 2026-11-30, which made the menu scheduled chats' second home.

## Decision

- **With scheduled chats.** The icon, Keep running and Open at login come with the Scheduled Chats feature, since its runs are what need the app running; without it the app closes and quits as before.
- **A setting, on by default.** Settings › General › Keep running in the menu bar (the system tray off macOS).
- **What puts the app away.** With it on, Cmd+Q on macOS, and Quit in the app menu, put the windows away as they are and leave the chats working. Closing the last window leaves the app running on every platform. The icon's Quit is the quit, and asks about running work as every quit does.
- **A close still stops its window's chats.** Closing a window stops the chats at work in it, asking first, as before: the work that keeps going is what Quit put away, never a side effect of a close.
- **The Dock.** On macOS the Dock icon is there only while a window is up, since the menu bar icon is the app with none.
- **The menu.** It sums up and lists the chats that need the person, then those working, with New Chat, Open Instrument, Settings and Quit. The icon carries a green dot while a chat works and an orange one while one needs the person.
- **The first time.** The first time the app is left running with no window, a notification says it is still running and how to quit.
- **Open at login.** A setting, off by default. A launch from login brings the windows back off screen, waiting for Open Instrument.

## Consequences

- With the setting on, the app quits only from the icon, so a staged update waits longer to install, as it already did for a Mac app staying in the Dock.
- Turning the setting off takes the icon away and brings back the windows Quit put away.
- An instance an agent drives keeps the icon out of the person's menu bar unless the run asks for it.

## Implementation

- [The icon, its menu and what Quit does](../../apps/studio/src/electron-main/tray/tray.ts)
- [`quitsWithLastWindow`](../../apps/studio/src/electron-main/lib/quit.ts)
- [Open at login](../../apps/studio/src/electron-main/tray/login-item.ts)
- [The settings](../../apps/studio/src/client/components/settings/general-section.tsx)
