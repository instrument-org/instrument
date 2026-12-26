# Whether a page off screen still takes the keyboard

**Status:** open · **Check after:** 2027-01-02, after two weeks on 3.1.6 or later on this Mac, the MacBook and the Windows PC · **Last checked:** 2026-12-24, on this Mac only

## What we're waiting to learn

A page whose tab group left the screen kept the keyboard: `main.log` showed keys reaching a guest that had been asleep for half a minute, and Shift+Cmd+[ did nothing until the person clicked into the page on screen. Two changes answer it. The renderer pool hands the keyboard back from a parked page once a slot move would have settled, and as main puts a parked page to sleep. Main runs the tab-switch chords from a page's own key handler, so they work wherever the keyboard is. Log lines added with them say whether a page off screen still takes the keyboard, and so whether the pool's hand-back has a gap left.

## The signal

In a 2.1 beta's `main.log` (`BrowserViewManager` scope):

- `tab chord from page ... shown=false`: a tab chord reached a page no slot shows, so the keyboard was in a page off screen. The chord ran anyway; the hand-back missed a path.
- `page keyboard taken ... shown=false` or `asleep=true`: a page off screen took the keyboard.
- `Keyboard taken: a key went to a page no slot shows` followed by `keys for window passed on from a page off screen`: a person typed into a page off screen more than a second after it parked, and main sent the keys to the window and asked it to take the keyboard back (`keys-for-window.ts`). Each one is a case the pool's hand-backs missed.
- `guest shown` and `guest parked` lines name each page by scheme, host and file extension (`page=file://.png`), so a target id in the lines above can be matched to what it showed.

## Where to look

`~/Library/Application Support/Instrument/logs/main.log` on a computer running a beta with these lines, or the log a problem report attaches.

## What each answer means

- **No `shown=false` lines over a couple of weeks of use:** the hand-back covers it. Drop `page keyboard` and `tab chord from page` lines if they are noise, and close this.
- **`shown=false` lines:** read the `guest parked` and `page keyboard taken` lines just before, to find what put the keyboard in a page off screen, and close that path in `page-keyboard.ts` or `browser-pool.ts`.

## What comes out once the cause is found

The pool's two hand-backs are a backstop, not the cause: the look again after `SLOT_MOVE_SETTLE_MS` in `releaseGuestFocus` (`page-keyboard.ts`), and the hand-back as a parked page goes to sleep in `reconcile` (`browser-pool.ts`). One cause is the keyboard side still naming the page in the microtask after it parks, while its tab group leaves the screen. Another was the window's Tab order: a parked page that was awake, as an agent keeps one, could be reached with Tab, and a page no slot shows is kept out of it (`applyPaintHost` in `browser-pool.ts`). The tab-switch chords run from a page's key handler stay: Chrome keeps those chords from pages too.

Main now sends a person's keys that reach a page off screen to the window and asks the window to take the keyboard back (`keys-for-window.ts`), so the two hand-backs can come out without the cause being found. Take them out one at a time, each checked on the macOS test VM with real keys and the window slowed (`studio-chrome-devtools`, "Ordering bugs") and with `tabs:drive --slow 10`, and after each, watch the beta logs: `keys for window passed on from a page off screen` lines should stay as rare as before.

The `window.webContents.focus()` calls ahead of `commandWindow` in the chords of `menus/app-window.ts` (Search, Command Menu, Search Chats, the shortcut guide, Bookmarks, Bookmark All Tabs) and in `runGuestCommandMenuChord` were shown on the test VM not to take the keyboard from a page that has it: keys typed after the chord still reached the page. Before removing them, check whether any of them does something when no page has the keyboard (the window not frontmost, say).

## Result

2026-12-10, the Mac Studio's main logs from 2026-11-28: 3,268 `page keyboard taken` and 206 `tab chord from page` lines, 41 of them `shown=false` and none `asleep=true`. 33 came within two seconds of that page parking, closing or quitting, the keyboard catching up with a page that had just left. The four chords were the person flipping between Tab 1 and Tab 2 within 300 ms of each park, and each chord still ran, which is the backstop doing its job. Five takes on 2026-11-28 and 2026-11-29 came from pages never shown, and none since. Nothing showed the keyboard staying in a page off screen. On this Mac, nothing showed the keyboard staying in a page off screen.

The MacBook's main logs (2026-11-24 to 2026-12-08, 1,134 takes and 52 chords, nine `shown=false`) have one real case. Six came as a page parked or closed. The other three are 2026-11-29 at 16:32 on 2.1.0-beta.12: a task was driving a parked music.youtube.com tab with `agent press` (`tab=parked`), and the person's keys reached that page off screen for about 45 seconds, with three `tab chord from page ... shown=false` from it. That build had a57344d7b, which made the focus guard track a page the person holds, but not e6a0eb391 or b37b27a51, which fixed where that claim is seeded and recorded and were checked on the macOS test VM with an agent press on a hidden page; none of the three computers shows a case after 2026-11-29. The Windows PC's logs (2026-10-24 to 2026-12-09) have seven takes and none off screen. Kept open to confirm on all three computers that nothing like it comes back on builds since 2.1.0-beta.14: any `shown=false` line after an `agent press` on a parked tab is this case.

2026-12-17, the Mac Studio's main log from 2026-12-09 (builds 3.0.7 on): 2,528 takes, seven `shown=false`. Five came within milliseconds of that page changing slots or closing. Two are real: on 2026-12-10 a page out of sight for at least 15 minutes, which no agent had driven, took the keyboard and heard a key of the person's 170 ms later; on 2026-12-14 one took it 21 seconds after an agent's press there. Tab reproduces the first: from a new tab, the seventeenth press landed in an awake page behind it, and 60 presses never do with parked pages out of the Tab order. The two hand-backs stay in until builds with that fix show no such line.

2026-12-24, the Mac Studio, a week on the build with the Tab fix (3.1.6 on): 1,829 takes, two `shown=false`, both within 126 ms of that page closing. 82 tab chords, none `shown=false`. No key went to a page no slot shows, and none was passed on from a page off screen.
