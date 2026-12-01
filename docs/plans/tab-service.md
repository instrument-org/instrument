# One owner for every tab

Status: done. The back history of a discarded page, the table of where opens land, and keeping a page a person entered something into are done. Step B is done: every change to the tabs is a named command with plain data ([`tab-ops.ts`](../../apps/studio/src/client/components/window/tab-ops.ts)) that the main process applies in the order asks arrive ([`tab-service.ts`](../../apps/studio/src/electron-main/stores/workspace/tab-service.ts)), and a window mirrors it. Step C is done: main makes the guest of each page tab a window opens, from what the open carries, and ends a page's guest as its tab goes, and reads which pages are kept only as a step of a tab's history ([`tab-guests.ts`](../../apps/studio/src/electron-main/stores/workspace/tab-guests.ts)), where each window inferred all three. Main decides every ask an agent makes of its tabs ([`agent-tab-asks.ts`](../../apps/studio/src/electron-main/windows/agent-tab-asks.ts)). It answers an agent's page opens, its `adopt` and its `restore` from the tabs it keeps, making the guest in a window it picks, its group changes (sides joined, pin, name), its bookmarks, a page's text, and its closes of a tab or a group with or without a window open, putting what closed on the closed list itself ([`agent-tab-closes.ts`](../../apps/studio/src/electron-main/stores/workspace/agent-tab-closes.ts)). With no window open, main answers every ask: a chat with no tab in any group is given a group of its own, listed by the next window as a phone's chat is, the agent reads its group, a page's text, the places visited and the bookmarks from what main keeps ([`agent-tab-reads.ts`](../../apps/studio/src/electron-main/windows/agent-tab-reads.ts)), and what needs a window on screen is refused; with a window open, main hands what it leaves to one window with the chat's tab as main reads it. A page opened with no window open is mounted in a window out of sight until a window shows its group, which takes it with its history ([`page-host.ts`](../../apps/studio/src/electron-main/windows/page-host.ts)), as is one opened in a chat's group that only a window closed to come back lists, with windows open or none, and main keeps such a page's address and title current as it navigates. With a window open, the window answers only `list` and `history`, whose names for screens, drafts and tasks come from caches only a window has, and the asks that need its screen; that split stays. Step D is done: critical memory puts away pages and the screens windows keep out of sight from one list by last seen ([`page-lifetime.ts`](../../packages/workspace/src/machines/page-lifetime.ts), [`kept-screens.ts`](../../apps/studio/src/electron-main/windows/kept-screens.ts)). Step E is done: every open carries the gesture and where it was asked from, read through one table ([`open-ask.ts`](../../apps/studio/src/client/components/window/open-ask.ts)), and main keeps the closed list ([`closed-list.ts`](../../apps/studio/src/electron-main/stores/workspace/closed-list.ts)); pages, screens and files still open through three calls.

## Problem

Until step B, each window kept the tabs of every group in its own store, changed them there, and wrote a group's whole record to the main process, which stored it and passed it on. The last write won: two windows that each opened a tab in one group before hearing of the other ended up with different tabs, the file kept one of the two, and nothing later brought them back together.

Around that, one tab's facts are spread over several places and inferred from each other:

- Whether a tab is the agent's is read from the group it stands in, a mark on it, and which window made its guest.
- A page with no place in a strip stands in a hidden `page:<id>` group so that it has a group at all.
- Which guests are alive follows from a comparison of the tabs drawn and the guests made (`reconcile-guests.ts`) in each window.
- An agent's ask goes to one window's renderer, which answers or times out. With no window able to answer, the agent has no tabs.
- An open is decided by twelve options read in a different order for a page, a screen, an app and a chat.

## Design

A tab service in the main process owns every tab. A window draws what it says and asks it for changes, and so does an agent.

### What a tab is

Five separate facts, none derived from another:

| Fact | Values |
| --- | --- |
| Content | A page or a screen, with its history |
| Owner | The person, or a chat whose agent made it. The person using it makes it theirs |
| Place | Unlisted, or a group, a side and a position |
| On screen | Which windows draw it. Read from what each window shows, never stored |
| Life | Live, asleep or discarded |

A tab's id never changes: not when it moves, changes owner, comes into a strip or goes to another window. An agent makes unlisted tabs and tabs in groups the person has, and never makes a group: with no window open, the app gives a chat with no tab in any group a group of its own, as it does a chat sent from a phone, which the next window lists.

### How a change travels

