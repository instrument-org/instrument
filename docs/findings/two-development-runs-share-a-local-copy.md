# Two development runs on one user data folder can drop each other's newest activity

**Status:** open for the activity log only, development builds only, checked 2026-12-27.

A development build skips the single-instance lock (`gotTheLock` in `before-ready.ts`), so two worktrees can run on one user data folder. The second finds the workspace open and writes as a device of its own for that launch (`chooseLaunchDeviceId`), which keeps the two from appending to one log. Both still have one machine folder, so one local copy of the records (`records/`), and each starts a copier over it.

To the second run's copier the first run's files are another device's. Taking one in (`#takeInOther` in [`records-copy.ts`](../../packages/workspace/src/lib/local-records/records-copy.ts)), it compares the local file with the workspace folder's. Where an activity file here has lines the folder does not yet, it reads that as the device having cleared them, and replaces the local file with the folder's shorter one. Lines the first run wrote and had not sent, about half a second's worth while the folder answers, are gone from both sides. The first run's copier does the same to the second's. A chat's log or a synced store's file, whose device never takes a line out, keeps its longer local copy (`losesLines`).

An installed app holds the lock, so it never has two copiers on one machine folder.

This was seen in a unit test, not between two running apps: `account.test.ts` ran two devices in one machine folder while every file of lines was still followed that way, and the first one's `apps.jsonl` lost its last two lines in both places. The two runs' share of it is read from the code.

What might resolve it:

- The second launch gives its local copy a folder of its own, removed when it quits.
- The second launch starts no copier and reads the first's local copy. Its own records would then wait for a later launch to send them.
- Until then, give a second run its own workspace: `scripts/studio-drive boot` takes `--workspace <fixture>` and `--clean-room`.
