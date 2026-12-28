# Auth callback server

Studio receives browser sign-in results on an HTTP server bound to `127.0.0.1`. [server.ts](../../apps/studio/src/electron-main/auth/server.ts) constructs the Hono app separately from binding the listener, so tests can send requests through every registered handler without Electron or a listening socket.

## Route ownership

[routes.ts](../../apps/studio/src/electron-main/auth/routes.ts) owns the canonical loopback paths. Authorization URL builders and callback handlers use those values. Every GET route, including assets and previews, passes through a registration guard that rejects duplicate paths before the listener starts.

| Path | Owner |
| --- | --- |
| `/auth/callback` | ChatGPT |
| `/auth/callback/instrument` | Instrument account sign-in |
| `/auth/callback/openrouter` | OpenRouter |
| `/auth/callback/app` | Connected apps |
| `/open` | The website's Open Instrument buttons |

ChatGPT retains its registered redirect path, with only the port varying when another listener occupies the preferred port. The authorization request and token exchange use the same exact redirect URI.

## Instrument sign-in

[client.ts](../../apps/studio/src/electron-main/auth/client.ts) requests `callback_version=2` when starting Instrument sign-in through the API, which then returns the browser to `/auth/callback/instrument`. An API that ignores that parameter returns to `/auth/callback`, where ChatGPT's handler answers with the expired page because the state is not its own.

## Continuing on the website

The API's exchange may name `next`, a page on the website that takes the account from there (its plan pages, while the API's `plansOnWebsite` setting is on and the account has no plan or trial). [client.ts](../../apps/studio/src/electron-main/auth/client.ts) keeps `next` only when it is on the website this build talks to (`continueOnWebsite`: instrument.work or tryinstrument.com, the domain before it, and their subdomains over HTTPS, or localhost for a local API) and adds the loopback's `port`; the Instrument callback then redirects the browser there instead of rendering the signed-in page, and leaves the window where it is. `signInSocial` then answers `on-web`, and the window waits on the website ([below](#waiting-on-the-browser)).

The API names `next` for every account with no plan, so the app follows it only for a sign-in that was for Instrument's own AI. Each sign-in carries its purpose (`SignInPurpose` in [website-wait.ts](../../apps/studio/src/shared/website-wait.ts)): one for dictation, images, web search or the account itself comes with a free account, so it ends on the app's signed-in page. One for the account itself, from someone with no plan and no AI of their own, then opens a dialog in the app offering the trial or the plans, or their own AI (`nextAfterInstrumentSignIn` in [instrument-log-in.tsx](../../apps/studio/src/client/components/studio-modals/instrument-log-in.tsx)). The website builds `/open` only from a validated port on `127.0.0.1`, and nothing secret rides on it: a forged link can do no more than bring the window forward.

The exchange may also name `invite`, an invite link the browser held that the sign-in claimed (who sent it, what it gave, when it ends). `client.ts` keeps it in memory with the person's first name until the window that signed in takes it once (`auth.takeInvite`). Setup greets the person with it on a page of its own before going on, and a sign-in anywhere else does in the log-in dialog.

## Plans on the website

Studio shows no plans and runs no Checkout, trial or plan change itself, and decides nothing about an account's billing: `billing.status` says the account's tier, whether Instrument's models run, the outcome they would be refused with and the next step past it, and each refusal says the same, so [client/lib/billing.ts](../../apps/studio/src/client/lib/billing.ts) only words them. Every way to buy, start or change a plan goes to the website. `billing.openWebsite` ([billing.ts](../../apps/studio/src/electron-main/rpc/routes/billing.ts)) opens `/welcome` (`plans`: choosing a plan or starting a trial, with `plan` leading when given), `/account` (`account`: changing or resuming the plan, and Stripe's billing portal), or a path of the site the platform named for a next step this build does not know, each with the loopback's `port` so its Open Instrument button can reach `/open`. Signed in, [web-link.ts](../../apps/studio/src/electron-main/platform-api/web-link.ts) asks the API's `/auth/web-link/create` for a single-use link that signs the browser in on the way; signed out, or when the API refuses, the page opens unsigned on the website that goes with the API (`websiteBaseUrl`). Opening `plans` while signed in also starts the wait below, whichever button it was. The other pages have no outcome to wait for, so billing is only read again when the window regains focus (`useBillingStatus`).

