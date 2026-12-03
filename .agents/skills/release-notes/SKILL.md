---
name: release-notes
description: Generate stoic, human-readable release notes grouped by product area for a general audience. Use when asked for release notes since a version.
disable-model-invocation: true
---

# Release Notes

Turn the commits since a version into plain, human-readable release notes for end users. Distinct from the `changelog` skill: this one is stoic (not markety), terse, non-technical, and grouped by product area rather than Features/Bug Fixes.

## Steps

1. Determine the version range.
   - If given a version (e.g. "since 1.3.0"), diff `v<version>..HEAD`.
   - For a beta, start from the previous published release, beta or stable, that is an ancestor of the tag (`gh release list`); that is the range the release workflow's own body uses.
   - Otherwise find the latest non-beta tag (`git tag --list | sort -V`, ignoring `*-beta.*`) and diff the one before it to HEAD.
   - Tags look like `vX.Y.Z`; betas like `vX.Y.Z-beta.N` (ignore betas for a stable release).
   - Note which changes actually shipped in a tagged release vs. sit unreleased on `HEAD`; fold them together unless the split matters.
2. List commits: `git log --oneline <range> --no-merges`.
3. Keep only user-facing changes (see filtering below). Inspect larger or ambiguous commits before deciding what they mean to a user.
4. Group the survivors by product area, not by commit type.
5. Size the notes to the release (see Length below), then write a one-line summary of the release and the grouped bullets. Omit the app name and version: GitHub provides that context around the release body.
   - Lead each bullet with one short sentence, a dozen words or fewer, and put any detail in a second sentence. Slack shows the summary line and only the lead sentence of the first two bullets in each section (`apps/studio/scripts/release-summary.ts`), so the lead has to stand alone.
   - Order each section's bullets by what a reader most needs to know, since the first two are the ones Slack shows.
6. When the release has features worth leading with, put them first under `## What's new`, one bullet each, led by the feature's name in bold: `- **Find in chats.** Press Command-F to find words in a chat.` The app's What's new page shows these above every version's notes, and leaves the section out of the notes below. Keep it to a few features a person would go and try; fixes stay in their sections. When pictures or videos will follow, the section also carries the note the monitored-release skill describes.
   - End a feature's bullet with one link to try it, where the feature has a place in the app: `[Open Help](https://tryinstrument.com/open#screen/help)`. The fragment is the app's address without `instrument://`: `screen/<name>` (a key of `SCREENS` in `apps/studio/src/shared/instrument-screens.ts`), `settings/<part>` (a key of `SETTINGS_SECTIONS` there), `app/<id>` or `skill/<name>`. Check each name against those lists, since a guessed one opens nothing. Name the link by what it opens (`Open Help`, `Open Skills settings`). On GitHub the website hands the link to the app or offers the download; in the app the link becomes a button under the feature and opens the place directly. Leave a feature with no such place (a menu item, something the agent asks for) without a link, and never link an `instrument://` address, which GitHub shows as plain text. Builds up to 2.1.0 beta 13 show the link as raw Markdown, so those releases' notes get links only once a release with the button is out. Keep the link on tryinstrument.com: every build with the button reads it as the app's address, while only builds from 3.0 read instrument.work's, and on the web it redirects to instrument.work.
7. Return the result in a markdown code block.

## Length

- **A beta or a patch release** (anything but a new `X.Y.0` stable) is short: the summary line and at most five bullets in all, under one or two headings. Keep only what a person will notice in their everyday use of the app. Leave out fixes for rare cases, small visual tweaks and anything that needs a second sentence to make sense. When nothing clears that bar, the summary line alone is the notes.
- **A new `X.Y.0` stable** gets the full notes below, grouped by product area, with a person reading them before it is published.
- Fewer, plainer lines read as care; a long list of small fixes reads as filler.

## Filtering

Commits are scope-prefixed. Current commits use `scope: description`; older commits may use the conventional form `feat(scope):` / `fix(scope):` / `revert(scope):`, and a few are bare `Revert "..."`. Parse legacy commits by their inner scope; the `feat`/`fix`/`revert` wrapper does not change what to keep or drop. Multi-scope prefixes like `studio,workspace:` are common.

Drop anything a user never sees:

- **Drop by scope**: `dx:`, `docs:`, `cspell:`, `spelling:`, `lint:`, `knip:`, `pnpm:`, `deps:`, `dependencies:`, `eslint-config:`, `skills:`, `release:` / `release(...)`, `ci:`, `evals:`, `studio-drive:`, dependency bumps, formatter/lint migrations, and dev-only or debug-only work (dev hot-reload behavior, debug launchers, RPC consoles, developer-mode pages).
- **Keep by scope**: `studio:`, `workspace:`, `agent-browser:`, `browser:`, `tabs:`, `task:` / `tasks:`, `session:`, `image-gen:`, `ai-gateway:`, `orchestrator:`, `topics:`, `files:`, `apps:`, `shim:`, and `registry` updates (bundled skills/content; opaque subjects like "update to latest" need inspection to describe).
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

A beta:

```markdown
Find in a chat, and undo what a chat changed.

## Chats

- Press Command-F to find words in the chat you have open.
- Undo puts back the files, projects and memories a chat changed.
```

A new `X.Y.0` stable:

```markdown
A maintenance and refinement release focused on the built-in browser, task handling, and image generation.

## Browser

- Each workspace now keeps its own browsing profile, so logins and cookies stay separate between workspaces.
- Type something that isn't a web address into the address bar and it falls back to a web search.
- New "View as" menu to preview a page at phone and tablet sizes.
- The browser now identifies itself as standard Chrome, so more sites load correctly.

## Tasks

- Branch a task from any point in a conversation instead of duplicating the whole thing.
- Finished tasks now show an unread indicator.
- File links in chat stay live and open the current file, rather than a stale snapshot.

## Image generation

- Requests now route to the best available model and respect the settings you provide.
- Generating an image no longer overwrites earlier ones by default.

## Fixes and polish

- Refreshed shadows and borders throughout the app; tidied the settings controls.
- Agents run longer on their own before pausing.
- Fixed a crash that could happen when quitting.
```
