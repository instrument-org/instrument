# Whether page links without a link token can stop opening

**Status:** closed 2026-12-17: no page without a link token is left, and the app opens only links that carry one · **Last checked:** 2026-12-17

## What we're waiting to learn

Every page published since 2026-11-11 has a random link token as the first segment of its path, `https://<id>.instrument.page/<token>/`, and its Open in Instrument hands the app `instrument://page/<id>/<token>`. A page published before that has no token, so `outsideLinkOf` still reads `instrument://page/<id>` alone, and `fetchHostedPage` still fetches the bare host for it. Pages expire 30 days after they are published and are never rewritten, so after the check date no page without a token is left to open. The pages worker drops its own tokenless path on the same date. The question is whether that holds, so the app can stop reading a link without a token.

The commit that adds this note is the one that taught the app to read the token.

## The signal

- Main-process lines scoped `outside-link` that say a page's host `answered 404` for a link with no token. Once no tokenless page is left, any such link that arrives names an expired page.
- The pages worker's own follow-up on retiring its tokenless path, which counts what is left in its bucket. Closed there means none are left here either.

## Where to look

The main-process logs of beta machines that opened pages from links. The pages worker's follow-up, in the repository that holds the worker.

## What each answer means

- **No tokenless pages left:** remove the tokenless case. In `packages/shared/src/instrument-link.ts`, `pageOf` requires the token segment and `OutsideLink`'s `token` stops being optional. In `apps/studio/src/electron-main/lib/hosted-page.ts`, `hostedPageUrl` and `fetchHostedPage` take the token as required. Then drop the tokenless cases from their tests, and the sentence on pages from before link tokens in `docs/architecture/deep-links.md`.
- **Some left:** wait for them to expire, and move the date.

## Result

On 2026-12-17 the pages worker's bucket had 288 pages, every one with a link token, the oldest published on 2026-11-17. The app's reading of a link without one went in the change that closed this. Such a link names an expired page, and the app says it can't open it.
