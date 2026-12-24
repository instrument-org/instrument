---
name: pixquare
description: "Read and write Pixquare .px pixel-art files (the iPad app). Use when a task opens, makes or changes a .px file."
---

# Pixquare

The format is published at https://docs.pixquare.art/pixquare-file/binary-specs. What the spec leaves out:

- Little-endian. Every record is a fixed header whose first field is the content's size; skip a record by `header + size`, and treat fields past the end of a record's content as their defaults (older files stop early).
- Pixel data starts `78 9c` and has no Adler-32 trailer, so a zlib reader fails. Drop the first 2 bytes and inflate raw deflate (`zlib.decompressobj(-15)`, `DecompressionStream("deflate-raw")`). Write the same way: `zlib.compress(pixels)[:-4]`.
- Colors are R, G, B, A with premultiplied alpha. Every cel covers the whole canvas.
- Frame opacity 2.0 means "the layer's opacity". Tilemap cells are u16 tile indexes, 0xFFFF empty.

## Viewer

`viewer/` is a viewer for the app's file tab: `viewer.json` names it, the extensions it opens, its `icon` (an SVG or PNG beside it, which those files wear in the app) and `"edits": true`, and `index.html` is the whole viewer, self-contained. It reads the file through `instrument.file()`, draws, then calls `instrument.ready()`; `instrument.on("file", …)` hears a new version, `instrument.mode` is `"tab"` or `"thumbnail"`. It has no network and no other file. The person turns it on; an agent cannot.

Where it can save (`instrument.canSave`), it edits from the start, with no mode to enter: pencil and eraser draw on one layer's cel at a time, Undo and Redo are in the bar, and each change saves quietly once the stroke settles (⌘S saves at once) with `instrument.save(bytes, file)`, `file` the version the edit started from; the app refuses the save when the file changed since (the error's `reason` is `"changed"`) and keeps what it replaces. A save rewrites only the frame contents drawn on, and the header's size: every other byte stays the file's own. `check-px.mjs <file> [<changed>]` reads a file apart from the viewer and lists which records changed; `round-trip.mjs` runs the viewer's writer through it.
