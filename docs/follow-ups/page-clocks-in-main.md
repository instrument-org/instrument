# Whether main decides when a page sleeps as the workspace process does

**Status:** open · **Check after:** 2027-01-10, once builds that compare have been used for a week or more by someone who keeps many tabs and has agents work in them · **Last checked:** never

## What we're waiting to learn

Whether the switch can be made: main putting pages to sleep, closing them once their clocks run out, and closing them for memory, with the workspace process's own copy of the clocks gone. Main runs the same clocks ([`page-clocks.ts`](../../packages/workspace/src/lib/page-clocks.ts)) beside the workspace process's, from its own inputs: the windows' stream of the pages they draw, sent to main too, and what main keeps of its guests and of agents' work. Only the workspace process's clocks act. [`page-clock-comparison.ts`](../../apps/studio/src/electron-main/browser-view/page-clock-comparison.ts) compares the two. The commit that adds it carries the trailer naming this file.

## The signal

Two main log lines, scope `BrowserViewManager`. They hold ids and reasons, never what a page is.

- `page clocks compared sleeps=<N> closes=<N> pages=<N> timing=<N> longest=<N>ms unheard=<N> held=<N> differs=<N> readings=<answered>/<asked>`, every 15 minutes while any page is up, and as the app quits. Each line counts what happened since the one before it, so a computer's total is the sum over its lines, but for `longest`, which is the largest.
  - `sleeps` and `closes`: pages both put to sleep, or closed, each once per stretch out of sight.
  - `pages`: pages the two read alike, counted once per reading; every page is read once a minute, and again to settle a difference.
  - `timing`: acts more than a second apart, and facts that differed and then met, within the time the two can hear of them apart. `longest` is the longest the two were apart in the same act.
  - `unheard`: acts apart only for what the workspace process could not know, a page seen or hidden before its run started or while it was held up. `held`: times it took over a second to answer.
  - `differs`: real differences, the lines past the cap included.
- `page clocks differ targetId=<id> on=<facts> during=<sleep|close|reading> host=[state=… hiddenFor=…s seen=… quiet=…s driven=… busy=… edited=…] main=[…] level=<host>/<main>`: a real difference, logged once per page and fact until the two agree again, and 40 times a launch at most. `quiet` is how long since an agent's last command. `on` says what differs:
  - `shown`, `hidden-for`, `seen`: the two heard different things from the windows.
  - `agent`: they count an agent's work differently. The workspace process counts every command an agent's connection sends, main only the ones that act on or read the page (`isPageWork`).
  - `busy`, `edited`, `asleep`: the workspace process's copy of what main reads is wrong for more than 6 seconds. On a `close`, it closed a page main was keeping, and `host` is `[none]`, since the page was gone.
  - `followed`: one of them does not know of the page.
  - `level`: they read the system's memory differently for more than a minute; no one page.
  - `order`: critical memory closed another page than the one hidden longest. `host` is the page closed, `main` the one main would have closed, both as main reads them.
  - `late`: they read the page alike, and the workspace process has not done what is due.

No `compared` line in a session that had pages up means the comparison did not run.

## Where to look

The installed app's main log on the primary Mac, the laptop and the Windows test host, and problem reports. Add up the `compared` lines first, then read each `differ` line with the `guest asleep`, `guest awake` and `page discarded` lines for the same `targetId` around it.

## What each answer means

- **Hundreds of `sleeps` and some `closes`, `differs=0`:** make the switch: main's clocks act, and the workspace process's clocks, its presence route, `registerTabGuests` and the comparison go.
- **`differs` only on `agent`:** settle which commands count as an agent at work before the switch, since main's answer is the one that will act.
- **`edited` or `busy` during `close`:** the copy the workspace process reads lost something a person had there; that is a bug in what ships today, and a reason to switch sooner.
- **`shown` or `hidden-for`:** the windows' stream to main misses a place a page is drawn. Find it before the switch: main would put a page in view to sleep.
- **`late`, or `timing` growing with a `longest` past 20 seconds and `held=0`:** a timer was lost in one of them.
- **Few or no `closes`:** the sleeps say enough about what the two hear; count on the shared rules and their tests for the closes.

## Result

Not checked yet.
