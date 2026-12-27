# Whether two agents work in one page at once

**Status:** open · **Check after:** 2027-01-26, once a build that logs the line has been out for two weeks · **Last checked:** never

## What we're waiting to learn

A chat's agent and its tasks each connect to the browser on their own, and each connection attaches to every tab the chat's agents opened. What a connection leaves on a page (a slowed network, an emulated place, an intercepted request) is put back when that connection ends, and the folders a page may open files from are those the last connection to attach said. Neither accounts for another agent still being there. Nobody knows whether two agents ever work in one page at once, or only stand attached to it, so nothing is built for it.

## The signal

`[cdp] <N> sessions at tab <id>: <session>, <session>` in the app's log, from `packages/workspace/src/logic/server/routes/cdp-task-bridge.ts`: said when a second connection opens on a page another has open, and again when one of them first works in it. A session that has worked in the page since it attached is marked `(working)`.

- **Lines with at most one `(working)`:** the others only attached, which every connection does to the chat's tabs.
- **Lines with two or more `(working)`:** two agents used one page while both were connected. The same session twice is one agent's connection replaced before the old one ended.
- **No lines:** no page had two connections at once.

## Where to look

Diagnostic logs and problem reports from chats that ran browser tasks. Count the pages with two working sessions against the pages with any line.

## What each answer means

- **Two working sessions are seen:** read what those two agents were each doing, then decide what the first to leave puts back and whose folders the page follows.
- **Only attached:** putting back what a page was left with when the last connection leaves is enough.
- **None:** the same, and close this.

## Result

Not checked yet.
