# Mail quotes the text a script sets

**Status:** worked around in `MAIL_BODY` and the compose and reply scripts (`packages/workspace/src/lib/mac-apps/scripts.ts`), checked 2026-12-31 on macOS 27.0.1 and 27.3 with Mail 16.0 by reading the source of messages sent and received. Not checked on an earlier macOS. A thread each message leaves waiting on 27.0.1 is open.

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

## A message made hidden keeps Mail from quitting

A message made with `visible:false`, or a reply made with `opening window false`, stays among Mail's `outgoing messages` after it is sent. Quitting Mail then took about 30 seconds on macOS 27.3 and never finished on 27.0.1, after one message, where Mail with nothing sent, or with one sent by hand, quit in a second or two. Closing or deleting the message afterward changes nothing, and showing it just before `send` does not either and lost the text of one with an attachment. Made with its window open from the start, it is gone once sent and Mail quits at once. Mail stays behind the app in front. A message that can't be sent then shows Mail's own alert over its window.

## Open: a thread left waiting on macOS 27.0.1

On 27.0.1 each message a script makes also leaves a thread waiting for good inside Mail (`ComposeBackEnd_Scripting._workQueue`), window open or not. After 44 in one run of Mail every script to it timed out (-1712), reads included. On 27.3 none was left waiting.
