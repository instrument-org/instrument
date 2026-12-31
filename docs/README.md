# Repository knowledge base

This repository treats versioned documentation as the system of record for architecture, decisions, findings, plans, and product review evidence. `AGENTS.md` is the map; the documents here hold the detail.

The structure is inspired by OpenAI's [Harness engineering: leveraging Codex in an agent-first world](https://openai.com/index/harness-engineering/), especially its guidance to keep repository knowledge structured, discoverable, and progressively disclosed. Link to the canonical article rather than vendoring a copy so its authorship and updates remain clear; this repository records the local conventions we actually depend on.

## Sections

Each has its own README carrying the section's conventions and a full index of its files.

| Section | What belongs there | Shape |
| --- | --- | --- |
| [`architecture/`](architecture/README.md) | How the system works today | Evergreen, edited in place, no dates |
| [`principles/`](principles/README.md) | The standing rules behind many decisions | Evergreen, edited in place, each citing its sources |
| [`decisions/`](decisions/README.md) | Why we chose one approach over another | Dated, never rewritten, superseded instead |
| [`findings/`](findings/README.md) | Non-obvious issues, what we tried, what might resolve them | Carries a `**Status:**` line |
| [`plans/`](plans/README.md) | Execution plans for non-trivial work | One folder; opens with `Status: open\|done\|superseded\|dropped.` |
| [`follow-ups/`](follow-ups/README.md) | Checks we owe later: what we are waiting to learn and the evidence that will answer it | Carries a `**Status:**` and a `**Check after:**`; closed with a result |
| [`reviews/`](reviews/README.md) | Code reviews: what range each read and what came of each finding | Dated; each finding's `Status:` updated as it is fixed or declined |
| [`case-studies/`](case-studies/README.md) | Beliefs we acted on that turned out wrong, and what each taught | A lesson line first; kept as written, later views added at the end |

Some research, plans and ledgers that are not about this repo's code are kept in the private `internal` reference (`agent-reference get internal --path`), whose `docs/README.md` indexes them.

The distinction that matters most: **architecture is corrected, decisions are superseded.** If an architecture doc says something no longer true, fix the sentence. If a decision turned out wrong, write a new dated one that references it and add a pointer to the old one — the original reasoning stays intact, because the reason a choice looked right at the time is the thing worth keeping.

## Keeping it honest

- A `Status:` line is the first thing a reader checks and the first thing to go stale. When work lands, update the plan or finding that describes it in the same change.
- Prefer specifics over labels: "phases 1-3 landed, phase 4 not started" beats "in progress".
- Link code paths so a doc stays tied to the source. `pnpm check:docs` (in `check-and-test`, CI and `scripts/land-checks.sh docs`) fails on a link that goes nowhere, a path an architecture doc or index names that no longer exists, and code citing a doc that is gone, so a rename fixes the docs it breaks in the same change.
- The indexes of `plans/`, `findings/`, `decisions/`, `follow-ups/` and `case-studies/` are generated from each file's title and status line by `pnpm fix`; never edit them by hand. The indexes of `architecture/` and `principles/` are written by hand for their descriptions, and the check fails when a file is missing from one.
- Leave out anything tied to one machine, person, or moment: local paths, sibling checkout names, branch names, in-flight PR state.

## Naming third parties, and describing our own browser

Do not name a third-party site, service, or vendor when recording how our software behaved against it. Name the class instead — a large retail site, a request-metering service, a public conformance suite. A named company turns an engineering note into a claim about that company, is read as a live claim long after the behavior changed, and goes stale the moment either side ships. The mechanism is the part that transfers to the next case, and it survives the anonymizing intact. The same rule already covers products we drew ideas from: describe the design, not whose it is.

Describe work on the in-app browser as making it accurate, because that is what we are willing to build. The browser acts for the user, and it should report itself and its situation truthfully; the defects worth writing down are the ones where it does not — a value no real browser emits, a geometry that cannot exist, an identity that contradicts itself across two surfaces. Correcting those at the source makes the report true, and that is the whole of the goal. We do not overwrite these values from page script to make the browser claim to be something else, so a document reaching for the vocabulary of stealth, evasion, or defeating a check has drifted from the work and should be rewritten before it is committed.

## Not tracked here

Documentation for the Platform API, the authenticated service Studio calls through `src/electron-main/platform-api/`, belongs in that service's own repository rather than here. Describe this side of the seam freely: the client interface, what the app does with a response, and what a failure has to look like to the user. Leave the endpoint's design, provider choices, pricing, and billing to the side that owns them, so those details have one home and cannot drift into a second description that nobody updates.
