# Tasks on other computers, before landing

Reviewed: the `other_computers` branch from its base on main through `423742b06` (13 commits)

A bug review of the feature that lets a chat ask another of the person's computers to run a task, behind the `other_computers` flag, calibrated by `REVIEW.md`. One reader, blind to the session that built it, read the code paths end to end and ran the new tests; nothing was reproduced in the running app. A to E are Important, F and G are Nits.

## Findings

### A. The computer running an asked task could start a turn in the chat

- Status: fixed
- Where: [wake.ts](/packages/workspace/src/lib/chat/wake.ts), [drive-asks.ts](/packages/workspace/src/lib/chat/drive-asks.ts)
- What: `checkStalls` woke the chat with an `overdue` note for every task at work here, an asked task included, so a stalled remote task started a chat turn on the computer running it while the asking computer ran the chat. A sign-in a remote task asked for, finished on the runner, woke the chat there the same way. Stall notes now leave out tasks another computer asked for, and such a sign-in leaves a note that starts no turn.

### B. With the flag off, every arrival read the chat's records

- Status: fixed
- Where: [wake.ts](/packages/workspace/src/lib/chat/wake.ts)
- What: the arrival listener read each arriving chat's asks whatever the flag, which folds a chat not in memory and queues ahead of task wakes. It now does nothing while the flag is off.

### C. An ask that reached a closed or flag-off computer never started

- Status: fixed
- Where: [tasks-elsewhere.ts](/packages/workspace/src/lib/chat/tasks-elsewhere.ts), [wake.ts](/packages/workspace/src/lib/chat/wake.ts)
- What: arrivals take the files already in the local copy at launch as seen, so an ask the copier brought in before arrivals started, or one waiting when the flag was turned on, never started. Once the flag is on, at launch or when it is turned on, `startTasksLeftAskedHere` looks through the chats written to within the hour.

### D. A remote task the person stopped woke the asking chat with a turn

- Status: fixed
- Where: [tasks-elsewhere.ts](/packages/workspace/src/lib/chat/tasks-elsewhere.ts), [wake.ts](/packages/workspace/src/lib/chat/wake.ts)
- What: the asking computer told the chat of a stopped turn with no stop notice, so it scheduled a wake where a local task stopped by the person only leaves a note. The news now carries who stopped it, and the asking computer no longer writes a second stop record for a task it does not run.

### E. A result could be lost at the hour, or reported again under clock skew

- Status: fixed
- Where: [tasks-elsewhere.ts](/packages/workspace/src/lib/chat/tasks-elsewhere.ts)
- What: the "taken back" note counted as having told the chat of the task, so a task started just before the hour whose turn ended before that note was never reported. And a runner whose clock ran ahead was reported on every check until the asking computer's clock caught up. Only notes of a turn's end count now, and each end is reported once per process.

### F. Flag-off work at launch on the Studio side

- Status: fixed
- Where: [device-status.ts](/apps/studio/src/electron-main/lib/device-status.ts), [launch-device-id.ts](/apps/studio/src/electron-main/lib/launch-device-id.ts)
- What: the watch for a second computer ran all session whatever the flag, and the battery was read (a process, PowerShell on Windows) at every launch. Both now wait for the flag.

### G. Small things

- Status: fixed
- Where: [tasks-elsewhere.ts](/packages/workspace/src/lib/chat/tasks-elsewhere.ts), [the plan](/docs/plans/tasks-on-other-computers.md)
- What: a set meant to keep two arrivals from starting one task did nothing, since every caller is serialized; it is gone. `startTasksAskedHere` read the clock with `new Date()` where its siblings use `getCurrentDate()`. The plan named the command `instrument computer list`.
