# Mail freezes on the text of a message with an empty attachment

**Status:** fixed for `read_message`, checked 2026-12-29 on macOS 27.3 against a test IMAP server.

Asking Mail through its scripting for the `content` of a message that has an attachment of 0 bytes never returns when the message is in an IMAP account. Mail's main thread waits in `-[MCMessage(ScriptingSupport) content]` for the attachment's data, which it has fetched and has nothing to show for, so Mail answers no other event and its window stops too, until it is force quit. The same message in a mailbox on this Mac alone reads fine, and so does one whose attachment isn't downloaded, online or offline.

`read_message` (`MAIL_SCRIPTS.read` in [`scripts.ts`](../../packages/workspace/src/lib/mac-apps/scripts.ts)) never asks for the `content` of a message with an attachment of size 0 that isn't downloaded. It asks for the `source`, which Mail answers and goes on working, and takes the text out of it ([`mail-source.ts`](../../packages/workspace/src/lib/mac-apps/mail-source.ts)). Any other message is read by its `content`. A size of 0 may not always mean empty (a server that doesn't say an attachment's size), and such a message still reads.

- Asking for `source` first does not make `content` safe: Mail froze on the `content` asked for right after it.
- Mail gives a source a character for each byte, so 8-bit text has to be put back together in its charset.
- Offline, the source of a message Mail hasn't downloaded is its headers alone. `read_message` then says the text isn't downloaded, since an empty text would read as an empty message.

`reply_message` on such a message opens its reply, and Mail goes on answering.

`save` for the same attachment never returns either, though Mail goes on with other events, so `export_attachments` gives it a minute and then says it is empty.
