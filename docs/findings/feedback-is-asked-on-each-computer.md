# Someone with several computers is asked for feedback on each

**Status:** open, to be solved, checked 2026-12-28. Nothing is built.

What the app remembers about asking for feedback is stored per computer, so someone who uses Instrument on two or three gets the same question on each, possibly on the same day, and closing it on one does nothing on the others. That is annoying for the people who use the app most, and it counts one person's answer more than once.

It covers three things:

- **[The feedback question](../architecture/feedback-question.md).** Days of use, when it was shown and the 90 days it stays away are in the machine's `notices` store (`feedbackQuestion`, `apps/studio/src/electron-main/stores/machine/notices.ts`).
- **A chat's card asking how it went.** The three days between cards are counted from `rating-cards.json` in the workspace's machine folder (`packages/workspace/src/lib/chat/rating-card.ts`).
- **Settings › About › Ask for feedback.** Turning it off (`offerFeedback`, a machine preference) turns it off on that computer alone.

## What might resolve it

- **A [synced store](../architecture/synced-stores.md)** with when each was last shown, answered or closed, read before asking. It needs no account, but reaches only computers that share a workspace folder, and two computers that have not synced yet can still both ask. An answer or a close arriving from another computer also has to take down a question already up.
- **The account**, with the service keeping when a person was last asked. It covers computers with separate workspaces, but nobody signed out.

Days of use can stay per computer: what has to be shared is that the person was asked, and what they did.
