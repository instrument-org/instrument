# Release notes

Turn the commits since a version into plain, human-readable release notes for end users. They are plain and factual rather than marketing, terse, non-technical, and grouped by product area rather than Features/Bug Fixes.

## Steps

1. Determine the version range.
   - If given a version (e.g. "since 1.3.0"), diff `v<version>..HEAD`.
   - For a beta, start from the previous published release, beta or stable, that is an ancestor of the tag (`gh release list`); that is the range the release workflow's own body uses.
   - For a stable release, start from the previous published stable release (`gh release list`), ignoring betas. Tags look like `vX.Y.Z`; betas like `vX.Y.Z-beta.N`.
   - Note which changes actually shipped in a tagged release vs. sit unreleased on `HEAD`; fold them together unless the split matters.
2. List commits: `git log --oneline <range> --no-merges`.
3. Keep only user-facing changes (see filtering below). Inspect larger or ambiguous commits before deciding what they mean to a user.
4. Group the survivors by product area, not by commit type.
5. Size the notes to the release (see Length below), then write a one-line summary of the release and the grouped bullets. Omit the app name and version: GitHub provides that context around the release body.
   - Lead each bullet with one short sentence, a dozen words or fewer, and put any detail in a second sentence. Slack shows the summary line and only the lead sentence of the first two bullets in each section (`apps/studio/scripts/release-summary.ts`), so the lead has to stand alone.
   - Order each section's bullets by what a reader most needs to know, since the first two are the ones Slack shows.
6. When the release has features worth leading with, put them first under `## What's new`, one bullet each, led by the feature's name in bold: `- **Find in chats.** Press Command-F to find words in a chat.` The app's What's new page shows these above every version's notes, and leaves the section out of the notes below. Keep it to a few features a person would go and try; fixes stay in their sections. When pictures or videos will follow, the section also carries the note [SKILL.md](SKILL.md) describes.
   - End a feature's bullet with one link to try it, where the feature has a place in the app: `[Open Help](https://instrument.work/open#screen/help)`. The fragment is the app's address without `instrument://`: `screen/<name>` (a key of `SCREENS` in `apps/studio/src/shared/instrument-screens.ts`), `settings/<part>` (a key of `SETTINGS_SECTIONS` there), `app/<id>` or `skill/<name>`. Check each name against those lists, since a guessed one opens nothing. Name the link by what it opens (`Open Help`, `Open Skills settings`). On GitHub the website hands the link to the app or offers the download; in the app the link becomes a button under the feature and opens the place directly. Leave a feature with no such place (a menu item, something the agent asks for) without a link, and never link an `instrument://` address, which GitHub shows as plain text.

## Length

- **A beta or a patch release** (anything but a new `X.Y.0` stable) is short: the summary line and at most five bullets in all, under one or two headings. Keep only what a person will notice in their everyday use of the app. Leave out fixes for rare cases, small visual tweaks and anything that needs a second sentence to make sense. When nothing clears that bar, the summary line alone is the notes.
- **A new `X.Y.0` stable** gets the full notes below, grouped by product area, with a person reading them before it is published.
- Fewer, plainer lines read as care; a long list of small fixes reads as filler.

## Filtering

Commits are scope-prefixed (`scope: description`), and a few are bare `Revert "..."`. Multi-scope prefixes like `studio,workspace:` are common.

Drop anything a user never sees:

- **Drop by scope**: `dx:`, `docs:`, `cspell:`, `spelling:`, `lint:`, `knip:`, `pnpm:`, `deps:`, `dependencies:`, `eslint-config:`, `skills:`, `release:` / `release(...)`, `ci:`, `evals:`, `studio-drive:`, dependency bumps, formatter/lint migrations, and dev-only or debug-only work (dev hot-reload behavior, debug launchers, RPC consoles, developer-mode pages).
- **Keep by scope**: `studio:`, `workspace:`, `workspace-host:`, `ai-gateway:`, `directory:` (the app directory), `electron-chrome-extensions:`, `shared:`, and `registry` updates (bundled skills/content; opaque subjects like "update to latest" need inspection to describe).
- **Then drop by effect**: scope alone is not enough. Within kept scopes, a large share of commits are internal plumbing with no user-visible change (refactors, RPC/IPC channel moves, lifecycle/ownership fixes, phrases like "single-owner", "stream over RPC", "break import cycle"). Keep only commits that change what a user sees or can do. When a commit is half-internal, describe only the part a user would notice.

## Tone

- Stoic and factual. No marketing language ("powerful", "seamless", "delight"), no hype, no exclamation points, no emoji.
- Terse. One line per change. Lead with the behavior, not the mechanism.
- For a general audience: no jargon. Translate internal terms into plain language (e.g. "User-Agent" -> "the browser identifies itself as Chrome"; "session refs" / "data parts" / "tokens" -> describe the effect, not the internals).
- Do not quote commit messages verbatim.
- No em dashes.
- Do not soft-wrap prose. Keep each paragraph and list item on one source line.
- Do not add a release title or repeat the app name or version number.
- Prefer product-area headings (Browser, Tasks, Image generation, etc.) with a final "Fixes and polish" catch-all.

## Example output

A beta; a stable release has the same shape with more sections:

```markdown
Find in a chat, and undo what a chat changed.

## Chats

- Press Command-F to find words in the chat you have open.
- Undo puts back the files, projects and memories a chat changed.
```