1. A window sends a command: open, place, select, close. It names ids, so a command means the same whatever else has happened.
2. The service applies commands in the order they arrive, through the same pure functions the windows use (`tab-model.ts`).
3. It sends what changed, with the ask it answers, to every window. Every ask is answered, one that changes nothing too, and messages from main to one window arrive in order, so no window can miss a change and none needs a revision number.
4. A window shows its own commands at once, over the last state it heard, and replays the ones not yet answered over each new state.

A command that no longer applies (a tab closed under it) does nothing, and the window shows what the service has.

### What lives and for how long

As in Chromium, nothing counts tabs: memory decides. Only a critical level puts tabs away, one each reading, every 5 seconds while it lasts, from one list of pages and screens by when each was last seen, the one seen longest ago first. A tab seen in the last 10 minutes stays. Chromium's Memory Saver, which puts tabs away on a timer, is off unless a person turns it on, so the clocks here (an hour for a page a person has seen, 15 minutes for one only an agent opened) and the count of screens a window keeps drawn (`KEPT_SCREENS`, 10) are the app's own and stay as they are. A page put away keeps its address and what was behind it; a screen is drawn afresh from its address.

A tab is never put away for the reasons a browser built on Chromium keeps one, each read from the tab rather than guessed. The discard clocks keep a page for all of them, and so does critical memory:

| Kept while | Read from |
| --- | --- |
| On screen | What each window draws |
| Playing sound that is not muted or stopped less than a minute ago, downloading, or open in DevTools | The guest |
| A video in its own floating window | The page's `enterpictureinpicture`, told by its preload |
| In a call on the microphone or camera | The page's own tracks, told by its preload |
| An agent is working in it | Its commands and its turn |
| A person entered something since the page loaded | A real `input` in a field, told by its preload, and a field the browser filled again on Back or a reload. A character typed into a frame below the main one counts, since nothing says where it landed |

A key pressed in a page is not on the list: nearly every page a person has looked at has had one, and a rule that kept them all would put nothing away.

Chromium's other reasons are left out. A page here is given no USB or Bluetooth device and no notifications, so it holds neither. A PDF comes back at its start, which loses a place and nothing entered. A list of sites to always keep is a setting, to add when someone asks for it.

A screen keeps only two of these: on screen, and playing a film or sound a person can hear. It never sleeps: it stays loaded until the window's count lets it go or critical memory puts it away. Each window tells main which screens it keeps out of sight and whether each plays; main times each from when it first heard it out of sight, on the clock the pages use, which stops while the computer sleeps, and tells the windows keeping the one it puts away.

### What stays

Pages stay `<webview>` guests, each window stays its own renderer, and a page that moves to another window is made again there unless the window itself is carried. The group files stay where they are.

A screen stays drawn in its window while another tab or group is up, out of sight on the side it was up on (`kept-screens.ts`), as a page's guest stays in the pool. Its count is capped in the window, and critical memory reaches it in one list with the pages.

## Steps

Each lands by itself and leaves the app working.

