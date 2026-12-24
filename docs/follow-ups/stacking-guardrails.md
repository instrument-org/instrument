# Whether the stacking guardrails help agents or get in their way

**Status:** open · **Check after:** 2027-01-07, the one extension; close it if it is still quiet · **Last checked:** 2026-12-24

## What we're waiting to learn

A page in a tab is drawn on the body above everything its tab draws, so a float a tab draws in its own tree with a `z-index` goes under the page (the stacking rule in [`in-app-browser.md`](../architecture/in-app-browser.md)). Six fixes in three weeks were that one trap. Three guardrails went in together: the `studio/float-outside-tab` lint rule, the named window layers (`--layer-*` in `globals.css`, `WINDOW_LAYERS` in `lib/window-layers.ts`), and the `nothingUnderPage` check `tabs:drive` runs after every step. The question is whether they catch the trap without costing agents time, or whether they get disabled, worked around, or miss the next one.

Landed with four disables of the rule, each with its reason: the zoom toast, the drag layer, the file info card, and the browser panel's blank-page cover.

## The signal

- **The rule fired and the agent fixed the float the right way:** moved it into a `PopoverContent`, a portal, or `OverPage`. The rule is working.
- **New disables:** `rg -n 'studio/float-outside-tab --'` lists more than the four above. Read each reason. A reason that repeats is a case the rule should know; a reason that is wrong is a bug the rule caught and the agent overrode.
- **Contortions:** a `z-index` moved into a `style` prop, a variable the rule can't read, or `absolute` dropped and the element nudged with margins, to quiet the rule rather than fix the float.
- **A miss:** a commit that fixes something drawn under a page (`git log --grep` for "under the page", "over a page", "z-index") that the rule and the drive check let through.
- **Layer drift:** a bare `z-50`, `z-40`, `z-45` or `z-[60]` back in `src/client`, or `window-layers.test.ts` edited to match a changed value without the other side.
- **Drive check noise:** `tabs:drive` runs reporting `nothingUnderPage` for something that was not under a page.
- **None of these:** the rule has not fired and nothing new was drawn over a page. Move the date once; close it if it is still quiet after that.

## Where to look

The repo itself (`rg`, `git log` since the landing commit), and the archived agent session transcripts for sessions in which the lint hook reported `float-outside-tab`: what the agent did next, and how many turns it took.

## What each answer means

- **Fixed the right way, few or no new disables:** close as working.
- **Repeated disable reasons:** teach the rule that case and remove those disables.
- **Contortions or wrong overrides:** sharpen the message so it says what to do in that case, and fix what was overridden.
- **A miss:** add the shape to the rule if one file shows it; otherwise add a step to `tabs:drive` that opens the surface, and consider running `tabs:drive` in CI.
- **Layer drift:** extend the rule to flag a bare layer value.
- **Drive check noise:** narrow the check to the surfaces it misread.

## Result

Two weeks from 2026-12-10. `float-outside-tab` has fired only in the session that built it, its disables are still the four it landed with, no bare layer has been added, and no commit fixes a float drawn under a page. The lint hook was working throughout: it reported other `studio/` rules 57 times.
