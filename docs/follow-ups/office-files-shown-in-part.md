# Whether agents get past the part of an Office file they are shown

**Status:** open · **Check after:** 2027-01-25, after about four weeks on a release where `read_file` opens Word, PowerPoint and Excel files · **Last checked:** never

## What we're waiting to learn

`read_file` gives at most 60,000 characters of an Office file and says what it left out ([the decision](../decisions/2026-12-26-read-file-opens-office-files-as-text.md)). We want to know how often a file is cut, and whether an agent that is shown part of a sheet works its totals out over the whole file or answers from the part.

## The signal

Everything is in the chats' records: a `read_file` output with `office` is a read of an Office file, and `Not here:` or `not here.` in its `content` means it was cut.

- **The next calls after a cut read**: `offset` or `pages` on the same file, `python` with the file's name, or none.
- **A cut read followed by a reply that gives a total or says something is not in the file**, with no call between.
- **A skill loaded, or `python` run, before the first read** of an Office file: the tool's description was not enough.

## Where to look

The chats' records of workspaces that use the release, counting cut reads and all reads both. Fewer than about 30 cut reads say little.

## What each answer means

- **Cut reads go on to `offset` or `python`:** keep the cap and close this.
- **Answers taken from a part:** put the warning after the cut rows as well as before them, or show fewer rows, so a part looks less like a whole.
- **Many reads on by `offset`, a page at a time:** the cap is too low for long documents, so raise it.
