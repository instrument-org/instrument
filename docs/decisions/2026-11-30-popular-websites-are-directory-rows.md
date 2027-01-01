# Popular websites are rows in the app directory

Date: 2026-11-30

Supersedes the "long tail" paragraph of [the app directory plan](../plans/app-directory-uplift.md), which called for about 30 browser-only rows and no row per site.

## Context

The directory began as a list of services with an MCP server or an API, so it lists what vendors built for agents: its largest category is Developer tools, and it had no store, airline, bank, streaming service or utility. Those are the services people use at home, and most give a personal account no API at all. The app already works any site a person is signed in to in its browser, as a web app (`type: "web"`), and a chat can set one up by hand. Without a row, nothing offers the service on the Apps page, a search for its name finds nothing, and the agent is told the directory does not know it.

## Decision

- A website people sign in to and do things on gets a row of its own, as a web app: no `interfaces`, a `home`, and a `signIn` page where the home page signed out is not one.
- A website's row looks like every other row. Nothing on the Apps page or an app's page marks it as a website; how an app is reached is on its page.
- New categories hold them: Shopping, Travel, Food & groceries, Entertainment, Games, Social, Home & bills, and Cars, after Money. Banks and cards go under Money. A build older than a category drops the served rows in it and keeps its own, so a category ships in a release before its rows matter there.
- Candidates come from openly licensed lists of sites that have accounts (2fa.directory, JustDeleteMe, Apple's password-manager-resources, Station's manifests, Ferdium's recipes), ranked by the Chrome UX Report's US rank bucket. A row is written by hand or by an agent from the site's own pages, never copied from a list's description.
- A website's `rank` is its place in its category, set by hand: the order a US household would expect, grouped by kind where that reads better (banks, then cards, then investing), counted from 10 so a category's best-known sites sit among the directory's most used services.
- Left out on purpose: sites known largely for adult or mature content, AI companion chat, gambling, children's and graded school products, partisan and religious organizations, tools only a business signs in to, and products whose account lives in a phone app with no web sign-in. Crypto and brokerage accounts are listed under the money rule below.
- A sign-in card for a website goes up only once the chat has opened the site (`connect_app` refuses before), since the person is often signed in there already and nothing else can see that. A job the site does signed out, such as searching a store, needs no app and no card.
- Its suggestions are questions about the person's own data on the site ("Which orders arrive this week?"), the same rule as every row's.
- Services that move money or hold health records are listed and never featured, as the plan already says. Health portals, national health plans and the federal health sites go under Health; other government services wait for a category of their own.
- The agent is told of websites by count and a rule. A chat's context gives the number of services the directory reaches directly and the number of websites, and says when to look each up by name (`buildAppsContextText`); a count alone left the site unused. A listing nobody narrowed gives each category's websites by id on one line (`isWebsiteEntry`), since a line each ran past what a command's output keeps. One category's listing does the same after its first sixty services.

## Alternatives

**About 30 browser rows and an "Any website" card.** The earlier plan. It keeps the directory short, and leaves most household names unlisted: a person who types a store's name gets an offer to set something up, which reads as the app not knowing the store.

**A mark on website rows** (a word or a globe). It tells a person how the app is reached before they open it. Nothing they do next differs, and it would mark more than half the directory once the rows are in.

**A catalog on the server, searched on demand.** It scales past what a checked-in file should hold and is where this likely goes. The seed works at a few hundred rows, so the rows ship in it first.

## Open

- The bundled icons grow with the rows. App Store artwork is kept at 128 px, which covers the 44 points an icon is drawn at up to a window zoomed to about 145%.
- More rows come from two places the first lists were thin on: App Store charts by genre, mapped to domains, for app-first and newer products, and biller directories for regional utilities and carriers.
- The directory is part of what the main process loads at startup, 0.46 MB of it with these rows. Loading it once the window is up, or reading it from the server, would give that back; every reader takes it synchronously today.
- WhatsApp Web refuses the in-app browser ([finding](../findings/whatsapp-web-refuses-the-in-app-browser.md)).
- A per-site guide, shipped and kept current, is a separate piece of work: a web app's guide is copied once at set-up, so a shipped one cannot update yet.
