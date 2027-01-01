# Many documents are searched by reading them, without an index

**Context.** `rg` reads plain text, so over a folder of PDF, Word, PowerPoint and Excel files it found almost nothing and said nothing about it: 1 of 13 files with a word in them, in a test folder of 300 documents. An agent that knew better wrote a Python script each time, and the usual script passes over comments on a hidden sheet and scans.

**Decision.** A `documents` command reads every document under the folders it is given and searches the text (`documents search`), or writes each one's text to a file for `rg` and scripts (`documents text --out`). The text is the one `read_file` gives, line for line, except that in Word and PowerPoint files what is said of a line's words (highlighting, comments, tracked changes) comes after them, so a phrase is found whatever starts or ends inside it. It is read in up to four worker threads. What was not looked inside (scans, locked, older formats, damaged, in the cloud) is named with what would read it. `rg` that went through a folder with documents says so and gives the command to run.

Nothing is stored between searches. A slow search says how to write the text out once and search that.

**Why.** Reading is fast enough: 300 documents took 1.5 seconds on a current Mac and 4.4 on a 2018 Intel laptop, and 3,000 took 40 on that laptop, with under 1 GB of memory. On Claude Haiku 5.5, three questions about the 300 documents were answered fully in 17 of 18 runs with the command and 14 of 18 without. The misses without it were comments on hidden sheets and scans nobody mentioned.

**Rejected.**

- An index kept on disk: it would hold a second copy of the person's documents, go stale as they change, and save seconds at this size. It is the next step if people search tens of thousands of documents, or the same folder many times.
- Making `rg` itself read documents: a search of a code folder would pay for it, and its line numbers would be of text nobody can open.
- ripgrep-all, which wraps `rg` the same way: it needs other programs installed for PDF and Office files.
- Microsoft's markitdown: 87 seconds for the same 300 documents, and it missed 2 of the 24 planted files.

**Limits.** Scans are named, not read: recognizing them takes far longer than the search, so that is the agent's or the person's choice.
