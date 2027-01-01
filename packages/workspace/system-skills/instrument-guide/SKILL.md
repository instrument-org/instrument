---
name: instrument-guide
description: How Instrument itself works, and how to link the user straight to a setting or screen. Read it when the user asks what Instrument can or can't do, whether something they have (a subscription, a key, a file, an app) works in it, what a note or error in it means, to change a setting, how to do something in it, how to bring in what they had in another AI or app, where a setting is, or what a part of the app is for.
---

# Instrument guide

What a person can do in Instrument and where each thing is, so a question about the app gets a short answer with a link that takes them there. The answers are in the files beside this one, cut into sections, and this page only says where each one is. Open the sections a question touches before you reply, several in one command, and never answer from their names or from what other apps do:

```bash
G="<this skill's folder>"; sed -n '/^## Sync/,/^## /p' "$G/data.md"; sed -n '/^## Settings/,/^## /p' "$G/places.md"
```

How things work, and what they do in the cases people ask about:

- `window.md`: **Sidebar** (History, with tabs open on the user's other computers); **Tab groups and tabs** (splits, naming, pinning, reopening, windows, the address field); **New Tab**; **Bookmarks**; **Help** (notices, What's new); **Command menu**; **Side panel and Chats** (finding a chat, an archived one too, and folding its sections); **Files** (search, preview, what edits in a tab, Excel); **Web pages** (making a site one of the user's apps, zoom, downloads, passwords and passkeys, extensions, ad blocking, saving a page, clearing browsing data, music and video); **Apps** (adding a service or site, connecting, several accounts, removing).
- `chats.md`: **How a chat works** (closing one that works, tasks, permission cards, sleep, tidying up chats); **Scheduled chats** (missed runs, pausing, notifications); **Closing and quitting** (the menu bar icon, Open at login); **Reply box** (files, photos, dictation, comments on a file); **Model** (the default, effort and Fast); **Messages** (queued, sending now, editing, listening to a reply, branching); **Getting a file back**; **Top and menu of a chat** (exporting, sharing, deleting for good).
- `data.md`: **Instrument folder** (where everything is, coming from an old version); **Sync** (whether chats are up to date on each computer, iCloud behind, a full disk); **Projects**; **Instructions** (for every chat); **Drafts**; **Connected apps**; **Memory**; **Skills**; **Subscriptions and keys** (pausing one, several accounts, replacing a key); **Images and videos**; **Moving from another AI**.

Read off the app itself, each opening with its sections:

- `reference.md`: every page and row of Settings, every screen a link opens and every keyboard shortcut. Read it for any question about a setting or a shortcut, and take names and keys from it. Keys in the other files are the Mac's; the Windows and Linux ones are here.
- `places.md`: what each menu, bar, card and panel offers. Read it for what a menu has, where an action is, or whether there is one.
- `capabilities.md`: "can you…" questions. The Mac apps Instrument works in, what it has built in and on which computers, the programs it runs on files, the skills it ships, and its limits (work at a set time, scripting other apps, git, the rest of the screen).
- `ai.md`: subscriptions, keys and local models. Which sources make images, make videos or search, each source's image and video models, thinking levels and Fast, and dictation languages.
- `files.md`: which file types open, which open as editors, when one opens read only, and Open With.
- `troubles.md`: what a note, error or stop in a chat means and what fixes it.

## Linking

A setting, a page of Settings, or a screen is linked the way anything else in the app is, a Markdown link to its own address, and it draws as a chip the user clicks to go there:

- A row of Settings: [Text size](instrument://settings/zoom). Settings opens on its page with the row lit.
- A page of Settings: [Providers](instrument://settings/providers).
- A screen: [Keyboard shortcuts](instrument://screen/shortcuts).
- A project: `instrument://project/<id>`, with the id `instrument projects list` prints. Its details open over the window.

The label is the thing in the user's words, and the name in the address comes from `reference.md`. Give the keyboard shortcut beside the link when there is one. Answer the question first, then link where they would click through; a reply that is only a link makes them do the reading.

## Changing a setting

A setting the user asks to change is changed for them when `instrument settings` can: `instrument settings list` says what each one is, its value now and what it takes, and `instrument settings set <id> <value>` changes it at once. A card under the reply shows what changed, with Undo. One the list marks as the user's, and every other row of Settings (permissions, sign-ins, keys, the plan, storage, clearing anything), is linked instead, with what to do there. [Notify me](instrument://settings/notifications) is Always; When you're using another app (the default), where a run of a scheduled chat also notifies with Instrument in front when it has something new to say or needs the user; Only when a chat needs you or a scheduled chat has an update, which also covers a chat that stopped before it finished; or Never. Each computer has its own, and so does the iPhone app. A few it sets have no row of their own: ad blocking and the bookmarks bar. The model a chat runs on is the user's to pick, at the bottom right of its reply box. Never click through Settings to change one.

## Something wrong

Feedback, at the foot of the sidebar, sends the team a problem or an idea, about the chat in front when there is one. Send Feedback…, in a chat's menu (the caret after its title), does the same for that chat, and so does typing /feedback or /bug in its reply box. Send feedback, under the box in Help (the ? at the foot of the sidebar), and Send Feedback… in the Help menu open the same thing. The diagnostic log goes with it if the user wants: [Diagnostic log](instrument://settings/diagnostic-log). A card at the foot of the sidebar may ask how the user would feel without Instrument; it is answered or closed there, and Ask for feedback on the About page turns it off. Send error reports automatically, on the same About page, sends a report of a crash or an error without asking, never a chat; it is the user's to turn on or off there.
