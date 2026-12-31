# Asks that never end

Reviewed: how a computer reads what became of a message it asked another to answer, at `6de828fab9`

A follow-up sent to another computer read as running there for 45 minutes after its reply. `6de828fab9` fixed that case; this asked whether the [ask and answer records](../plans/sends-to-other-computers-as-chat-records.md) or the [turn records](../decisions/2026-12-24-a-device-writes-down-when-its-turn-began-and-ended.md) need rebuilding. They don't. One writer per log, asks that name one device, and a turn's end written by the device that ran it all hold, and no fault found was a lost, reordered or conflicting record. What is missing is one fact nobody writes down (A), and B to G are what guessing it got wrong.

Each of B to G was reproduced before it was fixed, B, C and D on the real session machine. A sweep then ran 1,100 random rounds through that machine: one to three follow-ups at random moments, some on another model, some with a Stop. By the rules at `6de828fab9` the newest ask never ended in 137 rounds; by the ones after, in none.

## Findings

### A. A device writes that it took an ask, and never that it is done with it

- Status: open
- Where: [device-ask.ts](/packages/workspace/src/schemas/device-ask.ts), [recorded-turns.ts](/packages/workspace/src/lib/records/recorded-turns.ts) (`joined`, `held`), and the readers `askedTurnElsewhere`, `standingsSince`, `standingOf`, `openTurnOf` and `turnBegunHere`
- What: a turn's end names the message that began it and none of the others it read or held. Each reader works that out from the order of messages, a mark on them, stop records and how the other computer stands. A new way for a turn to take or leave a message is a new ask that never ends.
- Note: a record the answering device writes once it is done with an ask, with how it came out: as the turn that covered it ends, and again for any it took and left unsaid once the chat has nothing at work there or the app opens. An older build skips a record type it doesn't know, so the reading rules stay for what older builds wrote. "Can that computer still be at it" has the same trouble in small: `mayStillRun`, `openTurnsElsewhere`, `isAnyStillDue` and the day limit in `running-on.ts` each answer it.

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

### H. A message taken and not started says nothing when its start fails

- Status: open
- Where: [tasks-elsewhere.ts](/packages/workspace/src/lib/chat/tasks-elsewhere.ts) (`runTurn` in `answerAsksHere`)
- What: read in the code, not reproduced. A start that throws is reported and tried again only when the chat's records next move or the app opens, and the asking computer reads it as running until then or until a Stop. A task's failed start is tried for five minutes and then ended as failed.
- Note: the same for a message, whose failed reply can only say today that the model is missing.
