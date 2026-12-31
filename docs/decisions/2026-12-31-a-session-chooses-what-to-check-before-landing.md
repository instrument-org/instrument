# A session chooses what to check before it lands

**Context.** `scripts/land.sh` ran a fixed set of checks on every landing, one landing at a time, and any failure stopped it. The set was changed again and again: tests of the packages that depend on a change were added on 2026-11-30, CI before landing was added on 2026-12-18 and taken out on 2026-12-23, and the tests were limited and then dropped on 2026-12-31. Each change fixed the last problem and left the shape alone: every landing waited for the checks of the ones ahead. On 2026-12-31, with about 40 sessions on one Mac, 17 landings waited, one spent its whole 20 minutes on tests that timed out, and nothing landed for half an hour. Over the three days before, 44 of 56 landing runs landed; types stopped 3, lint 3, unused code 1, a conflict 1 and tests 1.

**Decision.** A landing rebases, fast-forwards and pushes, and runs no checks. The checks are tools the session runs on its own change, before it takes a turn, choosing the ones that would tell it something (`scripts/land-checks.sh`). `preview` shows which have run, what main is failing, and what the change touches. CI runs everything on what was pushed, and the session that pushed fixes what it broke.

What stays fixed is what can't be undone cheaply: one landing moves main at a time, no session's uncommitted or unpushed work is overwritten, and a release is tagged only on a commit CI passed on, after a full run on a Mac.

**Rejected.**

- Fewer checks in the same line: the turn still lasts as long as the checks do, so the line comes back as sessions are added.
- Bigger batches: one failure sends every branch in the batch back to land alone.
- A script that assigns each break on main to one session: the sessions can see whose commit did it and message each other.
- Refusing to land when a check hasn't run: it puts the fixed set back.

**What this gives up.**

- Two changes that each pass can break main together, and a session can judge wrong. Main shows it 6 to 7 minutes later, when CI finishes.
- Sessions that start from a broken main meet failures that aren't theirs.
- A test only a Mac runs is run by the session that needs it, and otherwise not until a release.

**When to look at this again.** If main is red more than 15% of hours, or a release ships something a skipped check would have caught ([the follow-up](../follow-ups/landing-test-limit.md) has the measures), look first at what sessions skip and why, and tell them better. Put back a check every landing runs only for a kind of break that sessions keep missing and that costs more than the wait.
