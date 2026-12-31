# How much of the agent's waiting after a browser action a page needs

**Status:** open · **Check after:** 2027-01-20, once a build that stores `pageLoads` has two weeks of browser chats · **Last checked:** never

## What we're waiting to learn

Some models put a fixed wait after nearly every `open` and `click` (`sleep 5`, `wait 3000`), though the next read of a page already waits for the requests the action started. The guide's sentence saying so changed this on some models and not on others. What the records did not say is when a page was ready, so the time slept could be counted and the time wasted could not. The question is how much of it is waste, and whether the pages it is spent on are ones the built-in wait misses.

## The signal

`pageLoads` on a `bash` result in a chat's records, one entry for each command that changed the page (`takePageLoads` in `packages/workspace/src/lib/page-requests.ts`): `after` is the command, `loadedMs` when the last request it started ended, `nextMs` when the agent next used the page, and `loading` how many requests were still in flight then. The agent is never told any of it.

- `nextMs` far past `loadedMs`, or a large `nextMs` with no `loadedMs`: a wait the requests did not need.
- `loading` at a large `nextMs`: a slow page, where waiting was right.

It counts only requests that start within three seconds of the action, and sees nothing of a change a page makes on a timer, so read a sample of the calls with the largest gap before calling one waste.

## Where to look

The chats of a computer where browser work is done every day, by model.

## What each answer means

- **Most of the time past `loadedMs` is waste on one model:** compare a line in the result saying so ("What `open` asked for had loaded 0.9 s after it") with none, on that model.
- **The waits fall mostly on pages with no `loadedMs` that did change later:** the built-in wait misses those pages, so look at what they do before telling the agent anything.
- **Little is wasted:** close this and leave the guide as it is.
