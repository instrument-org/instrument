# What the records copier writes so much of

**Status:** open · **Check after:** 2027-01-11, once a build that logs its writes has been out for two weeks · **Last checked:** 2026-12-24, on another Mac

## What we're waiting to learn

On one Mac short of disk space, with its workspace in iCloud Drive, macOS flagged the copier for heavy writing in six runs of the app in a week, three of them past 34 GB. The cause is not known.

What was checked there:

- **Not the logs written whole.** A file written whole is a new file with a new creation date. The folder's copies of the month's 17 MB activity log and of the five largest chat logs all kept the date they were first made, so lines were only added to them.
- **Not lines added.** Adding a line and syncing it counts as about 25 KB, whatever the file's size, and there were under two hundred in ten minutes.
- **Not one copy of each picture.** The pictures from most of a day came to 125 MB. Each was copied in full, which counts as about one and a half times its size. The same picture copied over and over is not ruled out. A picture of 1 MB or more is cloned on macOS where both sides are on one volume (`clone-or-copy-file.ts`), and macOS counts no writes for that.
- **The reports count writes asked for, not writes to the disk.** Their figure is file memory dirtied (`ri_logical_writes`). In a later 13 hour run on that Mac the copier asked for 779 MB and 20 MB reached the disk (`ri_diskio_byteswritten`). That was a light run, a twelfth of the rate macOS reported for another night, so what reached the disk in a heavy one is not known.
- **The stacks in macOS's reports do not say.** Nearly all are of a worker thread waking the main one after its work was done, which names no file.

A log iCloud evicted is written whole to add a line, which in a test took 98 MB for 20 short lines on a 5 MB log. That is a fault of its own, and the limit below is for it.

The copier writes a file whole over an evicted copy at most once a minute, or once in a minute for each MB of a larger one (`evictedRewriteWait`).

On a second Mac, with about 650 chats and a phone on the workspace, `whole chat-list.json` led every line in the log. In six stretches of ten minutes that 600 KB file was written whole 22 to 51 times, 57 to 86% of the bytes the copier wrote in each. The cause was the list a phone reads (`chat/chat-list-file.ts`) going out within ten seconds of every step of every running turn. What only a step moves waits a minute there instead, and a turn's end or any other change goes out as soon as it did. A replay of those stretches from the chats' records has that nearly halve the writes, most of what is left being turns that ended. It is not the Mac short of disk space, so this does not say what that one wrote.

## The signal

**`Records copier: wrote … in 10m: …`** in a main log, said only for ten minutes with 20 MB or more. It lists what was written, the most first, by why (`CopyWrite`) and kind of file: `evicted chat-records 9x 45.0 MB`. `copied` counts each try, so many more than there are new files is one copied again and again. A clone counts as a try of 0 MB. Rows in `workspace.db` are not counted.

## Where to look

The app log in feedback, that Mac's first, and `/Library/Logs/DiagnosticReports` for new `Instrument_*.diag` files that report writes.

## What each answer means

- **`copied` leads:** compare how many with how many blobs and attachments were made in that time.
- **`evicted` leads, near 10 MB a file in ten minutes:** iCloud evicts them again and again, and the limit is what holds the writing down. Consider a longer one.
- **`whole chat-list.json` leads:** compare how many with how many turns ended in that time, each of which writes it once. Many more means something else in a row keeps moving (`movedBeyondSteps`).
- **`whole` of another file, `diverged`, `cleared` or `taken-in` leads:** look at what rewrites that kind of file.
- **No line, and no new reports of heavy writing:** the limit fixed it, or the disk has room again. Close this.
- **No line, and macOS still reports heavy writing:** it is not one of the writes the copier counts, or macOS counts more than was written. Activity Monitor's Disk tab shows what reached the disk (Bytes Written).
