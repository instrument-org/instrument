# Agent-browser's `--observe` waits out a cross-site frame in the app's tabs

**Status:** open, found 2026-12-16 against agent-browser 0.45.1, the release that added `--observe`.

## Symptom

In an app tab, a page-changing command with `--observe` on a page that embeds a cross-site iframe waits the whole network budget and reports the frame's document as still loading, though it finished:

```text
$ agent-browser open http://localhost:<port>/outer.html --observe
✓
  http://localhost:<port>/outer.html
observation r3 full
network: waited 1500ms for 2 request(s)
network: still loading GET 127.0.0.1:<port>/inner.html
- Iframe [ref=e4]
```

The same page with the iframe on the same site settles in about 100 ms (`network: waited 101ms for 2 request(s)`), and the cross-site page in agent-browser's own headless Chrome reports no network wait at all. `back --observe` onto the page does the same. Each such command costs the agent 1.5 s and a line saying the page is not done.

## What is known

- Only a cross-site iframe, which Chromium runs in a process of its own, shows it, so the frame's `Network.loadingFinished` most likely arrives on the frame's own session (`keyboard-without-focus.ts`'s `noteFrameSession` tracks those) while `--observe` counts the request from the page's session, or never reaches the CLI at all.
- Upstream's settle is best-effort and bounded, so nothing hangs: the command succeeds after the budget.
- The 0.45.1 core guide puts `--observe` in the agent's core loop, so pages with embedded widgets, ads or sign-in frames will hit it routinely.

## Reproduce

Two files served on one port, the outer page loaded by `localhost` and its iframe by `127.0.0.1`, then in a chat: `scripts/studio-drive bash 'agent-browser open http://localhost:<port>/outer.html --observe' --chat <chat-id>`.

## Next

Log the `Network.*` events the bridge delivers on each session during that command, and compare them with what agent-browser's observer (`cli/src/native/poppy.rs`) listens for.
