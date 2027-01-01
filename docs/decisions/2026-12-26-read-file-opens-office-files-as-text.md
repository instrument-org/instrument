# `read_file` opens Word, PowerPoint and Excel files as text

**Context.** `read_file` refused .docx, .pptx and .xlsx, so an agent loaded a skill and wrote Python for every question about one. That took about five calls, and the usual Python (`doc.paragraphs`, `pandas.read_excel`) passes over text boxes, tracked changes, comments, cell colors and hidden rows without a word. On an invented notice whose new date was in a text box, four agents of four gave the old date.

**Decision.** `read_file` reads these files itself (`src/lib/office-text/`) and gives every model one text:

- Word: headings, numbering as Word shows it, tables, tracked changes with who made them, comments beside the words they are on, struck and highlighted words, text boxes, footnotes, headers and footers.
- PowerPoint: each slide's words, tables, the figures behind its charts, speaker notes, comments, and which slides and shapes are hidden.
- Excel: each sheet's cells as the sheet shows them, then what the grid cannot say, in a few lines: formulas grouped where they are filled down, colors, hidden rows, columns and sheets, merges, comments.

The first lines say what the whole file has and what it has none of, what text cannot show (pictures, lines between shapes), and the command that shows it. LibreOffice is never started by a read.

**What does not fit is said, with a way to it.** A read gives at most 60,000 characters, as a PDF's does, and less where the chat is nearly full (`room-for-read.ts`). A document stops at a line and a deck at a slide. A workbook shows the start of every sheet instead of all of the first, since which sheets there are and what their columns hold is what an agent needs to go on. Each gap is named where it falls ("Not here: rows 363-2601") with the `offset` that reads on, and a cut workbook says to take no total from what is shown and to work it out in `python`. Lists of cells stop at 80 places and say how many more there are.

**Older formats** (.doc, .xls, .ppt, OpenDocument, RTF) are not converted unasked: the answer is the `office convert` command to run, the path to read after it, and, where LibreOffice is not on the computer, the size of its first download.

**Why.** Claude Haiku 5.5 answered 14 kinds of question about invented files. With skills and Python, 37 of 41 runs were right, at 229,000 tokens and 4.8 calls a run. As built, 42 of 42 were, at 138,000 tokens and 2.4 calls, and most questions text can answer took one call. The rest go to `python` for totals over a cut sheet, or to a command the read names. Naming the exact path to read after each command matters: told only to convert "into the current folder", agents picked a folder and then guessed its path wrong.

**Rejected.**

- Pictures of the pages beside the text, as a PDF gets: they need LibreOffice, a download of over 100 MB and seconds per file, and text alone answered every question of the comparison. A file whose answer is in a picture names the command that shows it.
- Notes on why a color is there: the text says which cells have which color, and the agent reads the sheet's own legend.

**Limits.** Files are read in a worker, since a workbook of 500,000 rows takes several seconds. A part that unpacks past 256 MB is left out by name and the rest shown, and a read that takes over 30 seconds is given up on. A locked file is refused with how to unlock a copy. Colors a rule gives when the sheet is shown are not worked out: their ranges are listed.
