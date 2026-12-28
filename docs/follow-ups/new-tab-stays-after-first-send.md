# Whether a first send can leave its tab on New Tab

**Status:** open: not seen, over only six days that count · **Check after:** 2027-01-11, after three weeks on 3.1.7 or later · **Last checked:** 2026-12-24

## What we're waiting to learn

On a macOS test machine, a preview build's first message from a New Tab made the chat and the agent answered in it, but the tab kept showing New Tab until the chat was opened from the side panel. Eight tries in a development build (a clean workspace, ⌘T beside an open chat, a second window, sending at once after setup, a throttled renderer, a full first launch) never reproduced it. The send's last step, turning the tab into the chat (`turnTab` in `apps/studio/src/client/components/window/use-drafts.ts`), did nothing when the tab had no router and was not a screen tab, and said nothing. It now says so in the log, which is what this check reads. The commit that adds it is `studio: remove the empty chat a failed first send leaves and log a tab that can't turn`.

## The signal

- `Couldn’t turn the tab into the chat` (a curly apostrophe, so search for `turn the tab into the chat`) in the renderer lines of the main log, with the chat's address and `tab`: `gone` when the tab was no longer in the window, or the kind of tab it had become.

## Where to look

The main log of a build in daily use: `apps/studio/.logs/` in development, the rotating logs under the app's userData in a packaged build, and the logs attached to problem reports.

## What each answer means

- The line shows up with `tab: gone`: the tab was closed or replaced between the press and the chat being made. Find what replaced it (a setup step, a window restore) and have the send follow the tab or open the chat in a new one.
- The line shows up with another kind: the tab turned into something else in that moment; make `turnTab` handle that kind.
- A report of the symptom with no line: the tab was turned and something sent it back to New Tab afterwards; look at what navigates a tab right after a chat starts.
- Nothing by the check date and no reports: close this as not seen again.

## Result

No line in the log of one Mac in daily use, and no problem report whose title describes it. Only six days count: installed builds first wrote window warnings to their log in 3.1.7 (`526e0c9070`), so a log from an earlier one proves nothing. About 25 chats at most were started there in that time.
