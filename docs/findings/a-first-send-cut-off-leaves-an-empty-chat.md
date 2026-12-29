# A first send cut off while its files copy leaves an empty chat

**Status:** open, low impact, seen in all seven tries in the running app, recorded 2026-12-29. Nothing is lost.

The first message of a chat makes the chat, then waits for the draft's files to be copied before the message is written ([drafts.md](../architecture/drafts.md)). Closing the window or quitting while a large file is copying gives the draft back, words and files (`settleSends` in [`settle-sent-drafts.ts`](../../apps/studio/src/electron-main/drafts/settle-sent-drafts.ts)), and leaves the chat, which the list shows as "Untitled chat". Sending the draft again makes another chat. The person can delete the empty one.

## What we tried

Main asked the workspace to delete the chat as it gave the draft back, for a window that closed: only with one log of this computer's with nothing past its header, no setting but the project, nothing else in its folders, no other draft for it and no tab on it. It left no empty chat in seven tries and kept all seven whose message was written. It was left out because it deletes a chat with no Undo, on nobody's press, to save one press in a rare case, and a mistake in any of those checks would cost a real chat. It also does nothing after a quit, since the next launch opens a tab on the chat.

## What would fix it

Make the chat only once the files are copied and its message is about to be written, so there is never an empty one to take away. The window needs the chat's id before then, to open its tab, and the files need a folder to be copied into, so both would have to go by the draft until the chat is made.
