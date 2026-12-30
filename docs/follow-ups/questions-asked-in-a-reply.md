# Whether a question asked in a reply marks the right chats

**Status:** open · **Check after:** 2027-01-25, once a release that marks them has been out for about three weeks · **Last checked:** never

## What we're waiting to learn

When a chat finishes while the person isn't looking at it, one call to the chat's model says whether its reply waits on them ([`reply-check.ts`](../../packages/workspace/src/lib/chat/reply-check.ts)). If it does, the chat reads as waiting until they open it, and its notification leads with the question. On 63 real replies labeled by hand, all from people who build the app, Opus 5.6 found 25 of 31 that waited and wrongly marked 1 of 32; Haiku 5.5 found 27 of 31 and wrongly marked 5 of 32. We don't know how that holds for other people's chats, or whether two more seconds before a notification matters.

## How to check

- Calls, tokens and time: rows with the purpose `reply-check` in a workspace's `activity` table, against the `chat` rows of the same chats.
- How often a reply is marked: `data-replyQuestion` parts against those rows.
- Whether the mark was right: read the replies that carry one, and the last replies with no mark that end on a question.

## What each answer means

- More than one mark in ten is on an offer or a finished reply: tighten what the instructions call waiting, with those replies as cases.
- Replies that plainly waited have no mark: check first for calls that failed (`captureException`, area `reply-check`) or passed the 15 second limit, then the wording.
- The call often takes more than five seconds: send the notification without the question once a shorter wait has passed.
