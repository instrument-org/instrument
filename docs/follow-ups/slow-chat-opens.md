# What a chat waits on when a person can't switch to it

**Status:** open · **Check after:** 2027-01-16, or the next report of a chat that would not open from a build that logs the line · **Last checked:** never

## What we're waiting to learn

Why a person sometimes can't switch chats while the app goes on working. Two reports said so within three hours. The first had main process stalls beside it, from reading long chats, and those are fixed. The second had none: no main thread stall in the 40 minutes before it, and the window's own lines ([slow-frames](slow-frames.md)) come minutes after what they describe, so nothing covered the moment.

## The signal

`Slow chat open: <outcome> after=…ms by=<event> waiting=<step> (press=…ms mount=…ms session=…ms details=…ms turns=…ms draw=…ms)`, scope `frames`, from `apps/studio/src/client/lib/slow-chat-opens.ts`. It is written as it happens, for a chat that took a second or longer. It never names the chat.

- The outcome is `shown` once the chat's turns are on screen, `left` when another tab took its place before that, and `still` for one not up after ten seconds, which a `shown` or `left` line follows if it ends.
- `press` runs from the press or key to the window's tabs having the chat up, so it is the window too busy to hear of it. It is there only when an input came just before (`by`).
- `mount` is until the chat's screen was first drawn. A chat whose reads the window already held draws whole in this part.
- `session`, `details` (its settings) and `turns` are each until that read came back, from the workspace's host process. Beside a stall of the host's thread at the same time they are the stall; without one, look at what the read itself waits for.
- `draw` is from the turns arriving to the frame with them.
- `waiting` is what a chat not shown had yet to get. A read that failed, or a chat not yet downloaded from the other computer, waits there too.

The chat the window starts on is not timed, nor one that comes up while the window is hidden.

## Where to look

The installed app's main log, and problem reports, which carry its last lines.

## What each answer means

- **A report of a stuck chat with no line near it:** the press never changed the window's tabs, or the window was still frozen as the report was sent. Look for a slow interaction or a renderer hang, then at what could have taken the press.
- **Mostly `press` or `mount`, or `draw`:** the window is busy. Read the slow frames line for the same minutes.
- **Mostly `details` or `turns`:** the read is slow. Match it to the host's stall and delay lines.
- **`left` or `still` with no stall:** a read that never answers. That is a bug of its own, and `waiting` names the read.
- **Weeks of use with few lines:** opening chats is fine. Close this and keep the line for reports.
