# A device writes down when its turn began and ended

**Context.** No record said that a turn began or ended. Every reader worked it out from the newest message, how its last reply finished, stop records, open cards and when the app last launched. On the computer running the turn that hardly mattered, since its running agent knows. On another computer the guess was all there was, and each way a turn can end needed a rule of its own: a card, a hand-off to a task, a quit, a crash, a move, a stop that syncs late. The phone kept its own copy of the rules and its own copies of the mistakes. A turn record was declined in the [October layout review](../reviews/2026-10-19-layout-merge-hunt.md) until a chat could be used from more than one computer, which it now can.

**Decision.** The device that runs a turn writes `turnBegan` before the turn's first request and `turnEnded` before anything hears the turn is over, in the session's own log, tasks included ([Turns](../architecture/chat-records.md#turns)). Both name the message that began the turn, and the end says how in a plain string. One function, `sessionTurns`, says what turns a session had, on which device, and how each stands, and every reader asks it. A turn with either record is read from the records alone.

**The inference stays for turns without records.** Every chat written before this has none, an older build on another computer goes on writing none, and a message waiting for its turn looks the same as either. It is one file, `records/inferred-turns.ts`, called from one place, so it can be deleted whole. That can happen once no build in use writes chats without the records and nobody minds that a chat from before them, last left partway by a crash, reads as having no turn.

**Two rules stay with the records.** A crash writes no end, and nobody else may write in that device's log, so whether an open turn's computer has launched since still decides (`isCutOffByLaunch`) until that computer opens the chat and writes the end itself. And a turn asked of a computer that died before it replied is started again there, so it stays under way.

**Rejected.**

- An id for each turn: a device runs one turn of a session at a time, so its records pair up in log order, and the message is what a stop, a card and a move already name.
- An enum for how a turn ended: an older build drops a whole line whose enum value it does not know, and the turn would read as under way for good.
- The end as a field on the last reply: a turn can end with no reply, a stop comes after the reply is written, and an older build strips a field it does not know when it writes the message again.
- A begin synced to the disk by itself: the message before it is synced, and the first step to finish syncs the same file a moment later. The end is synced by itself, since nothing after it is.
- Writing records for old turns as a chat opens: a device writes only what it did, and most old turns on a shared chat are another device's.
- A lease that keeps two computers from starting a turn at once: records reach the other computer only when they sync, so it cannot be refused in time.

**Limits.** A computer that has not synced still sees nothing of a turn. A computer that goes back to an older build partway through a turn leaves a begin with no end, which the next build to open the chat there closes as cut off; a turn that older build runs for the same message, by Try again, is not seen as one.
