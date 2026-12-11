# A draft names another computer's file by its path

**Status:** open, low impact, checked 2026-12-11. Left for a review of how the app works across a person's computers.

A draft's `context` writes a file or folder in the workspace as `workspace:/<place>`, which every computer reads under its own workspace, and anything else at its absolute path on the computer that added it (`contextLineOf` in `packages/workspace/src/lib/drafts/context-line.ts`). Drafts sync, but a file outside the workspace does not, and the line says nothing about which computer added it. Another computer reads the path as its own (`contextEntryOf`, then `draftOf` in `apps/studio/src/electron-main/drafts/draft-record.ts`).

Two things follow when a draft started on one computer is opened on another:

- **The file is not there.** The composer shows a chip with no file behind it, and sending refuses the file and keeps the draft ([drafts.md](../architecture/drafts.md)). Confusing, but nothing wrong goes out.
- **A different file is there at the same path.** Two Macs with the same user name both have `/Users/sam/Downloads/quote.pdf`, say. The composer attaches this computer's file, shown by its name and size, and sending it sends and grants that one.

A send another device asks for (the phone's) is not affected: it refuses any place outside the workspace (`asked-draft-carries.ts`).

## What was weighed

- **Read the path through the other computers' folders** (`addressOnThisComputer` in `packages/workspace/src/lib/records/device-places.ts`, which bookmarks and other computers' tab groups use). It maps another computer's home onto this one's, which turns the second case into the rule for everything not synced. Right for opening a bookmark, wrong for a file that gets sent.
- **A home-relative line (`~/Downloads/quote.pdf`).** The same problem, written into the file.
- **Copy a file from outside the workspace into the draft's folder when it is added**, so it syncs with the draft as a paste does. The agent would then work on a copy instead of the person's file, and a folder is too heavy to copy: a change to what adding means, not to how a path is written.
- **Record the computer that added each such line** (a field in `DRAFT.md`), so another computer shows the file as on that computer and never sends it. Closes both cases; a change to the draft's format, to be made with the rest of a multi-computer review.
