# A stuck shell worker stops every chat's commands

**Status:** fixed for any cause, checked 2026-12-24 in the app on macOS: a shell that stops answering for a minute is replaced. The one hang seen is put down to a helper that never started, which fits everything recorded and was not caught in the act.

Every chat's shell commands run in one worker (`packages/workspace/src/lib/bash-worker/client.ts`): a process of its own in the app, a thread in evals and scripts. It was replaced only when it exited or reported an error. One that was alive and no longer answered went unnoticed: every later command waited out its yield time, came back with no output and stayed listed as running, and stopping one did nothing, since a stop is a message to the same thread. Only restarting the app brought the shell back.

## What happened

An eval ran three chats at once, each in a process with a worker of its own. One chat's first command listed its record folder and then searched it with `rg`. The `ls` ran and nothing came after it. Every later command in that chat, a plain `echo ok` among them, never finished, while `read_file`, which runs outside the worker, kept answering.

## The cause

The worker's one thread waits for a program synchronously in three places during its first native command: the sandbox probe, and the Seatbelt launcher's `compile`, once per set of rules (`compiledProfile` in `native-sandbox/seatbelt.ts`). The probe had a time limit. The compile had none, so a launcher that never answers holds the thread for good.

macOS checks a program with no Developer ID signature before its first launch, and holds the new process until `syspolicyd` answers. The launcher a checkout builds is such a program. In the system log for that moment `syspolicyd` was working through several hundred unsigned files from another process, and the first commands of all three chats, in three separate processes, stalled together. Two went on after six seconds, within 20 ms of each other. The third never did.

- An ordinary `spawn` is not held: it returned in 3 ms while the check took 40 ms, with the new process waiting and the thread free. Only a synchronous wait carries the hold to the shell.
- A stand-in launcher that never answers gives the same symptoms exactly: `ls` runs, the next command freezes, `echo ok` waits behind it, and a stop has no effect.
- 400 fresh workers running the same first command, with the launcher long since checked, all finished, so the command alone does not set it off.

What is not proven is that the third launcher was the program held, since no sample of the process was taken. A signed release's launcher carries a Developer ID signature, so this cause should be rarer there, and any other wait on the thread had the same effect.

## What keeps it away

- The compile is ended after 5 seconds and its rules go to `sandbox-exec`, which applies the same ones a little slower. The probe and the compile both end their program with `SIGKILL`, since one that ignores `SIGTERM` keeps the wait going past its limit.
- While a command runs, the workspace's host process asks the worker every 5 seconds whether it still answers. After 12 checks with nothing back it ends the worker, fails the commands in it with a message saying so, and starts a new one for the next command. The longest an ordinary command kept the thread from answering was about a second, measured over loops, a 40 MB variable and reading 9,000 lines.
- A new synchronous wait for a program on this thread takes a time limit and `SIGKILL`.

In the app, a shell process stopped with `kill -STOP` was replaced after 65 seconds, and the next command ran in under a second.

`sample <pid>` on a shell that is stuck says what its thread is waiting on.
