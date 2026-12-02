# Context rollover leads not yet fixed

**Status:** open, checked 2026-12-02. An audit of the rollover path (`lib/prepare-model-messages.ts`, `lib/apply-context-rollover.ts`, `lib/tool-result-clearing.ts`, `lib/records/`) after a chat stopped answering for good found the leads below. Each says how far it was checked: traced means read through the code, not reproduced by a test.

A rollover runs rarely and only in long chats, so a bug here hides until someone's long chat reaches it. The leads the audit fixed have tests in `prepare-model-messages.test.ts`, and `rollover-invariants.test.ts` checks what every request must hold over random conversations (`ROLLOVER_SEQUENCES` and `ROLLOVER_SEED` widen or replay a sweep).

## Notes sent for one request invalidate Claude's thinking

Probed. The turn note, the rollover notice and the budget notice (`transientNote`) are appended for one request and left out of the next. Claude's thinking blocks (Opus 5.5, Sonnet 5.5, Haiku 5.5, Fable 5.1 and later) are signed over everything sent before them, so a block produced while a note was there no longer matches once the note is gone. A probe on Haiku 5.5 and Opus 5.5 through the Anthropic API, with `thinking-binding-controls-2026-08-01` and `prefix_mismatch_behavior: "drop_block"`, reported `thinking_dropped` (`prefix_binding_mismatch`) for the first step's block when the note was left out of the second request, and nothing when it stayed. Same-model reasoning is sent back (`remove-cross-model-reasoning-details.ts`), so on an Anthropic key from an account created on or after 2026-08-31, which the check is enforced for, the second step of a typed turn whose first step thought is refused with a 400 naming the check (from the docs: the probe opted in with `drop_block`, so it did not see the 400). An older account's request goes through with the block, and the mismatch is only recorded. A Claude account is not affected: Claude Code keeps its own transcript, and a note reaches it as a turn it keeps.

The fix is the one Anthropic's migration guide gives: a note goes into the history where it was first sent and stays there. That also settles the next lead.

## The summary and handoff notes are sent uncached

Traced. The rollover notice, with the summary and the handoff notes in it, is appended after the cache breakpoints are placed, so every request in the window sends it uncached. Every other harness compared (Codex CLI, OpenCode, Cline, Gemini CLI, Goose, Pi, Anthropic's compaction API) puts the summary in the stable part of the request, sent once and cached after.
