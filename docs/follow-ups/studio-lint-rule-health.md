# Whether Studio's own lint rules still pay for themselves

**Status:** open: two rules mostly collect exceptions · **Check after:** 2027-01-24 · **Last checked:** 2026-12-24

## What we're waiting to learn

Studio's local lint plugin (`apps/studio/oxlint-rules.ts`) has 22 rules, each added after a bug or a review finding, and none was checked afterwards. A rule earns its place when agents meet it and fix the code the way it asks. It costs more than it saves when agents disable it out of habit, contort code to quiet it, or spend turns arguing with it. Two rules already stand out by their disable counts.

Baseline on 2026-12-10, counting `studio/<rule>` disables outside the plugin, its config and docs:

| Rule | Added | Disables |
| --- | --- | --- |
| `no-os-words` | 2026-10-13 | 56 |
| `no-sync-content-read` | 2026-10-30 | 33 |
| `no-loose-timers` | 2026-11-24 | 6 |
| `no-raw-anchor` | 2026-10-01 | 4 |
| `no-raw-webview` | 2026-10-04 | 4 |
| `no-sync-write` | 2026-11-27 | 4 |
| `one-tooltip-provider` | 2026-10-01 | 3 |
| `bold-icons` | 2026-11-28 | 2 |
| `scroll-fade` | 2026-11-27 | 2 |
| `curly-apostrophes`, `no-chmod-denial-on-windows`, `no-doubled-edge`, `no-router-link`, `no-shell-open-path`, `no-title-under-tooltip`, `no-transition-colors` | 2026-10-01 to 2026-12-08 | 1 each |
| `no-either-command-key`, `no-shared-shadow-on-float`, `no-silent-rpc`, `no-stacked-doc-comments`, `no-whole-query-result`, `stage-reader-opts-out` | 2026-10-26 to 2026-11-27 | 0 |

The stacking rule, `float-outside-tab`, has a follow-up of its own, `stacking-guardrails.md`.

## The signal

- **Disables growing, and why:** the same count again. For `no-os-words` and `no-sync-content-read`, group the reasons. Many disables with one reason are a case the rule should allow by itself; reasons that are really "the rule is wrong here" are a rule to narrow or drop.
- **Sessions fighting a rule:** in the archived agent session transcripts, turns where the lint hook reported a `studio/` rule. Count how often each fired, how many turns the agent took to clear it, and whether it fixed the code, disabled the rule, or reworded code only to quiet it.
- **Rules that never fire:** zero disables and no session where the rule fired. That is quiet, not proof of use; a rule guarding a mistake nobody makes any more can go.
- **Bugs a rule should have caught:** a fix commit in a rule's area that the rule let through.

## Where to look

`rg -c 'studio/<rule>'` across the repo for counts, `rg -n 'studio/<rule> --'` for reasons, `git log` for fix commits since 2026-12-10, and the archived agent session transcripts for the hook's lint reports.

## What each answer means

- **Disables cluster on one reason:** teach the rule that case and delete those disables.
- **Agents contort code or take several turns:** rewrite the rule's message to say what to do, not only what is wrong.
- **A rule never fires and guards nothing current:** remove it.
- **A rule let a bug through:** extend it, or record in its message what it cannot see.
- **Nothing notable:** fill in the counts as the new baseline and move the date a month.

## Result

Two weeks from 2026-12-10, the plugin having grown from 22 rules to 39. Disables that rose: `no-os-words` 51 to 62, `no-sync-content-read` 30 to 46, `no-loose-timers` 6 to 15, `no-sync-write` 4 to 8. Most `no-os-words` reasons say the text shows on one system only or is a path nobody sees, and most `no-sync-content-read` ones say the file is on the local disk or in the machine folder. Those are the cases to teach the two rules.

The end-of-turn hook reported these rules 57 times. A disable followed 24 of the 66 rule reports; no rule came back in the next report of the same turn, and the median was four tool calls to clear one. `no-doubled-edge`, `no-title-under-tooltip` and `stage-reader-opts-out` have no disables and no reports.
