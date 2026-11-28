# A site recipe saved as a skill carries over, without a budget

**Status:** measured 2026-11-28 on Claude Haiku 5.5, three runs an arm on a stand-in site and one pair on a real one. Open: nothing in a saved recipe limits how many requests it makes. Rerun the stand-in arms with `pnpm eval run site-recipe`, `site-recipe-learn` before `site-recipe-reuse` in a separate command.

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
- **What they kept that they should not have:** all three named the run's own port, which the next run did not have; the next chat used the open tab and ignored it. One told the next chat to fetch every order's own page with `Promise.all`, 300 requests at once, where the list pages already had every field. Only one wrote down a limit ("Keep reads gentle: one fetch per list page").

## The real site

One pair on a job board, in a clean-room Studio's in-app browser, the person's own words asking for no more than about a page a second.

- The first chat found that signed out the board shows one page of results, and reached 58 listings by running the same search under about fourteen filters. Asked to keep what it learned, it wrote a careful skill: what is refused, the one-page limit, the filter trick, the card markup, the pace, and a script.
- The second chat, a different role and city, loaded that skill unprompted, found its filter list specific to the first role, and wrote a twenty-search version. About two minutes and some forty to fifty search pages into the pair, the site answered with a Cloudflare check, and the chat stopped and asked the person to clear it. A request from the same connection a few minutes later, outside that browser profile, was served.

## What it says about keeping recipes

A skill is a good enough container: the agent writes one when asked, and the next chat finds it. What a recipe for a site lacks is a limit. A pace per request was kept and still tripped the site, because the recipe turned one search into twenty. A recipe needs a budget for the whole job and a note of when the site last challenged it, and it should keep the site's shape (paths, parameters, markup) rather than a run's particulars (a port, a role).
