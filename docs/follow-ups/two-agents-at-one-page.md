# Whether two agents work in one page at once

**Status:** open · **Check after:** 2027-01-26, once a build that logs the line has been out for two weeks · **Last checked:** never

## What we're waiting to learn

A chat's agent and its tasks each connect to the browser on their own, and each connection attaches to every tab the chat's agents opened. What an agent leaves on a page (a slowed network, an emulated place, an intercepted request) is put back when its own connection ends, but for a setting another agent still attached has set too. That one stays at the value it was given last, which can be the one the agent that left gave it, and while both are there each has the other's settings on its page. Nobody knows whether two agents ever work in one page at once, or only stand attached to it, so nothing is built for two that want different values.

## The signal

`[cdp] <N> sessions at tab <id>: <session>, <session>` in the app's log, from `packages/workspace/src/logic/server/routes/cdp-task-bridge.ts`: said when a second connection opens on a page another has open, and again when one of them first works in it. A session that has worked in the page since it attached is marked `(working)`.

- **Lines with at most one `(working)`:** the others only attached, which every connection does to the chat's tabs.
- **Lines with two or more `(working)`:** two agents used one page while both were connected. The same session twice is one agent's connection replaced before the old one ended.
- **No lines:** no page had two connections at once.

## Where to look

Diagnostic logs and problem reports from chats that ran browser tasks. Count the pages with two working sessions against the pages with any line.

## What each answer means

- **Two working sessions are seen:** read what those two agents were each doing, then decide whether a setting both made goes back to the value of the one that stays.
- **Only attached:** putting back what each connection left as it ends is enough.
- **None:** the same, and close this.

## Result

Not checked yet.
