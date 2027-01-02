# The context window

How the request a session's model reads is built, how room is made as it grows, what survives when it is cut, and what happens when the person switches models. Read this before changing anything that adds to a request or takes from one.

## The three rules

1. **Nothing stored is ever removed.** The records hold the whole chat. Clearing and rollovers are recorded as marks, and each request is a view worked out from the records and those marks. A cut is worked out from the stored messages every time, never from what an earlier cut left, so cuts do not add up.
2. **The same records give the same request.** A request changes only by growing at its end, except where a mark is recorded, and each mark costs one rebuilt prompt cache. What a cut carried is written on its mark (`data-contextRollover`), so a later build with other rules sends an old window as it was.
3. **Whatever crosses a cut has a ceiling the length of the chat does not move.** A window whose carried part grew with the chat would come to fill the model by itself, and no later cut could help. A new thing that crosses a cut is counted against a budget or is one note with a cap of its own.

## What a request is made of

[`prepare-model-messages.ts`](../../packages/workspace/src/lib/prepare-model-messages.ts) builds every request, in this order:

| Part | Where it comes from | When it changes |
| --- | --- | --- |
| Baseline: system prompt and context message | [`session-baseline.ts`](../../packages/workspace/src/lib/session-baseline.ts) | Written once and reused byte for byte; written again after a cut, after a long absence with a newer build, or for a new `SESSION_CONTEXT_VERSION` |
| What a cut carried, when there is one | [`apply-context-rollover.ts`](../../packages/workspace/src/lib/apply-context-rollover.ts) | Fixed when the cut is made |
| Every message since the cut, each with the notes stored on it | the chat's records | Grows at the end; old tool results become placeholders at a clearing |
| Notes for this request, such as the one that says a cut was made | `requestNote` | Said once, then said again in the same place |

Tool definitions go beside the messages and are the same on every request.

## How full it is

The count is the provider's own `inputTokens` for the last request it answered, never an estimate, and it counts only for the model that reported it ([`context-budget.ts`](../../packages/workspace/src/lib/context-budget.ts)). The usable window is the model's window less room for the reply (32,000 tokens, or a fifth of a small window). The step is the usable window, the provider's working limit or the size where the model's price goes up, whichever is smallest.

## The phases

```
growing ──► clearing ──► summary and cut ──► growing again
   │            0.85 of the step, both
   │
   ├── window full by the model's own count ──► cut, no summary
   └── provider refuses the request for size ──► cut, no summary, one retry
                                                       │
                                                       └── refused again ──► the turn ends with an error
```

1. **Growing.** Each request is the one before with more at its end.
2. **Clearing.** From 0.85 of the step, the oldest tool results become placeholders that name the file each was saved to, down to 0.45. The newest three stay whole, and so do results that carry instructions ([`tool-result-clearing.ts`](../../packages/workspace/src/lib/tool-result-clearing.ts)). On an Anthropic key, Claude's thinking from after the first cleared result no longer matches what it was signed over, so the gateway asks for it to be dropped ([`anthropic-stale-thinking.ts`](../../packages/ai-gateway/src/lib/providers/anthropic-stale-thinking.ts)).
3. **Summary and cut.** From the same point with nothing left worth clearing, the model writes a summary from the request it would have been sent, and the session rolls over onto it ([`price-step-summary.ts`](../../packages/workspace/src/lib/price-step-summary.ts)). A summary that fails cuts nothing, and is asked for again four model turns later.
4. **Cut without a summary.** When the model's own count passes the whole usable window, or the provider refused the last request for size ([`context-overflow.ts`](../../packages/workspace/src/lib/context-overflow.ts)).

A run of a scheduled chat can also start in a fresh window, for cost and not for room ([scheduled chats](scheduled-chats.md)).

No cut is made with fewer than four model turns since the last one. Without that, a chat whose fixed parts nearly fill the window would cut on every step, losing the work it just did each time. A refusal is the exception, once for each message the person writes: a few very long steps can outgrow a smaller model, and every later message would be refused the same way (`refusalMayCutEarly`).

## What crosses a cut

| What | Its ceiling |
| --- | --- |
| The person's messages, newest first, with what they picked, attached or answered | 40,000 characters together. The newest message is kept with everything on it; the newest that asks for something is shortened if it has to be, never dropped |
| The model's replies, newest first, words only | 20,000 characters, or a tenth of a small window |
| Workspace instructions, and the project's | 40,000 characters each, then a line naming the file with the rest |
| Memory, told whole again | 32,000 characters of memories in full, 8,000 of the starts of the next and 8,000 of the names of the rest |
| The newest of each other standing note: the tabs, the projects, the schedule, folder skills | One of each, the size of what is there |
| The step whose results the model had not read | That one step, each result shortened |
| The summary, and the agent's handoff notes | 8,000 tokens, and 8,000 characters |

Everything else the app noted on older messages is dropped, because it described a moment that has passed.

Which of these a note is comes from one place: `atCut` on its row in `SessionMessageDataPart.KINDS` ([`message-data-part.ts`](../../packages/workspace/src/schemas/session/message-data-part.ts)). A new kind of note without an answer does not compile.

The newest message is not enough to know what still stands. A card's answer, a finished task and a task's assignment are messages too, and carry few notes of their own, so each standing note is kept from whichever message last had it (`withStandingNotes`).

## Switching models

- **The boundary is judged once for each model.** The first time a model is asked after a cut, its window is compared with the one the cut was made under and the answer is recorded (`rolloverWindows`). A larger window lifts the cut and the whole chat is sent again; the same or a smaller one keeps it. Switching back finds the recorded answer.
- **A count from another model starts nothing.** The first request after a switch goes out as it is. If the new model is too small for it, the provider refuses, and that refusal makes the cut. The same turn then tries again, so the person sees an answer.
- **A model with no known window** is never cleared or cut ahead of time, except at a price step. A refusal is how its limit is found.

## When it still does not fit

The retry after a refusal is the only one that can differ, so a second refusal in a row ends the turn with an error that says to start a new chat or switch models ([`agent.ts`](../../packages/workspace/src/machines/agent.ts)). Nothing is lost: the records are whole, and a larger model reads all of them. The person's next message gets another cut if the model has answered since the last one.

What stays refused is a request that has nothing left to cut: a first message longer than the model reads, or a window smaller than the system prompt, the tools and the notes in the table above. No code can fit those, so the error is the answer.

## Checking a change

- [`rollover-ceiling.test.ts`](../../packages/workspace/src/lib/rollover-ceiling.test.ts): the ceiling, and whole chats with every note at its fullest, against a provider that refuses what is too long.
- [`standing-notes-after-rollover.test.ts`](../../packages/workspace/src/lib/standing-notes-after-rollover.test.ts): what still stands is still said, whichever message is newest.
- [`rollover-invariants.test.ts`](../../packages/workspace/src/lib/rollover-invariants.test.ts): random chats, with the request checked after every step.
- `INSTRUMENT_CONTEXT_LENGTH_OVERRIDE` shrinks every window, so the app or an eval reaches a cut in a few turns.
