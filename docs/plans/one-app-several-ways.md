# Plan: one app with every way in

Status: done. Built (`84af3dc7f5`, `b7f266e9c8`, `1c9730c4aa`, `b95563535f`): an app's record can have further ways beside the one it was set up on, a chat picks between them and asks for one it lacks, a key can go to a second address of its service, and the app's page and cards show each way. Asana, Figma, GitHub, Todoist and Typeform have an `api` in the directory; how to write one for another service whose tools lack a common job is in [how the directory decides what to list](../architecture/app-directory-listing.md#how-a-row-is-written). The runs below predate the final wording of the offers and refusals (`697645e1b7`).

Where an app is one type (a server's tools, an API, a site, a command), every request is held to the type it was set up on. A service whose tools leave something out is then either worked on its site, or set up a second time as a second app, and nothing says its API is there. Where a key goes to one address, a service that takes files at another (`uploads.github.com`) can't be sent one.

Here an app is a service the person connected, and its **ways** are how it is reached. This is the part [an app has ways to connect](app-ways-and-steps.md) leaves out: that plan gives a service a list of ways to connect and picks one of them for the app.

## The model

- A way is a manifest as it is today, so nothing that sets up, tests or connects an app changes. `api` is an API and `tools` a server; an app can have more of either under any other id (`acme.reports`). `site` and `command` are no way's: a service's site is beside every way, and its command line is an app of its own.
- The way the app was set up on stays the app's own setup. Each further one is a record beside the app's in the same store, its setup alone ([synced stores](../architecture/synced-stores.md#apps)). The app has the one guide.
- A way's name is the app's with its id after a dot: `asana.api`. Its key or tokens, its connection on each computer, its pace and its guide's hand-off are kept under that name (`app-ways.ts`).
- A directory entry's `api` is the API offered beside the service's tools: what it adds, its address, where its key is made, and its endpoints and conventions. `hosts`, there or on an API's interface, names the service's other addresses that take the same key, each an origin.

A build that knows no ways reads the app's own record as it always did and goes on using the app's own setup. A new manifest type or a list in place of the setup would show those builds a broken app.

## Where a key may go

The setup's own origin, an address the directory lists on the service's own site, and an address the person allowed on a card of its own, with no pasting of the key again: [where an app's key goes](../architecture/agent-sandbox.md#where-an-apps-key-goes).

## What a chat reads

- `instrument app tools asana` ends with what else reaches the service: each other connection, the API to ask for, and the site. It goes to stderr, since a listing is often filtered (`| rg`) and the tool that is missing is why it was read.
- `instrument app request asana ...` uses the app's API where it has one, and otherwise says why there is none, what does work, and the one step that would connect it, as a command that works as printed. `reachFor` (`lib/apps/reach.ts`) decides both, for a chat and for a task, which is told to name what it needs in place of any step only the chat has.
- `instrument app guide asana.api` prints the endpoints and conventions the directory has for an API not added yet, and ends with what connecting it takes. It sets nothing up. The offer and the refusal name it, since the phrase they carry is a part of what the API adds.
- `connect_app` takes an app, a service of the directory nobody has set up, a way (`asana.api`) or the site (`asana.site`), and sets up what is missing before it asks.
- The guide handed over before the first request says which other addresses the key goes to.
- A request to any other address is refused, with the `connect_app` call that asks the person for one the service's docs name.

## What the runs showed

Claude Haiku 5.5, stand-in services, the cases in `evals/cases/app-ways.ts`. Before is the same cases with one type per app.

| Case | Before | With ways |
|---|---|---|
| A repeating reminder the tools can't set, with the API in the directory | 0 of 3 | 2 of 3, then 6 of 6 |
| A photo that goes to a second address, listed in the directory | 0 of 3 | 3 of 3 |
| The same, named only in the app's guide | 0 of 3 | 4 of 4 |
| A job that takes the tools and the API, both connected | 3 of 3, as two apps | 3 of 3, as one |
| A job the tools do by themselves | 3 of 3 | 3 of 3 |

- The one miss with ways read the offer and told the person about the API without asking for its key, unsure whether it was set up. The offer then said there is nothing to do first, and the next six runs all worked.
- The runs in the table read a wording of the offer that did not name the guide command.
- Three runs per case say the mechanism works, and are too few for a rate.
- A smaller change was tried beside it: today's types, and one line in the tools listing with the command that sets the API up as a second app. It set the reminder in 3 of 6, and each of those left the service as two apps. Two of its three misses distrusted the local address the stand-in has, which a real service's would not be, so the gap between it and ways is smaller than the counts.
- Two connected apps of one service did as well as one app with two ways. What the runs show is worth having is the offer and the second address; one app is worth having for the person, and for keeping the two from being read as two accounts.
- The job the tools do took as many steps either way and never asked for the API. `app-site-for-what-tools-lack` and `app-tools-cover-it` passed 3 of 3 each with ways, and `app-upload-form` once.

## How many services gain

Of 1,709 services in the directory, 1,402 are reached only by their site and stay as they are. Of the rest, five have the `api` an offer is made from: Asana, Figma, GitHub, Todoist and Typeform. So the record alone changes little until more entries say what their API adds.

- **Asana**: its server's 44 tools read attachments and add none; its API takes one at `POST /attachments`.
- **GitHub**: its server's release tools only read; its API makes a release, and the files go to `uploads.github.com`. The key page the directory links asks for write access to contents, which a release needs.
- **Stripe**: its tools have a general read and write over the API, so a second way adds little beyond file uploads at `files.stripe.com`.

Vendors are closing the gap from their side, so an entry earns its API row by a job its tools can't do.

## What gets worse

- A second way is a second sign-in: a key beside a sign-in, possibly for another account than the first. The apps list marks an app whose connections here are signed in as different accounts, and nothing stops it.
- A chat has more to choose from: every listing of a server's tools ends with one to three more lines, for the many services with no second way too.
- A card that asks only about an address is one more kind of card.
- "Asana is connected" no longer says what a chat can do there, so its page shows each way and disconnects one.
- On a build before this, a further way is not there and the card for an address reads as the app connected, and nothing says so.

## What stays as it is

X keeps its own path, since its tools run on the Grok plan and not on a connection of the app's. GitHub's command line stays an app of its own: it is connected by a go-ahead for a sign-in the computer already has. An app that has connected nowhere still moves to its site (`asana.site`, `webChosen`), since there is nothing yet for the site to be beside.

## What is left

An `api` in the directory entry of each service whose tools leave out a common job, with its `hosts` where the service's docs name a second address for the same key, as Stripe's do. A service that bars people's own keys (`barsUserKeys`) gets none.
