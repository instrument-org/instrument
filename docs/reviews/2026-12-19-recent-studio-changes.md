# Recent Studio changes

Reviewed: `ba5542e12..d03215480` (173 commits, 464 files, +16,707 / -3,601)

Focused on newly reachable user actions since December 18, following REVIEW.md. Traced draft card identity through editing and Send. Also sampled transcript paging, tab sizing, video seeking, failed page retries, startup chat discovery and workspace instruction creation. One Important finding.

## Findings

### A. Editing one draft also changes another draft addressed to someone else

- Status: fixed
- Where: [message-data-part.ts:985](/packages/workspace/src/schemas/session/message-data-part.ts#L985), [message-card-sends.ts:53](/packages/workspace/src/lib/message-card-sends.ts#L53), [message-card.tsx:406](/apps/studio/src/client/components/message-card.tsx#L406), [message-card.tsx:1037](/apps/studio/src/client/components/message-card.tsx#L1037), [message-card.tsx:248](/apps/studio/src/client/components/message-card.tsx#L248)
- What: In one reply, put two LinkedIn drafts (`message: other`) addressed to Sam and Lee, both saying “Thanks for the introduction!” Edit Lee’s body to “Thanks again, Lee!” and press Done. Sam’s card takes Lee’s edit and recipient too. The original Sam draft is no longer independently usable.
- Evidence: Verified in headless Chromium using the existing AssistantMessage browser harness and mock edit records. Pressing Send on the second card passed Lee with fence 0, where it should have passed 1. Editing the second opened two Body fields. After saving, pressing Send on the first passed `{to: "Lee", body: "Thanks again, Lee!"}` to the mock. No delivery was attempted. The changed recipient is visible on the card.
- Cause: The body-only lookup returns the first matching fence. Both cards therefore share a part ID and fence number, which key the live draft and saved edit. The lookup predates this range. Commit `2bd71fdae` extended Edit and Send to these previously copy-only drafts.
- Fix: Pass the message fence’s ordinal from the Markdown renderer, counting all message fences in the part. Keep the existing stored key. Verify that only one editor opens, the other recipient survives Done and each Send carries its own ordinal, even for identical drafts.

## Not covered

Only the card interaction was exercised in Chromium. No live sends, OS-specific launch recovery, update rollout or exhaustive review of the range. The separate file edit review is excluded.
