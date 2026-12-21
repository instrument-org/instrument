# What the records copier writes so much of

**Status:** open · **Check after:** 2027-01-11, once a build that logs its writes has been out for two weeks · **Last checked:** never

## What we're waiting to learn

On one Mac short of disk space, with its workspace in iCloud Drive, macOS flagged the copier for heavy writing in six runs of the app in a week, three of them past 34 GB. Its stacks show whole files written and renamed. One cause is known to do that: a log iCloud evicted is written whole to add a line, so a chat under way whose log is evicted again and again writes it over and over. A 5 MB log evicted before each of 20 short lines took 98 MB. Whether iCloud evicts that often there was not seen. That Mac's activity log for the month was 17 MB and gained a line about every eight seconds, so writing it whole for each would come to more than macOS measured.

The copier writes a file whole over an evicted copy at most once a minute, or once in a minute for each MB of a larger one (`evictedRewriteWait`).

## The signal

**`Records copier: wrote … in 10m: …`** in a main log, said only for ten minutes with 20 MB or more. It lists what was written, the most first, by why (`CopyWrite`) and kind of file: `evicted chat-records 9x 45.0 MB`.

## Where to look

The app log in feedback, that Mac's first, and `/Library/Logs/DiagnosticReports` for new `Instrument_*.diag` files that report writes.

## What each answer means

- **`evicted` leads, near 10 MB a file in ten minutes:** iCloud evicts them again and again, and the limit is what holds the writing down. Consider a longer one.
- **`whole`, `diverged`, `cleared` or `taken-in` leads:** eviction was not the cause; look at what rewrites that kind of file.
- **No line, and no new reports of heavy writing:** the limit fixed it, or the disk has room again. Close this.
- **No line, and macOS still reports heavy writing:** it is not one of the writes the copier counts.
