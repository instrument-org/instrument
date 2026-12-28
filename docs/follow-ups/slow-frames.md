# Which work makes the app's own window drop frames or answer input late

**Status:** open: the first name to lead is fixed and long frames remain · **Check after:** 2027-01-06, counting only builds from 3.1.13 on, the laptop included · **Last checked:** 2026-12-24

## What we're waiting to learn

Whether the app's window drops frames in real use, and which work is behind them. The delay line ([main-thread-delay](main-thread-delay.md)) and the stall line ([main-thread-stalls](main-thread-stalls.md)) measure the main process; a window that stutters while main is idle (a long reply streaming in, a big list, a tab group coming up) showed in neither, so it was found only when a person noticed it or a profiler was running.

## The signal

`Slow frames: n=… over100=… total=…ms max=…ms blocking=…ms script=…ms layout=…ms other=…ms; most: <script> <N>ms/<runs> forced=…ms, …`, scope `frames`, from `apps/studio/src/client/lib/slow-frames.ts` and `apps/studio/src/electron-main/lib/slow-frames.ts`. One line per app window five minutes after its first slow frame, and none for a window that has had no slow frame.

- `n` is the frames that took 50 ms or longer, the least Chromium's Long Animation Frames API reports, and `over100` the ones a person is likely to notice.
- `blocking` is how much of their time kept a click or key waiting.
- `script` and `layout` split the time between JavaScript and the style, layout and paint after it, and `other` is what neither accounts for.
- Chromium names a page's scripts only when the page is http(s): the dev server's, never the packaged app's own scheme, where even an inline script goes unnamed. There `script` reads `unnamed`, `most` is left out, and the frames' JavaScript is in `other`. With the developer flag Frame Profiler on, the window samples its JavaScript every 10 ms, 16 on Windows (`client/lib/frame-profiler.ts`), and the line ends `; sampled: <name> <N>ms, …`: the three names the stretch's slow frames spent the most time under, each sample counted under the nearest of the app's components or hooks in its stack, or, with none there, as the function on top and its caller (`getBoundingClientRect < fit`), or `none`. Most slow-frame time is in effects, refs and layout reads, where no component is on the stack, so the second form leads more often than the first. In a production build the profiler cost about 20 ms of first paint and 0.19 s of CPU per idle minute, and no measurable scroll or typing frames.
- `most` is the three scripts that took the most time, by what ran them, their function and their file, with the number of runs. `forced` is layout a script made the window work out mid-run. React's own work shows as `MessagePort.onmessage performWorkUntilDeadline`, whichever component it was for.

A frame between 16 and 50 ms is dropped too and is not counted. Pages in the in-app browser are processes of their own and are not measured. The delay lines of the same minutes, at about 7,500 samples a minute, say how long the app was in front.

The line is about 270 bytes and a window writes 12 an hour at most, so a window slow without a break for a whole day writes 80 KB, a hundredth of one log file. The log volume warning covers it like any other scope.

The same stretch also carries `Slow interactions: n=… of=… over100=… max=…ms; worst: <event> <control> <N>ms (delay=… run=… paint=…; frame …ms layout=…ms <script>), …`, from `client/lib/slow-interactions.ts`, when an interaction was slow: a key in a text field that took over 33 ms from the input to the frame showing it, or any other click, press or key over 50 ms (Chromium's Event Timing, which reports nothing under 16 ms). `n` counts interactions, not events, so a click's pointerdown, pointerup and click are one; `of` is every interaction from the first slow one to the line, where Chromium counts them. Each of the two slowest is split into `delay` (input to its handler starting, the window busy with something else), `run` (its handlers) and `paint` (handlers done to the frame on screen: rendering, style, layout and the compositor). `frame` is the long animation frame that handled it, when it was 50 ms or longer, with the script that took the most of it where Chromium names scripts. A control is named by its role or tag and the `data-` attributes the app's code puts on it or an element just above it (the value only of `data-slot`, `data-sidebar` and `data-testid`), never by a label, a title or what was typed. The line is 540 bytes at most (about 580 with the log's own prefix) and goes out once a stretch, so it adds at most 170 KB a day per window beside the frames line, inside the log's fixed 16 MB (the file and one archive): it never grows the disk the log takes, only shortens how far back the log reaches.

## Where to look

The installed app's main log on the primary Mac, the laptop and the test hosts, and problem reports, which carry the main log's last lines.

## What each answer means

- **A few `over100` frames an hour or fewer:** the window keeps up. Close this and keep the line for reports.
- **Many, mostly `script` under React's entry:** renders are the cost. Profile the screen that was up at those times, the laptop first, before choosing a fix.
- **Many, mostly `layout`, or a `forced` that is a large part of a script's time:** something on screen is costly to lay out, or a script reads layout after writing it. The script's name says where to start.
- **`sampled:` names the same component or hook across many lines:** that render is the cost to cut. `ChatConversation`, `Transcript`, `CommandMenu` or `WindowShell` leading is the window re-rendering when a draft is written; cut what still reads drafts high in the tree.
- **`sampled:` leads with a layout or style read (`getBoundingClientRect < fit`, `getAnimationName`, `checkVisibility`):** that reader paid for laying out whatever was just mounted or changed, which the frame would have paid anyway. Taking one reader out moves the cost to the next; what shrinks it is drawing less (a chat coming back drew every page read before, 6.6 s on a Mac) or something no longer dirtying the whole window between reads (the theme class on every tab mount).
- **A script that is not React's leads:** it is one of the app's own timers or listeners, named by the line. Fix it directly.
- **Slow only in the minutes whose delay line is late too:** the whole computer was short of CPU or memory. Read the load line before blaming the window.

## Result

One Mac in daily use, 2026-12-17 to 2026-12-24, builds 3.1.4 to 3.1.16: 358 lines, 1,595 frames over 100 ms, roughly 80 to 110 an hour with the app in front, so the window does not keep up.

`parseHref < matchScreen` led, in 79 of 138 sampled lines before 3.1.13. `9ea33b02de` remembers each parsed address, and it is in none of the 98 since. What leads now is spread out: mounting and unmounting webviews (32 of the 98, mostly 3.1.13 and 3.1.14), and on 3.1.16 `measurePoint < triggerCallback`, framer-motion measuring an item as it leaves a list (6 lines, 3.7 s).
