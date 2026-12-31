# Filling in and signing a PDF in its tab

Status: done.

Let a person fill in a PDF's form and sign it in the viewer that shows it, and save it so other PDF apps read what they wrote. Before this a form could only be looked at, and the way to finish one was another app.

Related: [the engine decision](../decisions/2026-07-31-pdfium-is-the-pdf-engine.md) (why PDFium, and the library's third version), [document-viewers.md](document-viewers.md), [spreadsheet-editing.md](spreadsheet-editing.md) (the other format edited in place).

## Saved only on Save

The app's other editors save as the person types. A PDF is saved when they press Save: a form is often opened to look at or try, and is often the only copy of something someone else made. Save shows in the toolbar only while there are edits, with Save a Copy and Discard Changes beside it.

Leaving asks only where the edits could not be kept, as every editor's close does. The edited file is kept in the workspace's machine folder (`unsaved-edits/`, [`unsaved-edits.ts`](../../apps/studio/src/electron-main/lib/unsaved-edits.ts)) shortly after each edit and as the tab, the window or the app goes, and the file opens with those edits the next time. It is kept whole, not as the changes alone, so it outlasts the original being changed or deleted. A file renamed or moved while it was closed is matched by its bytes.

What each case comes to:

| Case | What happens |
| --- | --- |
| The file is written by something else while it has edits | The edits stay on screen, and Save writes nothing. A toast offers to save a copy. |
| The same, with no edits | The new version is shown, as in every viewer. |
| Discard Changes | The file on disk is shown, and the toast's Undo brings the edits back. |
| Print, and Save a Copy in the file's menu | They use what is on screen. |
| Add to chat, sharing, and the agent | They read the file on disk, without the edits. |

A save adds the changes to the end of the file and leaves what was there as it was, so a signature with a certificate made before it stays valid, and a locked file stays locked with its password.

## Signing

A signature is a picture, drawn or typed, with no certificate behind it. It goes in the form's signature field when that is what was pressed, and otherwise where the page is clicked, where it can be moved, resized and deleted. The last one is there to use again until the app quits. It is not stored, since a signature on disk is worth stealing.

## What a file's own scripts can do

A form's scripts add up totals and check dates in the library's sandbox. What a file asks for as it opens or as a page turns (an alert, a jump to another page, printing) is not run. An address a script or a button opens goes through the same press a link does.

## Read only

- A PDF shown at a glance: Quick Look, the preview beside a list in Files, a card in a chat, a past version.
- A PDF whose author doesn't allow its form to be filled in, or marks to be added. Each is refused separately.
- An `.ai` file. Its PDF is a picture of the artwork beside it in the file, which a save would leave behind.

## Left out

- **Highlights, notes and drawing.** The library has them; the comments a file came with are shown and can't be changed.
- **XFA forms**, which PDFium does not draw. They show the page they carry for apps that can't read them.
- **Signing with a certificate.**
