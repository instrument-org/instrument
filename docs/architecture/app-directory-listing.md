# How the app directory decides what to list

The app directory is the list of services Instrument knows by name: the Apps page, a search for a service, and what a chat is told it can work in. This page is the whole set of rules for what gets a listing, what is left out and why, and how a listing is checked. It is public on purpose, so anyone can see why a service is or isn't there.

The directory is [`packages/directory/services/`](../../packages/directory/services), one folder per service named by its slug, in a package of its own that the workspace package reads. The API serves it from the `directory` branch, which every installed app reads. A push to `main` does not publish it: CI ([`publish-directory.yml`](../../.github/workflows/publish-directory.yml)) assembles it, and once the newest stable and beta releases read it without an entry throwing or being lost ([`check-directory-against-releases.ts`](../../scripts/check-directory-against-releases.ts)) appends a commit to `directory` with the assembled file, at the path the API and the website's home page read (`SERVED` in the workflow; moving it breaks both), so a row added here reaches every app within minutes of passing.

## Where a service lives

A service's folder, `services/<slug>/`, has everything about it:

- `service.json`: its row, described by `AppCatalogEntrySchema` in [`catalog.ts`](../../packages/workspace/src/lib/apps/catalog.ts).
- `icon.svg` or `icon.webp`, `icon.json` (where the icon came from, its license, and its `look`, which Studio's `directory-icons:measure` writes) and `cutout.webp` (the icon cut from its tile for a dark plate, written by the same script).
- `scripts/`: a Mac app's scripts, one file each, named from its `service.json` by `script` (`"script": "scripts/today.applescript"`). Only the scripts a build ships run; a served directory never adds or changes one.

[`assemble-directory.ts`](../../packages/directory/scripts/assemble-directory.ts) puts the folders together, in slug order, into the one file the app builds in and the API serves (the package's `catalog-seed.json`, never committed), with a `revision`: when an entry last changed, by the newest commit that touched one, so it only moves forward. Install runs it, and so do the test runs and the Studio build, so an edit is read without a step of its own. Adding a service is adding its folder; removing one is removing it.

## What a listing means

A listing says that a person who uses the service can have Instrument's chats work in their own account there. It is not an endorsement, a partnership or a ranking of quality, and nobody pays for one or for its place. Service names and icons belong to their owners and are shown only to identify the service.

## What gets listed

A service is listed when all three hold:

1. **A person has their own account there.** Something of theirs lives in it: messages, orders, files, a library, bookings, history. A site that only offers the same thing to everyone needs no listing, since a chat can already read any public page.
2. **Instrument can reach that account.** At least one of: an MCP server or API the vendor publishes; the service's own app on the Mac; a web version the person signs in to in Instrument's browser and can do real things on (not only billing or settings); or a browser extension that runs in Instrument's browser.
3. **People really use it.** It appears in a public measure of use: the Chrome UX Report's US site ranks, App Store top charts in the US, the Claude connector directory or Zapier's app popularity. A utility's measure is its count of residential customers, which the US government publishes for every electric and gas company: 300,000 is enough by itself. For a bank, credit union, card, lender, insurer, brokerage or utility, the measure is a site in the top 50,000 of the Chrome UX Report's US ranks; a smaller one is listed when someone asks for it. Being small is not a reason to leave a service out once it passes the first two tests.

## What is left out, and why

Each rule names a kind of service, never a company. A service is left out when it falls under one, whatever its popularity.

| Left out | Why |
| --- | --- |
| Accounts that live only in a phone app | No web sign-in, Mac app or API means nothing for a chat to work in. A web account without what people use the service for counts too: Tesla's has orders and documents, while the car itself is only in its phone app. A chat can still open such a site when asked. This is the rule most App Store apps fall under, so it is checked on the service's own site, never assumed from its name. |
| Services whose main purpose is sexual content or hookups | Not what a general assistant should be steering people to. Dating services for any orientation are judged by what they are, not by who they serve. |
| AI companion chat | A chat about a chat with a character gives the person nothing a listing helps with. |
| Gambling, sports betting and prediction markets | Money is staked on outcomes; an agent placing bets is a risk with no upside worth the listing. |
| Children's products and graded school work | The account holder is a child or the work is graded; neither should be done by an agent. |
| Partisan and religious organizations | A listing would read as taking a side. |
| Tools no individual signs in to as themselves | A listing is for a login of the person's own. One they got through their job counts, so a tool they use at work is listed; a tool a business reaches only through a shared account or a key has no account of theirs to work in. |
| Health plans, benefit programs and marketplaces for one state or region | Each reaches one area's residents, and there are hundreds. National health plans and the federal health sites (Medicare.gov, VA, HealthCare.gov) are listed under Health. |
| Life, pet and business insurers, and government services other than those | Held until each has a category of its own, with rules suited to records that sensitive. A power, gas or water company that a city or public district owns is a utility, not a government service. |
| Sites that refuse Instrument's browser | A listing that can't work is worse than none. Recorded with the reason, and listed once the site works. |

## Listed, but never featured

Services that move money (banks, cards, brokerages, crypto) or hold health records are listed, so a person can find them, and are never featured on the Apps page. Featuring is reserved for services where a chat's mistake costs little.

## How a row is written

- From the service's own pages: its sign-in page, its help center and what a signed-in person sees. Never copied from a list's description, and never from memory.
- A company is listed by the name on its customers' bills, never its holding company's or the sign-in vendor's: each co-op on SmartHub is a row of its own, with its own SmartHub address as `home`.
- A row claims only the product's own address. A product on a company's subdomain gets that host; a product sharing a company's domain with others is limited to its own path (`homePathOnly`), so the directory never names a page as a service it isn't.
- A patient portal many hospitals or practices share is one row, by the portal's name, and a hospital's own copy of it is an address of that row whatever the hospital calls it. A portal with no sign-in page common to its practices is left out.
- `addresses` names where else people's own copies of the service live, each an origin whose first label may be `*` for the part that is theirs: Sanity's row has `https://*.sanity.studio`. The site card and the banner recognize the service there, and Add saves the origin the person is on (`knownAddressAt`) in place of `home`. A host the vendor shares with other products or gives to anyone's sites is never one. Builds that don't know the field drop it and offer nothing there.
- `countries` names the service's own site for a country by its two-letter code, where a customer there has their account on a different site (Amazon's for Germany, amazon.de): its `home`, and its `signIn` where one was opened and seen. On a computer whose region setting names that country, the service opens and signs in there. A site on another host goes in `addresses` too, which is all a build that doesn't know `countries` reads. The address comes from the service's own list of its countries, never from guessing the ending: another company often owns the same name there. A service that picks the country itself needs neither, only a `home` and `signIn` with no country or language in them.
- A row's `home` is never a plain `http://` address on the local network: builds before web apps could be at one still offer the service, and their Add fails.
- `api` is the service's API as something to add to an app that is set up another way: the word for its key, the page that makes one, the request that proves it, and the endpoints and conventions a chat reads before its first request. Everything in it comes from the service's own docs, including `adds`, the work its other ways in can't do. It goes in a field of its own because an interface with a `keyPage` comes before the site in `catalogWayIn`, so a site-first service listed that way would start asking for a key. A service whose `interfaces` already list a keyed API with an `apiGuide` needs no `api` for one to be offered (`catalogApi`); one is written where the interface's words, which every installed build reads, can't say what is needed. `test.account` is where the answer names the account, as a path of keys.
- An `apiGuide` is read by every installed build, so it describes only requests the oldest supported one can send, or says how to tell.
- `barsUserKeys` marks a service whose developer terms forbid an app from asking people for their keys. No key is ever asked for there, and its row lists none.
- Its suggested questions are about the person's own data there ("Which orders arrive this week?").
- Its icon is the service's own, from its App Store listing or its site, recorded with its source in the folder's `icon.json`.

## Order

The Apps page shows each category's first nine services and names its first three on the category's card. Featured services come first, then the rest by `rank`, then unranked ones by name. A website's rank is its place in its category, set by hand in the order a US household would expect. A new row starts unranked, at the end of its category, and gets a rank only when it belongs ahead of a listed service, so adding rows never pushes a well-known service out of view. A money service in the top 5,000 of the Chrome UX Report's US ranks gets one: builds that print a line for every service in a category lose the middle of a long one, which is its unranked services from early in the alphabet.

## Where candidates come from

| Source | What it finds |
| --- | --- |
| Openly licensed lists of sites with accounts (2fa.directory, JustDeleteMe, Apple's password-manager-resources, Station, Ferdium), ranked by the Chrome UX Report | Established websites |
| App Store top charts, US, every genre, free and grossing, iPhone and Mac | App-first and new services, AI above all |
| The official MCP Registry and the Claude connector directory | Services with a server for agents |
| The Chrome UX Report's US site ranks down to 50,000, joined by web address to the FDIC's list of active banks and the NCUA's list of credit unions, and read for card, lender, insurer, brokerage and utility sites | Banks, credit unions and the other companies a household pays or keeps money with |
| The US Energy Information Administration's yearly counts of each utility's customers (forms EIA-861 and EIA-176), checked once a year | Electric and gas companies |
| Reports from people using the app, and services a chat looked for and didn't find | What the lists miss |

A chart pass compares the charts with the directory by the seller's domain, never by name alone, since names collide ("Copilot" is three products).

## Every lead gets a verdict

Every candidate a pass turns up is recorded in the ledger, which the `internal` reference keeps in its docs as `directory-leads`, one file per lead named by the lead as a slug (`keeper-password-manager.json`), with one verdict:

- `added`: the slug it became.
- `covered-by:<slug>`: an existing row's account already covers it (an alias may be added).
- `excluded:<rule>`: one of the rules above, with the page that showed it.
- `held:<reason>`: waiting on something named, such as a category or a fix.

Each verdict cites the page that settled it and the date. A pass is done only when every lead it found has a verdict, and the next pass reads the ledger first, so a lead already decided is looked up, not decided again from memory. A lead that was left out stays in the ledger, so a later reader can check the reason and overturn it.

## Checks a pass runs

- Before a row goes in: its sign-in page and a help page saying what works signed in, both fetched.
- A website whose `home` signed out is a front page gets a `signIn`: the address its own sign-in link leads to, opened signed out in a browser and seen to be the login for ordinary customers. Loading is not enough, since a partner login, a guest order lookup and a page that falls back to the front page all load. For a site that refuses the check, the address has to be read from a link on the vendor's own pages, and the commit names it.
- Before a lead is excluded as phone-only: the service's site checked for a web sign-in.
- A test fails when two rows claim the same host, or when a row claims a whole company domain that other listed products share.
- A test keeps a list of services past passes missed and fails if any is missing again.
- [`directory-rules.test.ts`](../../packages/workspace/src/lib/apps/directory-rules.test.ts) fails, naming the slug and the reason, on what Connect cannot work: a way it offers whose setup the app refuses or hands to a chat, an auth an interface's format cannot carry, a hosted endpoint not on https or a loopback one outside an `mcp-app`, a key with no page, steps or name, a step this build reads as a plain Done or one that sends the person elsewhere with nothing to check, an `api` this build would drop or can't set up, a key's further address off the API's own site, a key listed where the terms bar one, a featured money service, and a slug, domain, address or bundle id the app cannot use.
- [`check-directory-live.ts`](../../scripts/check-directory-live.ts), run by hand and never in CI, asks each service whether it still answers: each hosted MCP server's sign-in metadata or a plain answer, each API's test path for an auth error, each extension and App Store id, and each website's domain.
- A pull request touching `packages/directory/` runs the released-build check (`check-directory-against-releases.ts`) before merge; only a push to `main` publishes.
- A change meant to leave how services are set up alone is checked with `--before <file>`, the directory assembled from the commit before it: the released-build check then also fails on any service whose first way in differs between the two on a released build.