- **A. Pin what it does.** The table of gestures by kind in `use-openers.test.tsx`, beside the reducer tests there are. Done. A plain click on a page or a screen goes to the tab up, a blank New Tab like any other. An app, a chat, and a built-in page opened from a blank New Tab take its place where its group has one side; on a side of a split they open beside it, and a New Tab with a draft in it keeps its place everywhere.
- **B. The service.** Done. Every change is a named command with plain data, the ids and times in it made by whoever asks. The main process loads the tab model as it is, owns the tabs, and applies each ask to the kept files; the windows mirror it. Main tells the windows what changed rather than which command ran, so a window never has to compute the same result main did. The shape of the files is unchanged, so an earlier build still reads them. This ends the overwrite.
- **C. Pages follow the tabs.** Done. Main makes and ends guests from the tabs' Life. Ending is done: a guest closes as its tab goes from every group, whichever window or agent closed it (`tab-guests.ts`, in place of each window's `reconcile-guests.ts`). Making is done for a window's opens: an ask that opens a page tab carries its address, the address it comes back at, whether the page is already loaded and whether it may play sound, and main makes the guest once the tab is kept, choosing the host. Main answers an agent's page opened beside its chat's tab, `adopt` and `restore` itself, with the window it mounts the guest in its own choice, and an agent's close of a tab or a group, with or without a window, which goes on the closed list (step E). With no window open, a chat with no tab in any group gets a group of its own, kept in the list of chats a phone sent so the next window lists it and no sweep takes it meanwhile; `list`, `read`, `history` and `bookmarks` are answered from what main keeps, and `look`, showing or placing a group, a new window, a step and the closed list's Undo are refused, saying no window is open. A page opened then is mounted in a window out of sight (`page-host.ts`, macOS, where the app runs on with no window), made for the first such page and closed once it has had none for half a minute; the first window to show the page's group takes it without asking, by the page-move path (`moveTarget`), so it keeps its history. A chat whose only tab is in a group a window closed to come back lists works in that group, with windows open or none: its pages open there and wait in the window out of sight, the group staying that window's and kept from the sweep as it is, until that window comes back or another shows the group. With a window open, main names the chat's tab with each ask it hands a window, so the window's `list` counts that group too. Main answers, with a window open too, an agent's page opened into a group it names, a group's sides joined, its pin and its name, the bookmarks listed and changed, and a page's text (`read`), which waits up to ten seconds for a page opened just before to load; main keeps the address and title of a page in the window out of sight current from its guest's navigations, as a window does for its own. A window answers `list` and `history` while one is open, and keeps answering them, since they name screens, drafts and tasks from what only a window has read (React Query's caches, each screen's identity, drafts, task marks), and the asks that need its screen: `look`, showing, moving or grouping tabs, a new window, a step, a tab handed over or replaced, a screen opened, and a file tab's page. Unlisted tabs take an agent's pages that have no tab, and the page a window keeps with no group; a page drawn inside a surface (an HTML file's viewer, Quick Look) stays in its window's hidden `page:<id>` group, one per window. An agent's asks are answered in main, with or without a window. Closing a window still stops the chats at work in it, after asking, the last window included: a person who closes a window means to stop what is in it. Work with no window is work started with none, as from a phone.
- **D. One list for memory.** Done. Critical memory weighs pages and kept screens as one list by last seen (`toPutAwayForMemory`), so a screen out of sight 10 minutes goes before a page seen since, where only pages went before. There is no count budget, as Chromium has none.
- **E. One open.** Done. Every open carries what it asks (`OpenAsk`): the gesture (a click, in the background, a new tab, a new window, a page's own new window, a split, a new group, the window's own) and where it was asked from (a tab, a chat, beside a group's tab, a bookmark, the app, a conversation, a group), and one table, `GESTURE_ASKS` in `open-ask.ts`, says what each gesture asks of the placement; `OpenOptions` is gone, and the table from step A passes with only its input rows respelled. Opening a page, a screen and a file stay three calls on the window, each sharing the one ask and table: each does different work (a browser tab placed by its own rules, a screen address resolved to where it opens, a file turned into a file tab) and the page call returns the new tab, so one `open(target, ask)` would only switch to the three. A closed tab, side or group is one kind of record (`ClosedTabSchema`), and main keeps the closed list (`closed-list.ts`): each window's entries stay in its own tabs (`app-tabs.v2`), so every build reads them, and main is their one writer, merging a window's write entry by entry, so an entry main put there meanwhile stays. Main puts an agent's close on the list itself, the list of the window listing the group, else of a closed window listing it, else kept (`closes-waiting.v1` in `layout`) for the next window to open, so every close an agent makes has an Undo. Reopen Closed Tab brings back the newest close over every window, as Chrome's one restore list per profile does, the window holding it coming forward, and an agent's reopen goes to the window whose list has the entry.

## Validation

- Random sequences of commands from two windows and an agent end with every mirror equal to the service.
- The table from step A, unchanged through B, C and D. A changed row in E is a decision.
- In the running app, after B and again after C: two windows on one group; a tab dragged within a strip, across sides, between groups and to another window; a page with typed text and one playing sound through each of those; an agent's unlisted page opened into a split with its text intact; reopening a closed tab, side and group; quitting and launching again; a launch on files an earlier build wrote.

## Risks

- **Hidden pages.** A live page no tab has, with text typed in it, keeps its page and its text when another window's change puts it on a side of a split. Checked in the running app, so step C can place a tab without making its page again.
- **Routers.** A screen tab walks in its own router, which lives in the renderer. Its history is content the service stores, but a step is still taken in the window, so a step is a command after the fact.
- **Pages inside a surface.** A page an HTML file's viewer or Quick Look draws belongs to that window's surface, not to a tab, so it stays in the window's hidden `page:<id>` group, one per window, outside the rule of one guest per tab. Critical memory weighs a surface's page as any other page: never while the surface shows it, and by when it was last seen once the surface closes.
- **Two windows on one tab.** Only one can have the guest. Which one is a rule in the service.
- **Files.** A build that reads a newer unlisted tab must not drop it. Unlisted tabs are kept under a key an earlier build ignores.
- **Size.** Thirty-six renderer files read or change the window's tabs. B keeps `useWindowTabs` as their interface so they change later and separately.
