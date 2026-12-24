# Why Claude account sessions cold-start, counted over real use

**Status:** closed 2026-12-24: rare per request, and nearly all from making room in a long chat, not a lost session · **Last checked:** 2026-12-24

## What we're waiting to learn

A Claude account turn that cannot resume its Claude Code session starts cold and replays the history. That is slower and costs more. a919e0422 logs every cold start with its reason "so a day of use can be counted by cause". The counts say which resume path is worth fixing first.

## The signal

`[claude-account] session <slot> cold start (<tag>), <native|text> replay of N messages: <detail>`, from `packages/ai-gateway/src/lib/providers/claude-account/language-model.ts`. The tag is `restart`, `transcript`, `fork`, `no-record`, `shape` or `busy`. Count by tag, and compare with the number of Claude account turns in the same period, since cold starts per turn is the rate that matters.

## Where to look

The installed app's main log on a machine where chats ran on a Claude account, from v2.0.0-beta.100.

## What each answer means

- **Mostly `restart`:** sessions do not survive an app restart. Look at what the resume record keeps across launches.
- **Mostly `transcript` or `shape`:** the stored Claude Code transcript no longer matches what we would send. Look at what changes the history between turns.
- **Mostly `fork`:** tasks pay for starting cold. That cost may be accepted by design, so record it rather than fix it.
- **`busy`:** two turns raced for one session. Look at turn serialization.
- **Cold starts are rare per turn:** close it.

## Result

Checked 2026-11-08 on the primary Mac, the laptop and the Windows test host. No Claude-account cold-start warning appeared in their retained main logs. The inspected activity contains no requests through a Claude account: 476 rows on the primary Mac since October 24, 296 rows in the laptop's daily-use workspace since October 29, and 295 rows on Windows from November 4 through 7. The laptop's separate test workspace also has no Claude-account requests in its October 24–25 sample.

This supplies no denominator for account resumption, so zero cold starts does not establish that resumption works. Leave this open until the connection has a week of real use; a calendar-only reminder would repeat the same empty check. Requests to Claude models through Instrument do not exercise the Claude-account session path.

2026-12-10: the Claude account carried 30 chat requests in 3 chats, all on 2026-12-08 and 2026-12-09, on the Mac Studio, and no cold-start line since 2026-10-20. Still short of a week of use, so it stays open.

2026-12-24: 1,703 Claude-account requests on one Mac since 2026-12-10, on seven days, and 61 cold starts, 3.6%. Before the last day it was 6 in 967: 3 `no-record`, 2 `transcript` and 1 `shape`. The last day, one long chat with 41 tasks made nearly all of its 736 requests and 55 cold starts, every one tagged `restart`. That tag here does not mean the app restarted: 50 were a message changed by clearing old tool results ([`tool-result-clearing.ts`](../../packages/workspace/src/lib/tool-result-clearing.ts)) and 5 were a history shortened by a rollover, so the process could not go on from what it had seen.

The tasks repeat that work. Ten tasks started together from a chat of 299k tokens each cleared the same history on their second step, and each then sent about 159k tokens that no cache held. Clearing once in the chat, and sending one request from it before its tasks start, should let them share the shorter history: a request right after a clearing finds only the unchanged front in the cache, even when another session has just made the same cut.
