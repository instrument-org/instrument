# Plan: find what slows a window with many tabs

Status: done. Six fixes came of it. What they changed and what is left are under [As run](#as-run).

## Goal

The app answers a press, a key and a drag inside the budgets in [app-feel-budgets.json](../../.agents/skills/studio-chrome-devtools/scripts/app-feel-budgets.json) in the window of a person who keeps dozens of tabs open, as it nearly does on a small test window.

What counts is what a person feels: the wait from an input to the frame that answers it, blank or stale frames on the way, and motion that stutters. Component counts and CPU time are for finding a cause and never the result.

## Why a window with many tabs

The two sources of numbers disagree:

- **The timing script.** On a production build, `app-feel.mjs` put every action it was asked about inside or close to its budget: a switch to a chat's tab group showed its first change in 60 ms at p95, a key in the reply box in 36 ms, and 42 ms on a 2018 Intel laptop. Its scene is a handful of tab groups.
- **Real use.** One heavy user's log for one day on production builds, in a window with 77 page tabs, has 661 slow interactions, 156 of them over 100 ms, and 583 frames of 50 ms or more, the longest 929 ms.

The frame profiler's names for that day point at work that grows with the number of tabs. `parseHref < matchScreen` leads with 6.1 s of the 55.6 s spent in slow frames, and only the top three names of each stretch are logged, so the true share is higher. [`matchScreen`](../../apps/studio/src/shared/window/window-href.ts) reads a tab's address from scratch on every call. `draftOfTab`, `chatOfTab`, `isHomeTab` and others in [tab-model.ts](../../apps/studio/src/shared/window/tab-model.ts) call it once per tab, and hooks such as `useTabDrafts` in [window-tabs.ts](../../apps/studio/src/client/components/window/window-tabs.ts) do that for every tab, once per component that reads them. Next come `useSearchSources`, `useOpenGroups` and `useMenuCommands`.

The gap shows in a test window too. One pass of 10 runs per action in each, production build, Mac Studio, at full speed, in ms as p50 / p95 from the input:

| Action | Few tabs | 22 groups, 62 tabs | Components |
| --- | --- | --- | --- |
| Key in the composer, latency | 30 / 39 | 32 / 38 | 138, 138 |
| ⌘T, first change | 48 / 111 | 99 / 263 | 892, 1,032 |
| Tab switch, press | 57 / 72 | 87 / 96 | 886, 1,026 |
| Group switch to a chat, press | 75 / 100 | 118 / 147 | 1,659, 1,939 |
| Group switch to a task and its chat, press | 57 / 65 | 89 / 101 | 854, 1,135 |
| Key in ⌘K, latency | 31 / 40 | 38 / 51 | 335, 475 |
| ⌘K, last change | 896 / 911 | 912 / 929 | 229, 229 |

Other work on the Mac grew during the second pass, so the sizes are rough. The composer key did not move, which says the load was not what slowed the rest. ⌘K settles late at either size.

## Why not a loop that keeps whatever scores faster

A keep-if-faster loop needs one number that is the goal. Feel has none: a component count or a frame time falls just as well when an animation is cut or an empty shell is painted, and timing noise lets false wins through. Three guesses about where the time went were wrong when they were measured. So each slow action gets one investigation that starts from its trace.

## The run

1. **Baseline.** Build once in a worktree of its own (`studio-chrome-devtools` skill, Driving a production build). Run `app-feel.mjs` on the `documents` fixture, then again on a fresh boot after `many-tabs.mjs`, which opens 60 more tabs. Then boot a copy of a real workspace the way the skill describes, for the chat list's true length. Repeat both on a quiet computer before ranking.
2. **Rank.** Order the actions by how far over budget they are at scale, weighted by how often the log shows them. Take the top five.
3. **Investigate.** One agent per action, at most two at a time and never two measuring at once. Each records a trace, names the cause with the line that owns it, reads that line's history (`git log -L`) for an earlier attempt, and makes the smallest fix.
4. **Prove.** Alternate builds before and after (A B B A), at least 10 runs each, in both the small and the large scene. A fix stands when its action's p95 falls by more than the spread between two runs of the same build, no other action gets worse, `flicker.mjs` finds nothing new, and the tests pass. An agent other than the one that wrote it repeats the measurement.
5. **Prevent.** For each cause found, decide what would have caught it before it shipped: a lint rule in `apps/studio/oxlint-rules.ts`, a test that counts the work a switch or a key does as tabs are added, a type or helper that makes the slow form hard to write, or a budget on the large scene. Try each candidate on the code before the fix, where it has to fire, and on the rest of the code, where its false alarms are counted. Say so when nothing would catch it cheaply.
6. **Report.** One page: a before and after table in ms, what was tried and dropped, which guards are worth adding and what each would have caught, and what needs a person's eye.

## Rules for the agents

- The timing scripts, the budgets and the scenes are off limits to whoever is fixing.
- A fix changes no behavior. One that would (keeping chats drawn, dropping an animation, acting on press) is written up with its numbers for a person to decide.
- No fix rests on the order of hook calls or on a comparison that leaves a field out: one was backed out for that.
- Timings are read only while memory pressure is normal and nothing else heavy runs. A run that overlapped a build is thrown away. The efficiency-core pass compares builds with each other and says nothing about an old computer: it read 155 ms on a dev build for the key that takes 42 ms on the Intel laptop.
- A window with Files tabs behind the one up can crash in Electron ([the crash](../follow-ups/electron-container-recalc-crash.md)): it ended both tries at a large scene of Files tabs. Check the instance's log for `render-process-gone` before trusting a run.
- Stop an action after two failed fixes, and the whole run when a round of investigations finds nothing over budget.

## Already settled

Read these before proposing anything, and do not reopen them without new evidence:

- Rendering in WebGL or WebGPU, hand-written WebAssembly, leaving Electron: no gain in how the app's own controls feel.
- Writing the streaming reply outside React: React's time fell 16 times and dropped frames did not change.
- `<Activity>` for tab groups behind the one up: it loses editors' carets and undo, and a test guards against it.
- Costs already sized: [small-runtime-costs-measured-and-left.md](../findings/small-runtime-costs-measured-and-left.md), [main-process-redoes-whole-chat-work-per-record.md](../findings/main-process-redoes-whole-chat-work-per-record.md), [where-animations-lost-their-frames.md](../findings/where-animations-lost-their-frames.md), [a-value-the-react-compiler-cannot-keep.md](../findings/a-value-the-react-compiler-cannot-keep.md).

Moving the workspace out of the main process is a separate job with [its own plan](workspace-in-its-host-process.md). It keeps a stuck agent from freezing the app and would not change these numbers much.

## As run

Production builds before and after all six fixes, timed in turn (A B B A) on one Mac Studio in a window of 72 groups and 212 tabs, medians of 20 from the press to the first change on screen:

| Action | Before | After |
| --- | --- | --- |
| ⌘T | 413 ms | 63 ms |
| Tab switch | 179 ms | 59 ms |
| Group switch to a chat | 227 ms | 90 ms |
| Group switch to a task and its chat | 199 ms | 48 ms |
| Key in the composer, latency (no fix touches it) | 31 ms | 30 ms |

The causes, and what fails if each comes back:

- **Every row, tab and command parsed every tab's address.** `matchScreen` remembers what it read. A browser test counts the addresses parsed as groups are added.
- **A tab switch rendered every sidebar row's animated box.** `presenceAffectsLayout={false}` on their list. The render test's limit per group is 5 components.
- **The closed command menu built all its rows on every switch.** They live in `CommandMenuBody`, there only while the menu is. A test checks that a closed menu lists no rows.
- **Opening a menu restyled nearly the whole window**, for wide sibling rules in the stylesheets. [sibling-rules.browser.test.tsx](../../apps/studio/src/client/styles/sibling-rules.browser.test.tsx) parses every stylesheet for them.
- **Each group's row walked all the window's tabs.** `tabsIn` sorts them into groups once per list. A test checks that a group's cost does not grow with the other groups.
- **A page of 20 chat turns was drawn in one frame.** `TURNS_PER_PAGE` is 8. Nothing guards the number but its comment.

Looked at and left: a streaming reply (about 4 ms of main thread a frame in a 600-turn chat), what main does on a switch (2 to 3 ms), and the address bar's folding path, whose layout the frame needs anyway. Not looked at: memory, slower computers, and the side panel's rebuild on each switch while it is open, about 5 ms.
