# Copying files, pictures and large attachments

Reviewed: `28b2bf486f..d5fc024611`

Two readers who had not seen the work read its nine commits in this range: `14d93924ff`, `5d5f024027`, `3ed1190b97`, `1363f55301`, `76e3441f50`, `80f81b785c`, `d0b7bd695e`, `615b111346` and `d5fc024611`. One read how a file only lent to the app is copied into a draft and sent (A to G), the other how pictures are read and files are copied to the clipboard (H to M). N came from checking I, and O from running the app. Each fix has a test that fails on the code reviewed.

## Findings

### A. A file still being copied was known only to the box it was dropped on

- Status: fixed `19702dafd7`
- Where: [draft-staging.ts:98](/apps/studio/src/client/components/draft-staging.ts#L98), [drafts.ts:510](/apps/studio/src/shared/drafts.ts#L510)
- What: Closing the tab during the copy threw the draft away. Leaving the chat or the new tab and coming back showed no file, and the message then went without it.
- Note: quitting the app during a copy still loses the file, which `docs/architecture/drafts.md` says.

### B. A second message overtook one waiting for its file

- Status: fixed `8422f9d0b6`
- Where: [chat.tsx:2015](/apps/studio/src/client/components/task/chat.tsx#L2015)
- What: With a large file still being copied, a message sent after it reached the chat first and was answered first.
- Note: an edit takes its place when its own file is copied, not when Send is pressed, so a reply sent in between goes first and the edit then replaces it.

### C. Closing the window dropped a message waiting for its file

- Status: fixed `7034aa2bbe`
- Where: [serve-drafts.ts:462](/apps/studio/src/electron-main/drafts/serve-drafts.ts#L462)
- What: The message went with the page while its draft stayed marked as being sent, so it was in no box and no list until the next launch.
- Note: a window closed in the instant its message is on its way to the host has no test.

### D. The time a send is given to arrive counted the time its file took to copy

- Status: fixed `b371be38a8`
- Where: [follow-sent-drafts.ts:9](/apps/studio/src/electron-main/drafts/follow-sent-drafts.ts#L9)
- What: When the link to the workspace opened again during a copy longer than a minute, the draft was given back while its message was still to go, so both could be sent.

### E. A canceled edit was sent once its file was copied

- Status: fixed `7607090120`
- Where: [edit-message-box.tsx:150](/apps/studio/src/client/components/transcript/edit-message-box.tsx#L150)
- What: The wait outlived the edit box, so an edit left or canceled meanwhile still replaced the message and everything after it.

### F. A file with a very long name was refused

- Status: fixed `f0920cbef7`
- Where: [draft-folder.ts:320](/packages/workspace/src/lib/drafts/draft-folder.ts#L320)
- What: The temporary name added about 12 bytes to the file's own, which passed the 255 a disk allows.
- Note: a second file with the same 255-byte name is still expected to fail, since the draft adds a number to it.

### G. A file whose name reads as the system's was shown and never sent

- Status: fixed `7edfe7ff62`
- Where: [draft-folder.ts:427](/packages/workspace/src/lib/drafts/draft-folder.ts#L427), [send-from-folder.ts:45](/packages/workspace/src/lib/drafts/send-from-folder.ts#L45)
- What: A lent `.env`, `take.part` or `scan.tmp` had a chip in the box, and the send passed over it. A lent `DRAFT.md` was read as a second draft.

### H. A picture whose reading was cut short was remembered as having no preview

- Status: fixed `b9411e5984`
- Where: [render-image.ts:314](/packages/workspace/src/lib/render-image.ts#L314)
- What: A timeout or a picture over the size limit answered "failed", which callers keep, where it says nothing about the picture.

### I. Some TIFFs were shown and copied as a black picture

- Status: fixed `19d9f92a55`
- Where: [picture-as-png.ts:38](/packages/workspace/src/lib/picture-as-png.ts#L38)
- What: ffmpeg answers for a TIFF compressed as a JPEG or stored in tiles with a black picture and no error.
- Note: such a file shows the broken-picture mark in a reply's picture card.

### J. A transparent HEIC or AVIF was opaque

- Status: fixed `c2ff2343a2`
- Where: [picture-as-png.ts:38](/packages/workspace/src/lib/picture-as-png.ts#L38)
- What: Its transparency is a second picture in the file, which was left out, so a cutout opened on black.
- Note: the picture the agent is shown (`renderImage`) still leaves it out, and one whose colors are premultiplied may look dark at soft edges.

### K. Copy downloaded a picture kept only in iCloud

- Status: fixed `7dbc082200`
- Where: [copy-files.ts:98](/apps/studio/src/electron-main/lib/copy-files.ts#L98)
- What: Its first bytes were read before asking whether the file was on this computer, and that read holds one of main's file threads until iCloud answers.

### L. An older version of a dotfile could not be copied

- Status: fixed `f96c141d3c`
- Where: [files.ts:605](/apps/studio/src/electron-main/rpc/routes/files.ts#L605)
- What: The name was held to the rule for names typed in Files, which refuses a leading dot.

### M. Copying a second older version deleted the first

- Status: fixed `c084d664b7`
- Where: [files.ts:633](/apps/studio/src/electron-main/rpc/routes/files.ts#L633)
- What: Both used one temporary folder, emptied by each copy, so a paste still reading the first, or a chat that had its path, lost the file or got the other version.

### N. The agent was shown the same TIFFs as a black page

- Status: fixed `e405c085ad`
- Where: [render-image.ts:152](/packages/workspace/src/lib/render-image.ts#L152)
- What: The fix for I covered the viewer, thumbnails and the clipboard, and left the agent's own read passing the black picture to the model.

### O. Sending a large file copied it again, with the message box shut

- Status: fixed `68b2c677d7`
- Where: [write-uploaded-attachments.ts:99](/packages/workspace/src/lib/write-uploaded-attachments.ts#L99)
- What: A send copies each file in the draft's folder into the chat's attachments, and on macOS that wrote every byte. With 16 GB attached the box was locked for 45 seconds.
- Note: from another disk to the draft's folder is still a full copy, which the box stays open for.

## Not covered

- A to C and O were tried in the running app on macOS, C by loading the page again and not by closing the window. The other fixes were not, and none was tried by hand on Windows or Linux.
- No file was dragged out of Messages, Photos or Mail.
- No real scanner's TIFF, and no file kept only in iCloud, was tried.
