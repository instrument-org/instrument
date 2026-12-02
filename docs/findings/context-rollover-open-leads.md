# Context rollover leads not yet fixed

**Status:** open, checked 2026-12-02. An audit of the rollover path (`lib/prepare-model-messages.ts`, `lib/apply-context-rollover.ts`, `lib/records/`) after a chat stopped answering for good found the leads below. Each says how far it was checked: traced means read through the code, not reproduced by a test.

A rollover runs rarely and only in long chats, so a bug here hides until someone's long chat reaches it. The ones already fixed have tests beside `prepare-model-messages.test.ts` and `chat-writes.test.ts`: a carried step's images read back from their blobs, a notice that claimed a carried step at a user-message boundary, a failed summary's wait outliving the window it counted, and a stale session row writing an old boundary back.

## A steering message at the cut drops the last step's results

Traced, and reproduced by a scratch test. A message the person sends mid-turn is saved between steps (`MaybeSteering`), so when the next step's request rolls over, the newest message is theirs and the boundary lands on it. `carriedStep` carries only an assistant boundary's last step, so the results the model had just received are dropped with the rest of its turns. The model is not told otherwise. Drawing the boundary at the newest assistant message when only user messages follow it would carry the step and keep the person's message whole in the window after it.

## Memory and disk notes across a rollover, and in tasks

Traced, not reproduced. The memory note on a user message is built before the request decides to roll over, so the turn that rolls over sends only that message's change note, and `typedOnly` strips the whole note from older carried messages; the whole picture comes back on the next user message. For a task, `rolledOverAfter` in `last-told.ts` reads only rollover marks with the task's own `sessionId`, so a task that inherited its chat's boundary counts the chat's whole memory note from before it as told. `diskSpaceChanges` has the same session filter.

## A chat's rollover takes a running task's inherited baseline away

Traced, not reproduced. `sessionBaseline` retracts the chat's old baseline when the chat rolls over, and `historyOf` in `fold.ts` reads the parent's messages after retracts, so a task that was sending its chat's baseline writes one of its own on its next step: a full prefix rebuild mid-run, with a new environment snapshot.

## Taking back the boundary message sends the whole history once

Traced, not reproduced. A rollover drawn at a user message the person then takes back with Stop (`takeBackUnanswered`) leaves the boundary naming a message the session no longer has, and `applyContextRollover` sends everything for a boundary it cannot place. The next request measures and rolls over again, so it recovers, but a summary written for the lost boundary is paid for twice.

## A blob read that fails for anything but a missing file fails the request

Traced. `inflated` in `records/views.ts` turns a missing blob into an error part on its call, and rethrows anything else (an I/O error, a cloud-synced file not yet downloaded). The request then fails to build. The failure now ends the turn as a reply with an error the person can see, but every turn fails the same way until the blob can be read.

## A missing blob loses its call's text as well

Traced. The call becomes `output-error` whole, so a `bash` call whose screenshot is gone loses its output text too, and once the blob arrives the call reads as a success again, which changes the cached prefix once. A branch made while a blob was missing never copies it (`branch-chat.ts` skips a missing file).

## A refused request's rollover check cannot see an assistant boundary's mark

Traced, not confirmed to matter. `contextOverflowNeedsRollover` reads the rollover mark in the window to know a refusal was already answered. When the boundary is an assistant message its mark is a data part, which `carriedStep` leaves out, so only the four-turn floor in `contextRolloverWouldReclaim` stops a second rollover on the same refusal.
