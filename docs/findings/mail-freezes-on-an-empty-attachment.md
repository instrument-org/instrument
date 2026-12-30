# Mail freezes on the text of a message with an empty attachment

**Status:** open, seen 2026-12-29 on macOS 27.3 against a test IMAP server.

Asking Mail through its scripting for the `content` of a message that has an attachment of 0 bytes never returns when the message is in an IMAP account. Mail's main thread waits in `-[MCMessage(ScriptingSupport) content]` for the attachment's data, which it has fetched and has nothing to show for, so Mail answers no other event and its window stops too, until it is force quit. `read_message` asks for `content` (`MAIL_SCRIPTS.read` in [`scripts.ts`](../../packages/workspace/src/lib/mac-apps/scripts.ts)), so one such message freezes the person's Mail. The same message in a mailbox on this Mac alone reads fine, and so does one whose attachment isn't downloaded, online or offline.

`save` for the same attachment never returns either, though Mail goes on with other events, so `export_attachments` gives it a minute and then says it is empty.

Not fixed, because how often mail has one is unknown, and `file size` answering 0 may not always mean empty (a server that doesn't say an attachment's size), so refusing to read on it could turn away messages that read today. What might resolve it: reading the text out of `source` for a message with an attachment of size 0 that isn't downloaded: asked for that message's `source` first, Mail went on answering.
