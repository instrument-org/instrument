# Plan: find what slows a window with many tabs

Status: open. Prepared, not started. The run takes most of a night on one Mac and many agent sessions, so a person starts it.

## Goal

The app answers a press, a key and a drag inside the budgets in [app-feel-budgets.json](../../.agents/skills/studio-chrome-devtools/scripts/app-feel-budgets.json) in the window of a person who keeps dozens of tabs open, as it nearly does on a small test window.

What counts is what a person feels: the wait from an input to the frame that answers it, blank or stale frames on the way, and motion that stutters. Component counts and CPU time are for finding a cause and never the result.

## Why a window with many tabs

The two sources of numbers disagree:

- **The timing script.** On a production build, `app-feel.mjs` put every action it was asked about inside or close to its budget: a switch to a chat's tab group showed its first change in 60 ms at p95, a key in the reply box in 36 ms, and 42 ms on a 2018 Intel laptop. Its scene is a handful of tab groups.
- **Real use.** One heavy user's log for one day on production builds, in a window with 77 page tabs, has 661 slow interactions, 156 of them over 100 ms, and 583 frames of 50 ms or more, the longest 929 ms.

The frame profiler's names for that day point at work that grows with the number of tabs. `parseHref < matchScreen` leads with 6.1 s of the 55.6 s spent in slow frames, and only the top three names of each stretch are logged, so the true share is higher. [`matchScreen`](../../apps/studio/src/shared/window/window-href.ts) reads a tab's address from scratch on every call. `draftOfTab`, `chatOfTab`, `isHomeTab` and others in [tab-model.ts](../../apps/studio/src/shared/window/tab-model.ts) call it once per tab, and hooks such as `useTabDrafts` in [window-tabs.ts](../../apps/studio/src/client/components/window/window-tabs.ts) do that for every tab, once per component that reads them. Next come `useSearchSources`, `useOpenGroups` and `useMenuCommands`.

## Why not a loop that keeps whatever scores faster

A keep-if-faster loop needs one number that is the goal. Feel has none: a component count or a frame time falls just as well when an animation is cut or an empty shell is painted, and timing noise lets false wins through. Three guesses about where the time went were wrong when they were measured. So each slow action gets one investigation that starts from its trace.

## The run

1. **Baseline.** Build once in a worktree of its own (`studio-chrome-devtools` skill, Driving a production build). Run `app-feel.mjs` on the `documents` fixture, then again after opening enough tab groups to match the heavy window. Then boot a copy of a real workspace the way the skill describes, for the chat list's true length. Stop here if the large scene does not reproduce the slow actions: the next step is then a trace from real use, and a fix without one would be a guess.
2. **Rank.** Order the actions by how far over budget they are at scale, weighted by how often the log shows them. Take the top five.
3. **Investigate.** One agent per action, at most two at a time and never two measuring at once. Each records a trace, names the cause with the line that owns it, reads that line's history (`git log -L`) for an earlier attempt, and makes the smallest fix.
4. **Prove.** Alternate builds before and after (A B B A), at least 10 runs each, in both the small and the large scene. A fix stands when its action's p95 falls by more than the spread between two runs of the same build, no other action gets worse, `flicker.mjs` finds nothing new, and the tests pass. An agent other than the one that wrote it repeats the measurement.
5. **Report.** One page: a before and after table in ms, what was tried and dropped, and what needs a person's eye.

## Rules for the agents

- The timing scripts, the budgets and the scenes are off limits to whoever is fixing.
- A fix changes no behavior. One that would (keeping chats drawn, dropping an animation, acting on press) is written up with its numbers for a person to decide.
- No fix rests on the order of hook calls or on a comparison that leaves a field out: one was backed out for that.
- Timings are read only while memory pressure is normal and nothing else heavy runs. A run that overlapped a build is thrown away. The efficiency-core pass compares builds with each other and says nothing about an old computer: it read 155 ms on a dev build for the key that takes 42 ms on the Intel laptop.
- Stop an action after two failed fixes, and the whole run when a round of investigations finds nothing over budget.

## Already settled

Read these before proposing anything, and do not reopen them without new evidence:

- Rendering in WebGL or WebGPU, hand-written WebAssembly, leaving Electron: no gain in how the app's own controls feel.
- Writing the streaming reply outside React: React's time fell 16 times and dropped frames did not change.
- `<Activity>` for tab groups behind the one up: it loses editors' carets and undo, and a test guards against it.
- Costs already sized: [small-runtime-costs-measured-and-left.md](../findings/small-runtime-costs-measured-and-left.md), [main-process-redoes-whole-chat-work-per-record.md](../findings/main-process-redoes-whole-chat-work-per-record.md), [where-animations-lost-their-frames.md](../findings/where-animations-lost-their-frames.md), [a-value-the-react-compiler-cannot-keep.md](../findings/a-value-the-react-compiler-cannot-keep.md).

Moving the workspace out of the main process is a separate job with [its own plan](workspace-in-its-host-process.md). It keeps a stuck agent from freezing the app and would not change these numbers much.
