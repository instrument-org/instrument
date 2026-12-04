# Instrument 3.0 Claude account routing review

Reviewed: `35d2c415110420b190bf4fdc124cbc9e9be4067b..55dc897af9194174a1cb1f9c8430584a0a958d63` (78 commits, 242 files, +9,188/−3,249). This pass followed the new multiple-Claude-account feature from provider settings through model resolution and request construction. One Important finding under [REVIEW.md](/REVIEW.md).

## Findings

### A. An existing chat switches Claude accounts when its selected account becomes unavailable

- Status: fixed
- Where: [plan-accounts-card.tsx:191](/apps/studio/src/client/components/settings/plan-accounts-card.tsx#L191), [get-ai-provider-configs.ts:18](/apps/studio/src/electron-main/lib/get-ai-provider-configs.ts#L18), [route-model.ts:87](/packages/ai-gateway/src/lib/route-model.ts#L87), [fetch-model.ts:113](/packages/ai-gateway/src/lib/fetch-model.ts#L113), [fetch-ai-sdk-model.ts:53](/packages/ai-gateway/src/lib/fetch-ai-sdk-model.ts#L53)
- What: Connect a personal Claude account and a work Claude account, and choose Sonnet on the personal account for a chat. Disable the personal account in Settings. The next send in the existing chat can use the work account and consume its usage. The chooser filters out the disabled config, and the route for a connection missing on this computer picks an enabled config of the same kind offering Sonnet. The composer resolves the URI through the same route before deciding whether to offer reconnection or a model change.
- Evidence: A disposable gateway test resolved the same stored Sonnet URI twice against separate local account configs. With both enabled, the result used the selected account. With only the other account in the enabled list, the actual `fetchModel()` result used that account and remembered it for Claude Sonnet. The request source passes that resolved config to the SDK. The probe made no provider calls.
- Fix: Preserve explicit subscription account selection in routing. For a locally known account that is disabled or signed out, return the unavailable state and let the user re-enable it, reconnect it, or explicitly choose a different account. Account equivalence across devices needs its own verified mapping or an explicit choice. Test that an existing chat bound to one account never sends through the other when the first becomes unavailable.
- Note: The older cross-device routing change, `a6423de25`, deliberately retains same-provider portability. The multiple-Claude-account change, `2dd87f131`, promises that a chat stays on its selected Claude account. The gateway path predates that change and now has two Claude accounts to choose between.

## Validation and coverage

All 19 cases passed across the gateway model lookup and routing tests, including the account-switch reproduction. The temporary test was removed. The implicated routing and provider-config implementation is identical at `v3.0.0-beta.1` and the reviewed head. The review did not sign in to live Claude accounts, submit a provider request, or exercise the packaged Settings and composer flow.
