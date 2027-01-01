# Run here accepts a rare double reply

Date: 2026-12-19

## Context

A message sent to run on another computer is an ask in the chat's records naming that computer ([Sends to other computers as chat records](../plans/sends-to-other-computers-as-chat-records.md)). The asking computer learns the ask was taken only when the other computer's answer syncs back, which can take seconds or, with a laptop asleep or a sync engine stalled, much longer. Meanwhile the person may want the reply now.

## Options weighed

1. **Wait for an answer, however long.** No double reply, ever; a closed laptop holds the message until it opens.
2. **Run here only after a long expiry** (the first draft of the plan said an hour). A late claim gets rarer, never impossible, and the person waits an hour on a closed laptop.
3. **Run here as soon as there is reason to think the other computer won't answer soon:** at once after a refusal, from two minutes when its status says asleep or closed, and when the give-up time passes. Pressing it withdraws the ask; the other computer checks for a withdrawal before taking.

## Decision

Option 3. Waiting an hour on a closed laptop is the worse failure, and a longer wait does not make a late claim safe, only rarer. The cutoff after which the other computer refuses an ask is short (minutes, not an hour), which bounds how late a second run can start.

## Consequences

- When a claim is already on its way as Run here is pressed, both computers run the turn and both replies are in the chat, folded in one order on every device. Nothing is lost, and the person sees it.
- Run here is never offered while the other computer's claim is already read here.
- Where Run here is offered, the chance of two replies is stated.

## Update, 2027-01-01

A phone runs no chats, so a person away from their desk often has only a sleeping computer to send to, and ten minutes meant the message was never answered. An ask from a phone now waits a day (`waitsUntil`). What kept the second run short was the cutoff, so a computer that reads an ask late waits for what was written while it slept and takes nothing that has been taken back or answered since. Both can still run when that arrives later still, which stays the accepted case.
