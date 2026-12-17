# A copier started from Terminal or SSH cannot ask iCloud to download

**Status:** open, affects testing only. The installed app's copier downloads files as it should.

With Optimize Mac Storage on, another computer's records arrive in an iCloud Drive workspace as dataless files, and the copier asks for each one with `instrument-records-copier download` (`startDownloadingUbiquitousItemAtURL`). When the app was started by `scripts/studio-drive boot` from an SSH session, or from a `.command` file opened in Terminal, every such request failed with "The file couldn’t be opened because you don’t have permission to view it." That held for files in `.instrument/` and for visible files elsewhere in iCloud Drive, for files that were dataless and for files already downloaded, and for the ad hoc signed dev helper as well as the installed app's signed one. Granting Terminal access to iCloud Drive changed nothing. `brctl download` on the same files, from the same shell, worked.

The installed app on the same Mac, opened from the Finder, downloaded its workspace's files with no refusal in its log, so the request depends on how the process was started, not on the helper or the folder. That cause is not confirmed: the likely difference is the process macOS holds responsible for the request (Terminal or `sshd` in place of the app).

What it does to a test: a dev instance on a Mac with Optimize Mac Storage on never takes in what the other computer writes, so a task asked of it never starts and its chat sees nothing from the other side. A test across two computers gets past it by keeping the test folder downloaded from a loop that runs `brctl download` on each file `find <folder> -type f -flags +dataless` lists, or by turning off Optimize Mac Storage on that Mac.

## What would close it

Running the dev instance with the app as the responsible process (for example started by `open` on a built app) and seeing whether the request is accepted, which would settle the cause; then a line in the `studio-chrome-devtools` skill for two-computer tests.
