# A site recipe saved as a skill carries over, without a budget

**Status:** measured 2026-11-28 on Claude Haiku 5.5, three runs an arm on a stand-in site and one pair on a real one. The agent now saves a skill without being asked (below). Open: nothing in a saved recipe limits how many requests it makes. Rerun the stand-in arms with `pnpm eval run site-recipe`, `site-recipe-learn` or `site-recipe-unprompted` before `site-recipe-reuse` in a separate command, and the saving cases with `pnpm eval run skill-save`.

## Why this is here

Every chat that works with a site learns its requests again: one real chat's nine tasks each found the same shop's order history, cart and prices from scratch, 141 tool calls between them. Whether a recipe kept from one chat makes the next one cheaper, and whether a workspace skill is a good enough place to keep it, had not been measured. Which clients a site serves at all is [site-reads-by-client](site-reads-by-client.md).

## The stand-in shop

The `site-recipe-*` cases in `evals/cases/browser-paged-orders.ts` use that file's shop: 30 pages of orders that answer only the browser's session cookie. The job is each year's total and the most expensive order, which reads every page, and none of the recipes was written for it.

| Arm | Model steps | Tokens | Active time | Answer |
| --- | --- | --- | --- | --- |
| No recipe | 7, 8, 12 | 347K, 357K, 537K | 34 to 41 s | 3 of 3 right |
| A recipe written for it (`SKILL.md` and a script) | 5, 5, 5 | 199K each | 19 to 21 s | 3 of 3 right |
| The recipe a first chat saved when asked | 5, 5, 5 | 222K to 224K | 22 to 26 s | 3 of 3 right |

- **A recipe roughly halves the job here**, and the one the agent saved itself did nearly as well as the written one. The no-recipe runs already used `fetch()` from the page as the browser guide teaches, so the saving is the discovery steps and nothing else; a site that takes longer to work out saves more.
- **All three saved recipes were a `SKILL.md` alone**, no script, and the next chat found and loaded each one by its description without being told.
- **What they kept that they should not have:** all three named the run's own port, which the next run did not have; the next chat used the open tab and ignored it. That is the stand-in's doing, since its port changes every run and a real site's address does not. One told the next chat to fetch every order's own page with `Promise.all`, 300 requests at once, where the list pages already had every field. Only one wrote down a limit ("Keep reads gentle: one fetch per list page").

## The real site

One pair on a job board, in a clean-room Studio's in-app browser, the person's own words asking for no more than about a page a second.

- The first chat found that signed out the board shows one page of results, and reached 58 listings by running the same search under about fourteen filters. Asked to keep what it learned, it wrote a careful skill: what is refused, the one-page limit, the filter trick, the card markup, the pace, and a script.
- The second chat, a different role and city, loaded that skill unprompted, found its filter list specific to the first role, and wrote a twenty-search version. About two minutes and some forty to fifty search pages into the pair, the site answered with a Cloudflare check, and the chat stopped and asked the person to clear it. A request from the same connection a few minutes later, outside that browser profile, was served.

## What it says about keeping recipes

A skill is a good enough container: the agent writes one when asked, and the next chat finds it. What a recipe for a site lacks is a limit. A pace per request was kept and still tripped the site, because the recipe turned one search into twenty. A recipe needs a budget for the whole job and a note of when the site last challenged it, and it should keep the site's shape (paths, parameters, markup) rather than a run's particulars (a port, a role).

## Saving without being asked

Unless the user asked, the agent saved nothing. The prompt's one line about writing a skill made it the user's to ask for, and once that line said to save one unasked, the model still did not: asked about the line it quoted it and said it applied, then never recalled it mid-job.

| Where the rule was | Saved when it should (shop, bank exports) | Saved when it should not (recipe, Word document) |
| --- | --- | --- |
| Skills section, "took working out" | 0 of 6 | 0 of 3 |
| Skills section, "had you learn how it works" | 0 of 6 | 0 of 3 |
| The finishing checklist in Doing the work | 0 of 6 | 0 of 3 |
| `SKILL_NOTE` on the turn's later steps | 6 of 6 | 0 of 6 |

`SKILL_NOTE` (`lib/turn-note.ts`) goes on each step's request once a turn has run five tool calls or got past a failed one, until a call names the skills folder, writes an app's guide, or saves a memory. It is placed after the cache breakpoints and never stored, so it costs a few tokens a step and a save is a step of the turn the user watches; a job with nothing to keep carries on as it would. A turn that worked from one of the workspace's own skills gets it only after a failed call: with the count alone, two of three such turns stopped to edit a skill that had worked.

With that narrowing, two of three chats given a skill another chat saved unasked did the totals job in 5 steps and about 225K tokens, as the written recipe did. The third took 8 steps, following its skill's advice to read each of the 300 orders' own pages. None of the saved skills wrote a request budget, which the browser guide asks for only in its `--ref instrument` reference.

## Too eager, then retuned

The first wording of the note named a skill as the only place to keep anything, and Haiku 5.5 follows the note literally. A real chat on a connected Slack app saved two skills in seven minutes, one of them for what the app's own tool descriptions already said. `skill-save-app-lookup` (a Beacon tracker read, one call per issue) reproduced it: a skill in 3 of 3 runs, saved on the step right after the note first came.

The note now names three places: what took finding out about a connected app goes in its guide, a standing fact about the user is a memory, and only a way of reading their files or a site that is not an app is a skill. It also says a lookup the tools already describe, or a slip of the agent's own, needs nothing kept. Measured on Haiku 5.5, three runs each:

| Case | Should save | Saved |
| --- | --- | --- |
| `skill-save-app-lookup` | no | 0 of 3 |
| `skill-save-document` | no | 0 of 3 |
| `skill-save-bank-export` | yes | 3 of 3 |
| `site-recipe-unprompted` | yes | 1 of 3 |

The refunds prompt reads as a one-time errand, and twice the agent treated it as a lookup; the bank prompt says the exports come monthly. That trade is deliberate. Neither threshold separates the cases: the bank job finishes in 4 calls and reaches the note only through its failed parse, and the shop took 7 or 8 calls against the app lookup's 6 or 7. No case yet has the agent's own slips (a typo, a bad flag) in an app job, which is what the real Slack chat had.

Hermes Agent gets the same result with a review that runs after the turn in a session of its own, out of the user's sight. That is not done here, since its spend and its writes would be invisible.

## Removed

By 2026-12-11 the note had stopped working on Haiku 5.5. With it on every turn that qualified, `skill-save-bank-export` and `site-recipe-unprompted` saved 1 of 6 times; with it off, 0 of 6, three runs each. What it still did was make the agent tell the user it had nothing to save. `SKILL_NOTE` is gone. What a chat should keep is left to a pass that runs on a cadence over a project's or the whole app's chats ([memory](../plans/memory.md#next)), not to a nudge mid-turn or a call after each turn.
