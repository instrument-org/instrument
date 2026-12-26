# Every model reads a PDF as its text and a picture of each page

**Context.** `read_file` showed a PDF only to a model marked as taking files, and sent it the file. No Claude account or Grok model was marked so, and their chats turned PDFs into text or images with other commands. Where a provider does take the file, what the model gets of it is the provider's choice: Anthropic adds each page's text and picture, a Claude account's Claude Code saves the file to disk and hands over a path, and Grok's SDK package drops a PDF from a tool result without an error. The same file then reads differently from one model to the next, and a chat that changes model changes what it knows.

**Decision.** `read_file` reads the PDF itself, with PDFium, and gives every model the same thing: each page's text under its number, followed by a picture of the page for a model that sees images. It shows up to 20 pages at once. `pages` takes lists and ranges (`3,5,8-10`), and `region` magnifies part of one page. Past 20 pages it gives as much text as fits and says plainly which pages have no picture, or nothing, here. A model that sees no images gets the text and is told what that leaves out.

A read takes no more than the chat has room for before it would clear old results (`room-for-read.ts`): text first, then pictures from the first page on. The record keeps the text as any text file's and the pictures beside it, so an older build shows the text.

Page text leaves out link addresses, and so does a picture, so each page's links are listed under its text. That is the only thing noted about a page.

**Why.** Five ways of giving a PDF to an agent answered the same questions about invented and public documents (charts, scans, tables, form boxes, crossed-out rows, long reports) on Claude Haiku 5.5. Pictures of every page answered every one. Pictures only of the pages a check picked answered 12 of 19: a row crossed out with an X looked plain to the check, and the agent repeated it as if it were on. Text and pictures together, in one read of up to 20 pages, took 116,000 tokens a run, against 205,000 for pictures alone at 10 pages a read. As built, this answered 48 of 48 runs, with 1.6 tool calls each.

**Rejected.**

- Sending the file to models that take one: it depends on the provider and says nothing about which pages the model saw.
- Text first, with pictures only of pages that look like they need one: what decides it (few words, many lines drawn, an image on the page) missed pages, and an agent told that a page was plain did not look.
- Notes on color, crossing-out, highlights and charts found in the file: the pictures show them.
- Reading only through `darkline`: it takes several calls, and an agent rarely looked at a page it had the text of.

**Limits.** A locked PDF is refused with how to unlock a copy. One PDFium cannot open is refused as damaged. A page that takes over five seconds is given up on and named, and the others are still shown.
