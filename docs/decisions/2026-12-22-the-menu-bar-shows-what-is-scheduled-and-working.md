# The menu bar shows what is scheduled and working

Date: 2026-12-22

Partly supersedes [Keep running behind a menu bar icon](2026-12-07-keep-running-behind-a-menu-bar-icon.md): what the menu lists and the icon's dots.

The working dot's color is superseded by [The menu bar icon is one color](2026-12-26-the-menu-bar-icon-is-one-color.md).

## Context

The menu listed every chat that needed the person first, and the icon carried an orange dot while any did. A card is answered within minutes or never: a chat the person walked away from keeps its question open for good. So a few chats from weeks back sat above the one just scheduled, and the dot never went out. The icon is there for scheduled chats, and most of what it showed had nothing to do with them.

## Options

- **Only schedules.** The icon plain in every state, the menu listing scheduled chats alone. Leaves no place to see a chat still working after Cmd+Q has put the windows away.
- **Schedules and working.** The same, with the chats at work and the green dot, both of which clear by themselves.
- **Recent questions.** Needs you kept, a chat leaving it after a day. Still repeats what the notification and the sidebar show.

## Decision

Schedules and working.

- **No Needs you, and no orange dot.** A question is told by its notification and shown in the app's own lists.
- **A scheduled run that stops at a question** says so on its own row, until its next run comes due.
- **Paused chats** stay in the list, last, so the menu shows every schedule there is.
- **No summary line and no New Chat.** The sections say what the line did, and a new chat is one press past Open Instrument.

## Implementation

- [What the menu lists](../../apps/studio/src/electron-main/tray/tray-view.ts)
- [The icon and its menu](../../apps/studio/src/electron-main/tray/tray.ts)
