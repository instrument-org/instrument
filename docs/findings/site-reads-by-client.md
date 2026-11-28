# Which clients get a site's data: the in-app browser against scripted HTTP

**Status:** measured once, 2026-11-28, from one home connection on one Mac in one evening. The hosts answer inconsistently (see [a 429 that is not a rate limit](a-429-that-is-not-a-rate-limit.md)), so read the aggregate, not any one cell. Rerun with `pnpm --filter @instrument-org/workspace eval:site-api`.

## Why this is here

The agent's browser guide already tells it to repeat a signed-in app's own requests with `fetch()` from the page instead of scrolling and scraping. The longer idea is to learn a site's requests once and replay them without driving the page at all. Whether that can work depends on which clients a site serves, which nobody here had measured: [the register](what-refuses-the-in-app-browser.md) listed Cloudflare, Akamai and DataDome as unmeasured.

## Method

`packages/workspace/evals/site-api/probe.ts` sends one signed-out read per site (`sites.json`: a JSON API where the site has a public one, otherwise the server-rendered page that carries the data) eight times, a second apart, through each client, and counts a call as served when it is a 200 with the site's own data marker and no challenge marker. Seventeen sites, chosen to cover the bot vendors by name; the vendor column is read from the cookies and headers each site set.

| Client | Sites with any data | Calls served |
| --- | --- | --- |
| Node `fetch` with Chrome's User-Agent and headers | 9 of 17 | 68 of 136 |
| curl_cffi with Chrome's TLS and HTTP/2 handshake | 13 | 100 of 136 |
| curl_cffi carrying the cookies a real Chrome page was given | 13 | 99 of 136 |
| `fetch()` in the page, headless Google Chrome | 6 | 44 of 129 |
| `fetch()` in the page, headed Google Chrome over CDP, fresh profile | 14 | 108 of 136 |
| `fetch()` in the page, Studio's in-app browser, clean-room profile | 14 | 106 of 136 |

## What it showed

- **A page in a real browser is the client sites serve.** Headed Chrome and the in-app browser each got data from 14 of 17 sites, between them 15. Headless Chrome got 6: most sites refuse it at page load ("Robot or human?", "Just a moment...", "Access Denied"). The evals' shared browser is a headless shell (`evals/lib/shared-chrome.ts`), so an eval against real sites measures that refusal, not the agent.
- **The TLS handshake is most of what separates a script from a browser.** Node's `fetch` was refused by every Cloudflare site that challenges (three of them, 0 of 8 each) where curl_cffi was served 8 of 8 on two and 6 of 8 on the third, with the same headers.
- **A browser's cookies carry the rest.** Two sites refused curl_cffi alone and served it 8 of 8 once it carried the cookies a real Chrome page had been given: a forum behind its own block page, and a book site behind AWS WAF. Pass a site's check once in the browser, then replay over HTTP, and 13 sites served the replay.
- **DataDome refused everything.** Both DataDome sites answered every client, real browsers included, with a 403 `captcha-delivery` page. One of them served headed Chrome at calibration and refused the same profile later that evening, after a handful of automated visits.
- **Reputation follows the profile.** The PerimeterX site refused the headed Chrome profile that had loaded it twice before the run, and served plain HTTP and the in-app browser's fresh profile 8 of 8.
- **Rate limits do not care about the client.** A job site's guest API returned 429 on 2 to 5 of 8 calls on every client, and a Cloudflare marketplace switched to a challenge after its sixth call on every client that got that far. A replayed read still needs a speed limit.
- The in-app browser's one gap against headed Chrome was the AWS WAF site: its page loaded, and the read from it got a 202 challenge where Chrome's got the page.

## What would change it

A second run from another network, or a week later, is what turns this into a rate; one evening is a shape. A site that signs each request in its own script (a per-request header computed in the page) is not covered: every read here is a plain GET, and those sites need the page to make the call itself.
