# The workspace's host redoes whole-chat work for every record a turn writes

**Status:** open. The menu symbols are kept by name, and reading a chat costs little more the longer it is; the views, the digest and the draft read are measured and unchanged.

## Context

The agent runs on the workspace's host thread ([workspace-host.md](../architecture/workspace-host.md)), and so does everything that reads a chat for the window. That is one thread for every chat in the workspace. A turn in a long chat costs it about twice the CPU of the same turn in a short one, and every other chat's stream, its Stop and the window's reads of chats wait on it.

The host's thread has a budget: main's supervisor kills a host that leaves six pings 5 seconds apart unanswered (`HOST_UNANSWERED_PINGS_LIMIT` in [protocol.ts](../../packages/workspace/src/lib/workspace-host/protocol.ts)), and every turn in it ends. So any synchronous work on that thread stays well under 30 seconds. Each record's rework below is one such stretch, it grows with the chat's length, and nothing bounds it.

## What we found

Measured while the workspace ran in Electron's main process; the code measured is the code the host runs. One stand-in turn (12 tool steps and a 500-word reply, about 13 s, about 92 records written), production build on a Mac Studio, developer mode on. Short is a chat of about 500 record lines, long one of about 5,500 (300 turns).

| Main process, CPU seconds per turn | Short | Long |
| --- | --- | --- |
| All threads, 3 runs | 1.42 to 1.62 | 2.58 to 2.86 |
| Main thread alone | 0.89 to 0.96 | 1.84 to 1.91 |

About 80% of the growth is on the main JavaScript thread. The call counts are the same at both lengths; each call walks 10 to 30 times as many items. From CPU profiles of the main thread, two per length, in ms per turn:

| Work | Where | Short | Long | Runs |
| --- | --- | --- | --- | --- |
| Queued writes laid over the fold: a new message map, a copy of `writtenBy` and a sort of every message | [chat-records.ts](../../packages/workspace/src/lib/records/chat-records.ts), since removed | 16 | 209 | On every read of the chat while any write of it is queued, about 11 per record written. `listChildTasks` ([children.ts](../../packages/workspace/src/lib/chat/children.ts)) is the largest caller, 74 of the 209 |
| Developer notes for the whole session | `developerNotesWithBodies` in [developer-notes.ts](../../packages/workspace/src/lib/transcript/developer-notes.ts) | 19 | 198 | Developer mode only, every 400 ms while a reply streams |
| The model request: the whole history rebuilt, a promise per part | [prepare-model-messages.ts](../../packages/workspace/src/lib/prepare-model-messages.ts) | 20 | 144 | Once per step. Mostly the price of the request |
| Garbage collection | | 41 | 145 | Follows the rows around it |
| Transcript views filtered and merged from every message | `conversationView`, `stepsView`, `mergeViews` in [views.ts](../../packages/workspace/src/lib/records/views.ts) | 23 | 119 | Each transcript read |
| The chat's digest for its sidebar row, from scratch | `digestOf` in [chats.ts](../../packages/workspace/src/lib/chat/chats.ts); [workspace-index.ts](../../packages/workspace/src/lib/workspace-index.ts) keeps none while the chat has writes queued | 11 | 93 | Once per record written |
| The session built again from its records: every message sorted, every part regrouped | `#build` in [fold.ts](../../packages/workspace/src/lib/records/fold.ts), since only the messages the new records are of | 11 | 79 | Once per record written |
| The chat's whole log read and parsed from disk to find which drafts it has | `draftMessagesIn` in [send.ts](../../packages/workspace/src/lib/drafts/send.ts) | 7 | 42 | Per send |

The rows the app chooses to redo (the overlay, the views, the digest, the fold and the draft read) are about 470 ms of the 980 ms the main thread grows by. With those flat and developer mode off, the long chat's turn would cost the main thread about 1.1 to 1.2 CPU-s, near the short one's; that is a sum of profile rows, not a measured run.

One cost did not grow with the chat. Each rebuild of the application menu took about 33 ms of the main thread, nearly all of it `nativeImage.createMenuSymbol` called again for every row, 76 calls for 66 names with the developer menu shown. [symbol.ts](../../apps/studio/src/electron-main/menus/symbol.ts) makes each name's image once and every menu built after shares it. Over the 22 s profiled around one turn, the rebuilds took 196 to 205 ms before (production build) and 11 to 12 ms with the images kept (development build), two profiles each. In the running app every icon row has a template image, none empty, so macOS tints one shared image per row for the theme and for a disabled row.

A window focus asks for the menu twice: [menus/index.ts](../../apps/studio/src/electron-main/menus/index.ts) listens to Electron's `browser-window-focus` and to the window's own `window.focus-changed`, which an app window publishes on focus and on close, since the app's event can arrive before the window in front is recorded. [rebuild-menu.ts](../../apps/studio/src/electron-main/menus/rebuild-menu.ts) builds it once for every ask in a tick, and not at all where the rows and what they act on are what is up. A rebuild is about 1 ms in an isolated process, but one that lands while the computer is short of memory has held the main thread for up to 9 s.

The first and seventh rows are resolved. A record is folded as it is queued, so nothing is laid over a read ([chat records](../architecture/chat-records.md#writing)), and the fold builds again only the messages a new record is of. Writing a reply's 92 records to a made-up chat, each with the 11 reads the app makes of it, main thread ms per reply, the median of 20:

| Record lines | Reads, before | Reads, after | With their views, before | With their views, after |
| --- | --- | --- | --- | --- |
| 500 | 28 | 9 | 36 | 15 |
| 2,000 | 103 | 10 | 104 | 36 |
| 5,500 | 255 | 19 | 334 | 84 |

A held chat of 5,500 lines (5 MB of records) keeps about 8 MB of heap, 0.7 MB more than before.

Not established: the scaling is read from two lengths and the code, not a third point; a real model writes records at a different rate than the stand-in; the 0.2 CPU-s of growth off the main thread is unattributed; nothing was run on efficiency cores.

## What might resolve it

- **The digest.** Compute it at turn boundaries and on a trailing timer while a turn runs. The row's last reply time, file count and message count would then lag mid-turn.
- **The views.** Keep what was built of each message, as the fold does, and merge only the messages that changed.
- **Drafts on send.** Answer from the fold already in memory when the chat is open.
