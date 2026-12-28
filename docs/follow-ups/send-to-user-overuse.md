# Whether the agent keeps `send_to_user` for what has to be read whole

**Status:** open · **Check after:** 2027-01-18, once a build with the tool has been in daily use for two weeks · **Last checked:** never

## What we're waiting to learn

`send_to_user` shows a message word for word before the turn ends, and stays in view when the turn folds. [T3 Code](https://github.com/pingdotgg/t3code/issues/56251) has the same tool, and one person's chats there had 91 of 147 calls carrying progress notes, from 8 of 549 sessions. A handful of eval runs cannot show a rate that low.

## The signal

- **Progress notes sent with it:** `send_to_user` calls with no card, draft, table or command in or right after them.
- **Cards turned back:** `choose` calls refused with "the user saw only a short summary", which is the agent forgetting the tool.
- **Refused twice over:** a card that went up after a refusal with no `send_to_user` call between them.

## Where to look

Real chats' records, counted with `script:agent-usage-report` over Claude models (`transcript-digest` skill), attempts as well as failures.

## What each answer means

- **Progress notes in more than a few chats in a hundred:** tighten the tool's description first, since T3's reporter traced theirs to its wording.
- **Many cards turned back:** the prompt is not reaching the model, and each refusal costs a step. Consider a Markdown field on the card itself.
- **Cards up after a refusal with nothing sent:** drop the once-a-turn limit.
