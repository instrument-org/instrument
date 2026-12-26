# Whether showing every page of a PDF costs a chat too much

**Status:** open · **Check after:** 2027-01-25, after about four weeks on a release where `read_file` shows a PDF's pages · **Last checked:** never

## What we're waiting to learn

`read_file` gives an agent a PDF's text and a picture of each page, up to 20, without being asked ([the decision](../decisions/2026-12-26-every-model-reads-a-pdf-as-text-and-page-pictures.md)). That is at most about 52,000 tokens, sent again with every later request until it is cleared. We chose it because agents then answer from what the page shows, with fewer calls. We want to know what it does in long chats: how much of the context a PDF takes, how often a chat has to make room soon after one, and whether agents open the same file again because its pages were cleared.

## The signal

Everything is already in the chats' records, so nothing is logged for it. `packages/workspace/scripts/pdf-read-report.ts` counts it:

- **Prompt tokens the next reply grew by**, from the `usage.inputTokens` of the reply that opened the PDF and of the next one.
- **Old results cleared** and **rolled over** within five replies, from `data-toolResultsCleared` and `data-contextRollover`.
- **Same file opened whole again in its session**, and **shown less for want of room** (`littleRoom`).

## Where to look

`node packages/workspace/scripts/pdf-read-report.ts <workspace>/.instrument/chats --since <release date>`, over workspaces that use the release. It prints counts only. Read it with the number of reads in view: fewer than about 30 say little.

## What each answer means

- **Room made after few reads (under one in ten), and few files opened again:** keep it and close this.
- **Room often made soon after a read, or the same file opened again and again:** show fewer pages unasked (10), or drop a PDF's pictures before its text once later replies have used them.
- **Long files read a few pages at a time over many calls:** the first look is too much of the wrong pages. Try the text alone past 20 pages.
