# How often drawing falls back to software, and what ends the GPU process

**Status:** open · **Check after:** 2027-01-11, once a build that records causes has been out for two weeks · **Last checked:** never

## What we're waiting to learn

How many computers fall back to drawing in software, which slows the app until it quits, and whether the GPU processes behind it hang, lose the GPU or crash. On one Mac macOS reset the GPU 31 times in 12 days, and each GPU process that ended at a reset hung or lost the GPU. On another computer they crashed over and over within minutes. The app allows four GPU processes that hung or lost the GPU in ten minutes before the next falls back, and keeps Chromium's limit of three for ones that crash.

## The signal

- **`GpuFallback` events** (`gpu-fallback` in a main log): one a run at most. `ends` lists the run's last ten ended GPU processes, each with its time, exit code and `cause`.
- **`The GPU GPU process ended: stopped responding`** and **`… lost the GPU`**: one issue each. A GPU process that ends any other way keeps its reason (`crashed`, `killed`).
- **`drawing:`** in a report's details and feedback's `about.json`: where the app was drawing when it was sent. Feedback about slowness that says `in software` is this.
- **Many GPU processes ending in a run already in software** in the log: the lifted limit is keeping an app open that Chromium would have closed. Dozens a minute means it costs more than it saves.

## Where to look

The reports viewer for the three fingerprints and the exceptions other reports carry, and `/Library/Logs/DiagnosticReports` for `gpuEvent` files on a Mac whose owner sends them.

## What each answer means

- **Mostly hangs and lost GPUs, five or more in ten minutes:** the extra tries only prolong the freezing, so go back to Chromium's limit or start in software on that computer.
- **Many more hangs and lost GPUs than fallbacks:** the extra tries are working; keep them.
- **Mostly crashes, seconds apart:** keep Chromium's limit as it is.
- **One computer or one kind of GPU:** look upstream for that GPU and macOS version before changing anything here.
- **No fallbacks:** close this.
