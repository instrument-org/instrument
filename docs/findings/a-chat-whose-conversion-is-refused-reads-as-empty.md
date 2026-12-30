# A chat a 2.0 beta left in its database is not in the chat list

**Status:** accepted. Nothing is lost on disk, and 3.1.17 converts what it can.

The 2.0 betas kept a chat in a SQLite store, `.instrument/chats/<id>/chat.db`. The builds up to 3.1.17 turned each into records at launch, wrote them into a work folder, and moved them into place only once they read back as the database does. A chat they refused (`different`, `half-written`, `failed`, `unreadable`) kept its `chat.db` and gained no records, and was tried again every launch.

This build converts none. A folder with no logs is no chat (`chatSessionIn` in `record-folders.ts`), so the chat is not listed rather than listed and empty, nothing is written beside its database, and its id stays taken. The conversation is still whole in the file it was always in.

## What is already true

- The database was never deleted or moved for a refused chat, so the conversation is recoverable by hand, or by opening the workspace with 3.1.17 where the reason was a passing one (a locked file, a full disk).
- The acceptance run converted 392 real chats with no refusal, and the first real upgrade (396 chats, checked 2026-10-24) refused none either.
