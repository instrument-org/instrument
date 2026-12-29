# Where the workspace process's restart spends its wait for hello

**Status:** closed 2026-12-24 · **Check after:** 2027-01-12, or the next time the workspace process ends and restarts on a Windows computer running a build with this line · **Last checked:** 2026-12-24

## What we're waiting to learn

Why the workspace's host process took about 6 s to answer `hello` when it was started again after a crash on a Windows computer, when its first start there took 554 ms and a restart on a Mac 349 ms. What is already ruled out, on the same Windows computer:

- **Electron and Crashpad.** A bare utility process forked 1 s after another one crashed, with the crash reporter started, answered in about 80 ms, as its first start did.
- **Loading the host's script.** The host's own bundle, forked and asked `hello` outside the app, answered in about 500 ms each time, 1 s after the one before it was killed as well as first.
- **Main's thread.** The main thread's delay over the minute of the restart was 34 ms at most.

So the time goes to something only the running app does around a crash: what main and the host's other processes do as the run ends, or the crashed process's files and processes still going away. Each `hello` carries when the host's process started and when its script loaded, so the log line splits the wait.

## The signal

`Workspace process <pid> answered hello in <N> as run <run> (...): its process started <A>ms after the fork, loaded its script in <B>ms and answered <C>ms later` from `apps/studio/src/electron-main/lib/workspace-host-supervisor.ts`, for runs after the first. Compare A, B and C with run 1's on the same computer. Run 1's C also holds the wait for main to connect, since a launch forks that process while main is still loading (`forkHostEarly`).

## Where to look

The main log of a Windows computer that crashed the workspace process on purpose (the `debug.host.crash` seam, in a development or preview build) or for real; the line is in every build's log.

## What each answer means

- **A is long:** the operating system or Chromium is slow to start the process while the crashed one goes away. Look at what main does in that second (the run's processes ended with `taskkill`, the browser sessions closed) and at whether the crashed process's children are still exiting.
- **B is long:** loading the script is slow on a restart only, as when antivirus scans the files the crash left or the host's files again. Compare with a restart after a kill rather than a crash.
- **C is long:** the host was held between loading and answering (its watchdog worker starting, its port grant arriving late), or main took long to read the answer.
- **All short again:** the 6 s was that one run; close this.

## Result

2026-12-24, partly, on a Windows 11 ARM virtual machine (6 GB, swapping) with Defender on, running a development build. The 10 answered `hello`s over 8 launches split as A 96 to 474 ms, B 1.7 to 3.6 s and C 0.2 to 3.2 s. B was long on every run, first starts included, so loading the script is slow on this machine whatever came before. C was the part that moved: 196 to 422 ms on 5 runs, and 1.0 to 3.2 s on the other 5, among them both runs that answered after two starts in a row had timed out (2.6 and 2.4 s) and one restart after a kill (1.0 s). The 6 starts that timed out at the 10 s wait then in place answered nothing, so their split is unknown. The wait was raised to a minute afterwards (`HOST_HELLO_WAIT_MS`), so a start that slow is answered and its line splits it: the next Windows log with a restart shows whether C or B is what grows. A packaged build was not measured.

A second run on the same virtual machine the same day, with the minute's wait, had no timeout in 9 starts. The three restarts after a kill answered in 1.9 to 2.8 s (C 182 to 468 ms), as fast as the later first starts (2.5 to 3.6 s). The slow ones were each a launch's first start after install or for a new Windows user: 8.0 s (B 4.4 s, C 3.5 s) and 14.2 s (B 8.7 s, C 5.3 s), the second of which the 10 s wait would have killed. So a restart is not slow in itself; the first starts on a computer or account are, in both the script's load and the time after it, and the minute's wait answers that.
