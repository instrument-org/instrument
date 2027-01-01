# Adding to an Apple note rewrites all of it

Notes' scripting has no way to add to a note. `append_to_note` reads the note's `body` and sets it again with the new lines at the end (`NOTES_SCRIPTS.append`, [`scripts.ts`](../../packages/workspace/src/lib/mac-apps/scripts.ts)), so Notes takes every line as replaced. Tried on macOS 27.0.1 with a note shared through iCloud:

- **Sharing and text survive.** Seven adds, one after another, kept the note shared and every line in it.
- **An edit that has not synced is kept but moves.** A line was typed in the middle of the note on an iPad that was offline, the Mac added a line and synced, and the iPad came back online. The iPad's line arrived at the end, below the Mac's, with a second copy of the line it was typed beside. Nothing was lost. The iPad was on the same account; a second person's edit was not tried.
- **The title loses its style.** A body read as `<h1>` is stored as bold 24 px text when it is written back.
- **One failed conversion leaves a note unreadable.** On a very busy Mac, Notes lost its HTML converter in the middle of an add (`Error reaching HTML converter service`, then `Couldn't convert the attributed string within the timeout window`). The note was unchanged, but each read of its `body` then failed with -10000 until Notes was reopened, while `plaintext` and other notes read as usual. Seen once.

Left as it is: the reordering needs someone to edit the same note, unsynced, as a chat adds to it, and costs a line moved and a line doubled. Shortcuts' own Append to Note action may not rewrite the note, which was not tried; it runs only from a shortcut the person has added.
