# Mail quotes the text a script sets

**Status:** worked around in `MAIL_BODY` (`packages/workspace/src/lib/mac-apps/scripts.ts`), checked 2026-12-31 on macOS 27.0.1 with Mail 16.0 by reading the source of messages sent and received. Not checked on an earlier macOS. The threads a scripted message leaves behind are open.

## Symptom

An email `send_message` sent through Mail reached people as quoted text: behind a bar and in the quote color in Mail on iPhone, and with `> ` before every line in its plain-text part. A reply came the same way and without the original under it.

## Cause

Mail wraps whatever a script puts in an outgoing message's `content` in `<div class="Apple-Mail-URLShareWrapperClass"><blockquote type="cite">`. Its inline style hides the bar in Mail on the Mac, which is why it goes unnoticed there. Other projects report the same ([apple-mail-mcp #88](https://github.com/patrickfreyer/apple-mail-mcp/issues/88), and [another of that name](https://github.com/sweetrb/apple-mail-mcp), which cites Apple's FB11734014).

In a reply, `content` reads as empty while the original is there, so setting it replaces the original.

## What each way of putting text in does

| Way | Result |
| --- | --- |
| `content` given to `make new outgoing message` | quoted |
| `make new paragraph` or `make new word` in `content` | quoted |
| `html content` | does nothing, by Mail's own dictionary |
| Mail's `mailto` command | clean, but reported not to be a message a script can send, and takes no attachment |
| `message signature` set to a signature made for it | clean |

A signature's text goes in as ordinary text. `<`, `&`, quotes, tabs, runs of spaces, accents, emoji and 1,500 lines came through whole. In a reply it lands above the original, which Mail quotes as it does for a person. The message keeps the text when the signature is deleted and when the sender changes.

## What it needs

- **Attachments first.** Changing `content` once the signature is deleted, by an attachment or by setting it, takes the text out with no error. So the text goes in last.
- **An attachment is above the text**, in an empty quotation of its own. No place a script can give it puts it below.
- **The signature is made and deleted per message**, since it would otherwise stay in the person's list and sync to their other Macs.

## Open: a scripted message leaves a thread waiting in Mail

Each message a script makes leaves about one thread waiting for good inside Mail (`ComposeBackEnd_Scripting._workQueue`), whichever way its text was set. After 44 in one run of Mail, every script to it timed out (-1712), reads included, and Mail hung when told to quit. A chat that sends to a long list one message at a time can reach that. Not tried: whether closing a message's window or its draft lets the thread go.
