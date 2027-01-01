# Asks that never end

Reviewed: how a computer reads what became of a message it asked another to answer, at `6de828fab9`

A follow-up sent to another computer read as running there for 45 minutes after its reply. `6de828fab9` fixed that case; this asked whether the [ask and answer records](../plans/sends-to-other-computers-as-chat-records.md) or the [turn records](../decisions/2026-12-24-a-device-writes-down-when-its-turn-began-and-ended.md) need rebuilding. They don't. One writer per log, asks that name one device, and a turn's end written by the device that ran it all hold, and no fault found was a lost, reordered or conflicting record. What was missing is one fact nobody wrote down (A), and B to G are what guessing it got wrong.

Each of B to G was reproduced before it was fixed, B, C and D on the real session machine. A sweep then ran 1,100 random rounds through that machine: one to three follow-ups at random moments, some on another model, some with a Stop. By the rules at `6de828fab9` the newest ask never ended in 137 rounds; by the ones after, in none.

## Findings

### A. A device wrote that it took an ask, and never that it was done with it

- Status: fixed
- Where: [device-ask.ts](/packages/workspace/src/schemas/device-ask.ts), [recorded-turns.ts](/packages/workspace/src/lib/records/recorded-turns.ts) (`joined`, `held`), and the readers `askedTurnElsewhere`, `standingsSince`, `standingOf`, `openTurnOf` and `turnBegunHere`
- What: a turn's end names the message that began it and none of the others it read or held. Each reader works that out from the order of messages, a mark on them, stop records and how the other computer stands. A new way for a turn to take or leave a message is a new ask that never ends.
- Note: fixed with `deviceDone`, which the answering device writes once it is done with an ask, and `askedRun`, which every reader goes by. The rules stay for what older builds wrote. "Can that computer still be at it" had the same trouble in small, answered in four places, and is `mayBeAt`. A second sweep, of 500 rounds and 1,509 messages with stops, quits and relaunches among them, had each message said done once and as it came out, or started by the next launch where a quit left it waiting. It also found messages that waited together with nothing to say which turn answered the earlier ones, which `recordedTurns` reads.

### B. A follow-up read by the request being built never ended

- Status: fixed
- Where: [recorded-turns.ts](/packages/workspace/src/lib/records/recorded-turns.ts) (`readerFinder`)
- What: a message stored before a request reads the history is answered by it with no mark that it was sent mid-turn, and the reader went by the mark. Two messages that reach a computer together take this path.

### C. A turn was recorded as failed, or a stop named the wrong turn, with a second message stored as it began

- Status: fixed
- Where: [inferred-turns.ts](/packages/workspace/src/lib/records/inferred-turns.ts), [chat-records.ts](/packages/workspace/src/lib/records/chat-records.ts) (`stopped`)
- What: the second message read as a newer turn of its own with no replies, so the first one's end was worked out from that. It takes one computer and two messages sent a moment apart, and other computers read the chat as still at work.

### D. A follow-up on another model read as over before it began

- Status: fixed
- Where: [recorded-turns.ts](/packages/workspace/src/lib/records/recorded-turns.ts) (`held`)
- What: it stops the turn before it, which was taken for a Stop that held it. From `6de828fab9`.

### E. A computer that died partway held the chat for good

- Status: fixed
- Where: [open-elsewhere.ts](/packages/workspace/src/lib/chat/open-elsewhere.ts) (`mayStillRun`)
- What: a turn a computer began by itself is let go once that computer has slept for a day. One asked of it was not, nor a task, so the chat read as running and sent each new message there.

### F. A Stop answered "nothing left to stop" went back to running

- Status: fixed
- Where: [turns-elsewhere.ts](/packages/workspace/src/lib/chat/turns-elsewhere.ts) (`askedTurnElsewhere`)
- What: the answer was read for a turn that computer began by itself and not for one asked of it.

### G. A follow-up the person stopped ran at the next launch

- Status: fixed
- Where: [tasks-elsewhere.ts](/packages/workspace/src/lib/chat/tasks-elsewhere.ts) (`answerAsksHere`)
- What: one a Stop held unread looked the same as one a quit left waiting, which a launch does start.

### H. A message taken and not started said nothing when its start failed

- Status: fixed
- Where: [tasks-elsewhere.ts](/packages/workspace/src/lib/chat/tasks-elsewhere.ts) (`runTurn` in `answerAsksHere`)
- What: a start that threw was reported and tried again only when the chat's records next moved or the app opened, and the asking computer read it as running until then or until a Stop. A task's failed start is tried for five minutes and then ended as failed.
- Note: a message is tried again and ended the same way, with the error in its reply.