## Waiting on the browser

Main holds one trip to the browser at a time ([website-wait.ts](../../apps/studio/src/electron-main/auth/website-wait.ts)): Google's sign-in, then the website's plans, then how it ended. `auth.live.websiteWait` tells each window what it shows, which is nothing except in the window that started the trip, so the wait outlives the button that started it. `WebsiteWaitModal` draws it over any screen and changes in place; setup draws the same words ([website-wait-copy.ts](../../apps/studio/src/client/lib/website-wait-copy.ts)) on its own page, with its other choices still there, and takes the answer from `auth.finishOnWeb`.

- **Landing.** A trip ends when the account has something it did not have as the trip began: a plan, another plan, or a running trial. Someone on a trial who goes to buy a plan is therefore not done at once.
- **Reading.** Every read of billing in the app goes through [billing-status.ts](../../apps/studio/src/electron-main/lib/billing-status.ts), which joins one under way and tells the wait what it found, since the API answers about ten a minute per person. The wait reads every 10 seconds, and at once when Open Instrument reaches `/open` or a window comes to the front. A read that finds the plan or state changed is sent to every window as it is (`useBillingStatusUpdates`), so the model picker, the chat notes and Settings change with the dialog, without reading again.
- **No plan yet.** Open Instrument with no plan is read twice, 4 seconds apart, before the wait says so, because a payment can reach the account a moment after the website's page does. A failed read never says it. A plan that lands later still finishes the same dialog. Someone who went there with a plan or a running trial is told nothing: the dialog closes and the wait goes on unseen. An account not read yet is read as the trip starts, so a plan it already had is not taken for a new one.
- **Closed.** Closing the dialog never undoes a sign-in. The trip goes on unseen, read every 30 seconds until its half hour is up, and a plan that lands then is one toast, in the window that started the trip or the one in front once that closed. `auth.takeLatePlan` hands it out once. Nothing about a trip is written to disk, so a launch that finds a plan says nothing.

## Pending sign-ins

Google, ChatGPT, and OpenRouter each keep their waiting sign-in in one [loopback-sign-in.ts](../../packages/workspace/src/lib/model-access/loopback-sign-in.ts) instance: at most one waits at a time, starting another supersedes it, each carries its own random `state`, and each ends on its own after five minutes. Each provider exposes a `receive…Callback(params)` that hands the redirect to its waiting sign-in and returns the promise of how it finished, or undefined when the state is not its own, so a stale callback never consumes another flow's. The sign-in itself runs the exchange and keeps what it gets; the server only renders the page for the outcome. ChatGPT's sign-in runs in the workspace's host process, so the server hands its redirect to the host (`internal.accounts.chatGPTCallback`) and renders the outcome the host answers.

A connected app's sign-in runs in the host too, any number at once and one for each app. The host listens for each by the id its address carries as `state`, and [sign-in-pages.ts](../../apps/studio/src/electron-main/auth/sign-in-pages.ts) hands it what the browser came back with, once, then renders the page the host says. A browser that comes back to one nobody listens for, or whose host ended before answering, gets the expired page. Behind our API's relay the `state` has the loopback port in front, which the relay passes the browser on to.

## Verification

[website-wait.test.ts](../../apps/studio/src/electron-main/auth/website-wait.test.ts) runs the wait with a stubbed billing read: how it lands, gives up, is closed and lands late, with two windows open and with its reads joined. [server.test.ts](../../apps/studio/src/electron-main/auth/server.test.ts) exercises the assembled router, including a ChatGPT callback while Instrument sign-in is pending, an Instrument state arriving at ChatGPT's path, a failed exchange, unknown states, and the other provider routes. [loopback-sign-in.test.ts](../../packages/workspace/src/lib/model-access/loopback-sign-in.test.ts) covers state matching, superseding, and the timeout; [sign-in-pages.test.ts](../../apps/studio/src/electron-main/auth/sign-in-pages.test.ts) and [oauth-flow.test.ts](../../packages/workspace/src/lib/apps/mcp/oauth-flow.test.ts) cover a connected app's; provider-specific tests cover token exchange and cancellation separately.
