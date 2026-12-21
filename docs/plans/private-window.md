# Plan: private windows

Status: open.

A private window is Instrument's Incognito: its chats and its browsing last only while a private window is open, and nothing from them reaches the workspace, the synced copy or this computer's history. It works the way a Chromium browser's Incognito works, feature by feature, and where Instrument has a feature Chromium does not (chats, the agent, synced stores), the same three rules decide it.

## The three rules

Chromium gives every per-profile service one of three behaviors in Incognito. Every Instrument feature that keeps state takes one of the same three:

| Rule | Chromium | Instrument |
| --- | --- | --- |
| Own copy, gone at the end | cookies, cache, site storage, site settings, zoom | the private chats' records, the work folders, the browser session, permission and folder grants made in private |
| Reads and writes the regular profile | bookmarks, search engines, the spelling dictionary | bookmarks, projects, apps, settings, files saved to the person's own folders |
| Off | history, reopen closed tab, window restore, sync, Most visited | the activity and action logs, the chat list, drafts, closed-window lists, hover pictures, thumbnails, `tab-groups.json`, memory and skill writes |

## One private session

Every private window shares one private session, as every Incognito window shares the one off-the-record profile. The session starts with the first private window and ends when the last one closes or the app quits (`apps/studio/src/electron-main/lib/private-session.ts`). Its end deletes every private chat and its work folder and clears the private browser session.

Tabs move between private windows freely and never between a private window and a normal one, in either direction.

## Where the flag lives

Nothing threads a "private" argument through signatures. Three ids carry it:

- **A chat** is private when its records are in the private folder: `isPrivateChat(id)` (`record-folders.ts`) asks the index, never the id's shape, since a 1.x task kept its own name as its id. A private chat's id is random (`p-` and twelve characters), never the first words of the message.
- **A window id** is in main's set of private windows (`isPrivateAppWindow`, `app-window-ids.ts`), as spare windows are tracked. The window's renderer reads `--private` from its arguments.
- **A tab's browser session** is the private partition (`privatePartition()`), one per private session.

## Where things are

- A private chat's records are in the machine folder's `private/chats/<id>/`, never in `records/`, so the copier never sees them. `record-folders.ts` keeps them in a second index of its own.
- Its work folder is the usual `workDir`, deleted with the chat.
- Its drafts are in `private/drafts/`, the drafts root main routes a private window's draft ops to.
- Launch deletes the work folder of every chat in `private/chats/`, then `private/` whole, before the chat index loads. That cleans up after a crash.

## The agent in a private chat

A private chat is a third kind of session, set by the same switches that narrow a task:

- `Memory/` and `Skills/` are read-only (`keepsMemory` false in `roleLayout`), which the shell, the file tools and the OS sandbox all enforce.
- `memory save` and `memory forget` are refused through the capability table's `where`, with one added field.
- Bookmarks, projects, apps and settings write through. Files saved to the person's folders stay, as downloads do.
- One line in the environment notes says the chat is private.
- Claude Code runs with `persistSession: false`.
- An "Always allow" or a folder grant lasts only for the private session.

## Visibility

Normal chats never see private chats: the chat list, search, `$INSTRUMENT_CHATS`, the agent's chat commands and the activity log leave them out. A private chat's agent can read normal chats, as Incognito's address bar reads the regular history. The person's private window shows none of them and no history (the side panel, the command menu, History, the chat list and the browser start), as an Incognito window shows no history and no Most visited.

## Browsing

- One in-memory partition, `private-<uuid>`, shared by every private window, made at the session's start. Its first call is `clearStorageData({ storages: ["cookies"] })`, which gives it a fresh camera and microphone id salt (`MediaDeviceIDSalt::Reset`). Never call `setSpellCheckerLanguages` or `setDownloadPath` on it: both write the `Preferences` file it shares with Electron's default session.
- At the end, `clearStorageData()` and `clearCache()`, since Electron never frees an in-memory partition before quit.
- Third-party cookies are blocked by the partition's request hook, as Chromium's `kIncognitoOnly` default does: a request to a site other than the page's own drops its `Cookie` header and its `Set-Cookie` response headers. A script in a cross-site frame still reaches `document.cookie`.
- Extensions are not loaded (Electron refuses them in an in-memory session).
- History, saved back and forward lists, thumbnails, site icons on disk, zoom, session cookies kept across launches, reopen closed tab and the downloads list are off. Downloads themselves land on disk, as in Chrome.
- A site's icon comes from the copies already kept or from the page itself, fetched over the private session. The icon service is never asked about a private window's sites.
- The address bar reads normal history and bookmarks, sends nothing to a remote suggestion service and shows no Most visited.
- Permissions: a block carries in, an allow becomes an ask, and nothing set in private is written back.

## Windows

- File › New Private Window (⇧⌘P), also in the Dock menu.
- A private window never comes from a spare, never saves its bounds, groups or tabs to disk, is never reopened by Reopen Closed Window or restored at launch, and never appears in `tab-groups.json`.
- The private windows share one store of groups apart from `groups.json`, held in memory only, so a tab moves between private windows as it does between normal ones.
- Links, notifications, phone chats and agent page opens from outside go to a normal window.
- The window is tinted and carries a Private badge by the traffic lights.

## Asking before it is lost

- Quit and Restart to Update keep everything the dialog asks today (working chats, commands, downloads) and add one line when a private chat exists, working or not: "Quitting deletes your private chats."
- Closing the last private window asks only when its downloads are running, as Chrome does.

## Notifications and reports

- A private chat's notification says only that a private chat finished.
- An error report strips the id of every private chat this run made, whether its chat still exists or not.
- The AI request log, the action log and the session id header to the gateway leave private chats out.

## Shared, as in Chromium

GPU caches, crash dumps and network settings stay shared with normal browsing.

## Checking it

One end-to-end test diffs the workspace folder and the machine folder before a private session and after its end: anything a private chat or private browsing left behind fails it, whichever write left it.
