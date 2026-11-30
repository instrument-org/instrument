# Popular websites are rows in the app directory

Date: 2026-11-30

Supersedes the "long tail" paragraph of [the app directory plan](../plans/app-directory-uplift.md), which called for about 30 browser-only rows and no row per site.

## Context

The directory began as a list of services with an MCP server or an API, so it lists what vendors built for agents: its largest category is Developer tools, and it had no store, airline, bank, streaming service or utility. Those are the services people use at home, and most give a personal account no API at all. The app already works any site a person is signed in to in its browser, as a web app (`type: "web"`), and a chat can set one up by hand. Without a row, nothing offers the service on the Apps page, a search for its name finds nothing, and the agent is told the directory does not know it.

## Decision

- A website people sign in to and do things on gets a row of its own, as a web app: no `interfaces`, a `home`, and a `signIn` page where the home page signed out is not one.
- A website's row looks like every other row. Nothing on the Apps page or an app's page marks it as a website; how an app is reached is on its page.
- New categories hold them: Shopping, Travel, Food & delivery, Entertainment, Social, and Home & bills, after Money. Banks and cards go under Money. A build older than a category drops the served rows in it and keeps its own, so a category ships in a release before its rows matter there.
- Candidates come from openly licensed lists of sites that have accounts (2fa.directory, JustDeleteMe, Apple's password-manager-resources, Station's manifests, Ferdium's recipes), ranked by the Chrome UX Report's US rank bucket. A row is written by hand or by an agent from the site's own pages, never copied from a list's description.
- A website's `rank` is its US rank bucket divided by 100 (10 for the top 1,000, 50 for the top 5,000), which places a household site among the directory's most used services.
- Its suggestions are questions about the person's own data on the site ("Which orders arrive this week?"), the same rule as every row's.
- Services that move money or hold health records are listed and never featured, as the plan already says. Government services and health portals wait for categories of their own.
- The agent is told of websites by count. A chat's context names the services the directory reaches directly and says how many websites it lists besides (`buildAppsContextText`), and a listing nobody narrowed gives each category's websites by id on one line (`isWebsiteEntry`), since a line each ran past what a command's output keeps.

## Alternatives

**About 30 browser rows and an "Any website" card.** The earlier plan. It keeps the directory short, and leaves most household names unlisted: a person who types a store's name gets an offer to set something up, which reads as the app not knowing the store.

**A mark on website rows** (a word or a globe). It tells a person how the app is reached before they open it. Nothing they do next differs, and it would mark more than half the directory once the rows are in.

**A catalog on the server, searched on demand.** It scales past what a checked-in file should hold and is where this likely goes. The seed works at a few hundred rows, so the rows ship in it first.

## Open

- The bundled icons grow with the rows: about 28 KB each as App Store artwork at 256 px.
- WhatsApp Web refuses the in-app browser ([finding](../findings/whatsapp-web-refuses-the-in-app-browser.md)).
- A per-site guide, shipped and kept current, is a separate piece of work: a web app's guide is copied once at set-up, so a shipped one cannot update yet.
