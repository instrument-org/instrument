# A stuck shell worker stops every chat's commands

**Status:** open. Seen once, in an eval run on macOS; the cause is not known, and it has not been reproduced.

Every chat's shell commands run in one worker (`packages/workspace/src/lib/bash-worker/client.ts`): a process of its own in the app, a thread in evals and scripts. It is replaced when it exits or reports an error. One that is alive and no longer answers is not noticed, so every command after that waits until its yield time, comes back with no output, and stays listed as running. Stopping one does nothing, since the stop is a message to the same worker.

In the run where it happened, three chats shared a worker. One ran this in its own record folder:

```bash
cd "$INSTRUMENT_CHATS/$INSTRUMENT_CHAT" 2>/dev/null && ls -la && rg -n -i 'rename|mv |reef-' . | head -150
```

`ls` was reported as run and nothing was printed. The other two chats' commands went on finishing for about 15 seconds, and then both chats were done. Later commands in the first chat, a plain `echo ok` among them, never finished, while `read_file`, which runs outside the worker, kept answering. The run ended with "Could not confirm that every background process for session … stopped."

## What was tried

- The same command on a copy of the same records, 180 times through the worker (three processes of 60, on a heavily loaded Mac): every run finished, the slowest in about 5 seconds.
- The same command 6 times without the worker: every run finished in under 300 ms.
- The same eval case again, 6 more chats: none stuck.

What was not caught is what the worker was doing: whether it was busy in a loop or waiting on a file. `sample <pid>` on the process while it is stuck says which.

## What might resolve it

- A ping to the worker with each command, and a new worker when one goes unanswered for some seconds, would turn this from a dead shell until the app restarts into one failed command, whatever the cause. A worker that is only slow must not be taken for a stuck one: under heavy load a command waited 5 seconds here.
- `INSTRUMENT_BASH_WORKER=0` runs the shell on the main thread, which says whether the worker is part of the cause where the hang can be repeated.
