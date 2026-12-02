# Context rollover leads not yet fixed

**Status:** open, checked 2026-12-02. An audit of the rollover path (`lib/prepare-model-messages.ts`, `lib/apply-context-rollover.ts`, `lib/tool-result-clearing.ts`, `lib/records/`) after a chat stopped answering for good found the leads below. Each says how far it was checked: traced means read through the code, not reproduced by a test.

A rollover runs rarely and only in long chats, so a bug here hides until someone's long chat reaches it. The leads the audit fixed have tests in `prepare-model-messages.test.ts`, and `rollover-invariants.test.ts` checks what every request must hold over random conversations (`ROLLOVER_SEQUENCES` and `ROLLOVER_SEED` widen or replay a sweep).

## The summary and handoff notes are sent uncached

Traced. The rollover notice, with the summary and the handoff notes in it, is appended after the cache breakpoints are placed, so every request in the window sends it uncached. That is deliberate for the budget notice, whose numbers move each turn, and the notice's own text says the summary "comes last here". Moving it in front of a breakpoint changes what the model reads and where, so it waits for an eval comparing the two; the notes would still move the cache whenever the agent rewrites them.

## A lifted boundary sends placeholders naming files never written

Traced. Clearing saves a result to the work folder's tool output only when it is cleared from inside the window. When a larger model lifts the boundary (`rolloverWindows`), the whole history is sent, and `withRecordedClearing` turns every result up to the newest clearing into a placeholder, including ones from before the boundary that were never saved, so the placeholder names a file that is not there.

## A chat's clearing can reach a running task

Traced. A clearing is recorded on the session's newest message. A chat whose step just forked a task records its next clearing on that step, which the task inherits (`historyOf` reads the parent's messages up to `forkedAt`), so the task's old results become placeholders mid-run and its prefix changes once. The files are in the work folder both share, so nothing is lost. A fix needs a rule for which inherited clearings a task honors, by when each was written against when the task began.

