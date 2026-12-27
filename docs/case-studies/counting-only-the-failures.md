# We turned off a Windows download feature that worked 62 times out of 67

**Lesson:** Before saying how often something fails, count every attempt, because a search for errors finds only the failures.

**Covers:** 2026-08-29, with a follow-up on 2026-10-24.

## What we believed

When the app updates itself, it first tries a partial download: it fetches only the parts of the new installer that changed and rebuilds the rest from a copy of an installer already on the computer. If the rebuilt file does not match what was published, it downloads the whole installer.

We believed that on Windows the partial download could never finish, so every update fetched about 20% of the installer, threw it away and started over. Three things supported this:

- The log on our Windows test computer showed rebuilt files failing the match.
- We read the code of the updater and the installer, and concluded that nothing ever saved the installer copy the rebuild starts from.
- The update folder we looked at on that computer held only an installer from early June, many versions old.

An old leftover installer would produce exactly the mismatches in the log, and the code seemed to explain why it was never replaced. On macOS the same feature was completing. We turned it off on Windows.

## What happened

The change was reverted 13 minutes after it was written. A count over the whole log found 67 attempts, 62 successes and 5 failures. The first look had searched the log for error and warning lines. A successful download does not write one, so the 5 failures looked like the whole record.

The other two supports were wrong too. The folder with the June installer had been left behind by an older build, and the app was using a folder with a different name. The installer does save a copy of itself there: running one by hand produced the file, at the right size.

The 5 failures were unexplained, so we recorded a follow-up. In October the same computer's log, going back to April, held 91 attempts: 81 successes and 10 failures. In 7 of the 10, the saved installer was not the version the app was running: 5 times because a second update had arrived before the first was installed, and twice because the app had been installed without using the updater. The other 3 had no visible cause. All 10 went on to download the whole installer, which installed, so nothing needed fixing.

## What we would do next time

- Count attempts, successes and failures over the same stretch of log before writing "never" or "every time".
- Before treating a file or folder as evidence, check that the running app uses it. Here the app's own update settings file named the right folder.
- When reading code leads to "nothing ever does this", run it once and look. One run of the installer showed that it does save the copy.

## What this does not show

The counts are from one test computer, which switched between beta and regular releases. They are not a failure rate for people using the app. The first release tagged after the change, 1.6.8, already contained the revert, so the change reached no tagged release. That the leftover folder and the code reading made the bad count more convincing is our inference.

## Sources

- `1901b510c4`: turns the feature off on Windows, with the reasoning at the time.
- `41fc11ca32`: reverts it, with the count and the correct folder.
- `a2e467da03`: opens the follow-up on the 5 failures.
- `c0cf1bc8c3`: closes it with the count of 91.
- [Why some Windows differential updates fail](../follow-ups/windows-differential-update-failures.md): the follow-up and its result.
