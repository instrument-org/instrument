# One browser tool for agents' page checks

Status: open. Paused before any work: nothing installed or changed yet. Pick it up when there is time to test it.

## Problem

Studio already standardizes on agent-browser for the in-app agent browser ([`agent-browser.ts`](../../packages/workspace/src/lib/shell-commands/agent-browser.ts), pinned at `^0.45.0` in [`apps/studio/package.json`](../../apps/studio/package.json)). The page-checking skills Instrument ships (instrument-page, wireframe, pdf, docx, powerpoint) also call `agent-browser` for layout probes and printing.

On a dev machine, though, neither agent-browser nor chrome-devtools is on the PATH. An agent running one of those skills outside this repo finds no browser tool, so it skips the layout probe and reports the page as unchecked. Inside this repo it can borrow the copy in `node_modules`.

Agents' personal setups also still reach for the Chrome DevTools CLI to drive pages. That's slower and far more verbose than agent-browser for the same job.

## Measurements

Same task for each tool, run cold 4 times on the same Chrome for Testing build: open a local HTML page, snapshot it, click a link, read `location.hash`, run the instrument-page layout probe, then close.

| Tool | Wall time, median | Output an agent reads | Per command after open |
| --- | --- | --- | --- |
| agent-browser 0.45 (`snapshot -i`) | 5.9 s | ~1.9k tokens | 5–57 ms |
| chrome-devtools CLI 1.7 | 8.5 s | ~8.6k tokens | 410–460 ms |
| playwright-cli 0.1.25 (`--raw`) | 8.4 s | ~9.3k tokens | 640–880 ms |
| raw CDP (page-check's `chrome.mjs`) | 5.6 s | minimal | n/a |

Across five pages, `snapshot -i` output was 67–99% smaller than the other tools' snapshots, but it leaves out text. A full agent-browser snapshot is about the size of Playwright's. Memory is about the same for every tool, since Chrome dominates it.

## Plan

1. Install `agent-browser@0.45.0` globally on dev machines, matching Studio's pin. Then point `AGENT_BROWSER_EXECUTABLE_PATH` at an installed Chrome for Testing, or run `agent-browser install`.
2. Make agent-browser the default for driving pages in agents' setups, and keep the Chrome DevTools CLI only for performance traces, Lighthouse and heap snapshots, as [`studio-chrome-devtools`](../../.agents/skills/studio-chrome-devtools/SKILL.md) already does here.
3. Re-run a page check from outside the repo, and confirm the layout probe runs instead of reporting the page as unchecked.

## Not changing

- [`studio-drive.mjs`](../../.agents/skills/studio-chrome-devtools/scripts/studio-drive.mjs) stays on raw CDP for driving the app. It holds one connection, matches elements by role and name, reaches webview guests and native menus, and takes its port from the checkout. agent-browser can attach to the app over `--remote-debugging-port`, but it would lose those.
- The page-check `chrome.mjs` stays: it's the fastest and needs no daemon.
- Playwright and vitest browser tests are test frameworks, not agent tools, so they're out of scope.

## Noticed along the way

The running app's root clickable element gets a block of CSS as its accessible name (it starts `:root { --fs-file-icon-…`). That's worth a finding of its own if it still holds.
