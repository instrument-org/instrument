# Agent-browser's `--observe` waits out a cross-site frame in the app's tabs

**Status:** fixed in the CDP bridge, found 2026-12-16 against agent-browser 0.45.1, the release that added `--observe`. The upstream half (below) is filed as vercel-labs/agent-browser#2996 and shows in its own headless Chrome.

## Symptom

In an app tab, a page-changing command with `--observe` on a page that embeds a cross-site iframe waited the whole network budget and reported the frame's document as still loading, though it finished:

```text
$ agent-browser open http://localhost:<port>/outer.html --observe
✓
  http://localhost:<port>/outer.html
observation r3 full
network: waited 1500ms for 2 request(s)
network: still loading GET 127.0.0.1:<port>/inner.html
- Iframe [ref=e4]
```

The same page with the iframe on the same site settled in about 100 ms. `back --observe` onto the page did the same, and so did `wait --load networkidle` after a cross-site frame was added: it ran to the wrapper's 5 s cap and said the network never went quiet (about 0.6 s for a same-site frame).

## Cause

Two things, both needed for the symptom in the app:

- **Chromium reports a frame's document on two sessions.** A frame in a process of its own is navigated from the frame it is in, so `Network.requestWillBeSent` and `Network.responseReceived` for its document come on the outer frame's session (the page's), and `Network.loadingFinished` comes on the frame's own session once the document commits there. agent-browser keys both trackers by session: `--observe`'s settle (`SettleTracker` in `cli/src/native/observe.rs`) by `(session, requestId)`, and `poll_network_idle` (`cli/src/native/browser.rs`) listens to the page's session alone. So the request never finishes for either. Upstream's own headless Chrome shows the same 1.5 s `still loading` on the same pages (rechecked 2026-12-16 on 0.45.1); its `wait --load networkidle` after adding a cross-site frame finished in 1.2 s in that rerun, so whether `poll_network_idle` misses the finish there too is unconfirmed.
- **In the app the frame's finish was never sent at all.** The bridge attaches frames running (`waitForDebuggerOnStart: false`), and agent-browser switches on `Network` on a frame's session only after hearing of it, by which time a small document has already finished. Logging the bridge's events showed `requestWillBeSent` and `responseReceived` for `inner.html` on the page's session, `Target.attachedToTarget`, then nothing for that request on any session. Switching the frame's `Network` on as it attaches made its `loadingFinished` arrive on the frame's session about 50 ms later, but `--observe` still waited 1.5 s, for the first reason.

Pausing frames at their start instead (`waitForDebuggerOnStart: true`, main sending `Network.enable` then `Runtime.runIfWaitingForDebugger` on each as it attached) was tried once: the frame stayed held, and `open`, `back` and `forward` onto the page took 67 s together. It was not chased further, since a frame the person is looking at must never wait on the debugger, so frames stay attached running.

## Fix

Main switches on a frame's network events in the debugger's message handler as the frame attaches (`enableFrameNetwork` in `apps/studio/src/electron-main/browser-view/keyboard-without-focus.ts`), and the bridge sends a frame's `loadingFinished` or `loadingFailed` for a document request its outer session still has open on that outer session too (`createDocumentHandoff` in `packages/workspace/src/logic/server/routes/cdp-bridge.ts`). After it, the cross-site page reads `network: waited 101ms for 2 request(s)` with `open`, `back` and `forward`, and `wait --load networkidle` after adding a cross-site frame returns in about 0.9 s.

## Next

The upstream fix is to match a finish to a request by id across the page's own frame sessions in both trackers. Once agent-browser does, the bridge's handoff can go; main's early `Network.enable` stays, since the frame's finish is otherwise never sent in the app.

## Reproduce

Two files served on one port, the outer page loaded by `localhost` and its iframe by `127.0.0.1`, then in a chat: `scripts/studio-drive bash 'agent-browser open http://localhost:<port>/outer.html --observe' --chat <chat-id>`. The agent's own `--observe` is dropped by the wrapper, so a run that checks it needs the wrapper's strip turned off.
