# A utility process with one inherited stream crashes main on Windows

**Status:** fixed for the workspace host, which ignores stdout and pipes stderr. The rule holds for any new `utilityProcess.fork`. Measured on Electron 45.8.2, Windows 11 x64.

On Windows, `utilityProcess.fork` with one of stdout and stderr set to `pipe` or `ignore` and the other to `inherit` crashes the main process when the app itself has no stdout. That is how a packaged app runs for a person: opened from Explorer, the Start menu or a shortcut, or started again by `app.relaunch()`.

## What happens

Electron's Chromium patch (`feat_configure_launch_options_for_service_process.patch`) fills the stream the fork left out with the app's own `GetStdHandle`, and adds both to the handles the child inherits. Chromium's `base::LaunchProcess` then calls `SetHandleInformation` on each inside a `PCHECK` (`launch_win.cc`), which fails on a handle that isn't valid and ends the process. Nothing reaches the app's log, and no JavaScript error is thrown: the process is gone about a second after it starts.

With both streams inherited the patch is skipped, and with both set there is no handle of the app's to look up. Either is safe.

In packaged builds with `["ignore", "inherit", "pipe"]`, none of 11 starts without a stdout came up (5 with `Start-Process`, 6 by `app.relaunch()`). A build of main, whose one utility process inherits both streams, came up in 10 of 10. With the host's stdout ignored instead, 24 of 24 starts without a stdout came up and ran a chat's shell commands: 11 with `Start-Process`, 6 from the Start menu shortcut, and 7 by `app.relaunch()`.

## Why checks miss it

- A development build, and anything started from a terminal, has a stdout.
- So does an app a test harness starts with its output sent to a file.
- macOS and Linux remap file descriptors instead and are not affected.

So a check that a packaged Windows build starts has to start it with no standard handles: `Start-Process` on the installed exe, with no `-RedirectStandardOutput`, or through Explorer.
