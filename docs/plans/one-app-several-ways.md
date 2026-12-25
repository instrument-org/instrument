# Plan: one app with every way in

Status: open. A spike that runs: an app's record can have further ways beside the one it was set up on, a chat picks between them and asks for one it lacks, and a key can go to a second address of its service. A chat reads and asks for all of it, and its cards work on it. The app's page and what is left of the removals below are not built.

An app is one type today: a server's tools, an API, a site, a command. The type is chosen when the app is set up, and every later request is held to it. A service whose tools leave something out is then either worked on its site, or set up a second time as a second app, and nothing says its API is there. A key goes to one address, so a service that takes files at another (`uploads.github.com`) can't be sent one.

Here an app is a service the person connected, and its **ways** are how it is reached. This is the part [an app has ways to connect](app-ways-and-steps.md) leaves out: that plan gives a service a list of ways to connect and picks one of them for the app.

## The model

- A way is a manifest as it is today, so nothing that sets up, tests or connects an app changes. `api` is an API and `tools` a server; an app can have more of either under any other id (`acme.reports`). `site` and `command` are no way's: a service's site is beside every way, and its command line is an app of its own.
- The way the app was set up on stays the app's own setup. Each further one is a record beside the app's in the same store, its setup alone ([synced stores](../architecture/synced-stores.md#apps)). The app has the one guide.
- A way's name is the app's with its id after a dot: `asana.api`. Its key or tokens, its connection on each computer, its pace and its guide's hand-off are kept under that name (`app-ways.ts`).
- `hosts` on an API's directory interface names the service's other addresses that take the same key, each an origin.

A build that knows no ways reads the app's own record as it always did and goes on using the app's own setup. A new manifest type or a list in place of the setup would show those builds a broken app.

## Where a key may go

The setup's own origin, an address the directory lists on the service's own site, and an address the person allowed on a card of its own, with no pasting of the key again: [where an app's key goes](../architecture/agent-sandbox.md#where-an-apps-key-goes).

## What a chat reads

- `instrument app tools asana` ends with what else reaches the service: each other connection, the API to ask for, and the site. It goes to stderr, since a listing is often filtered (`| rg`) and the tool that is missing is why it was read.
- `instrument app request asana ...` uses the app's API where it has one, and otherwise says why there is none, what does work, and the one step that would connect it, as a command that works as printed. `reachFor` (`lib/apps/reach.ts`) decides both, for a chat and for a task, which is told to name what it needs in place of any step only the chat has.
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
- Three runs per case say the mechanism works, and are too few for a rate.
- A smaller change was tried beside it: today's types, and one line in the tools listing with the command that sets the API up as a second app. It set the reminder in 3 of 6, and each of those left the service as two apps. Two of its three misses distrusted the local address the stand-in has, which a real service's would not be, so the gap between it and ways is smaller than the counts.
- Two connected apps of one service did as well as one app with two ways. What the runs show is worth having is the offer and the second address; one app is worth having for the person, and for keeping the two from being read as two accounts.
- The job the tools do took as many steps either way and never asked for the API. `app-site-for-what-tools-lack` and `app-tools-cover-it` passed 3 of 3 each with ways, and `app-upload-form` once.

## How many services gain

Of 1,709 services in the directory, 1,402 are reached only by their site and stay as they are. Of the 283 with tools, 13 also list an API, 3 of those say where its key is made (Asana, GitHub, Resend), and 2 have the guide and test an offer needs (Asana, GitHub). So the record alone changes little until entries say more, and an API's row is the thing to add.

- **Asana**: its server's 44 tools read attachments and add none; its API takes one at `POST /attachments`.
- **GitHub**: its server's release tools only read; its API makes a release, and the files go to `uploads.github.com`. The key page the directory links asks for read access to contents, which can't make a release.
- **Stripe**: its tools have a general read and write over the API, so a second way adds little beyond file uploads at `files.stripe.com`.

Vendors are closing the gap from their side, so an entry earns its API row by a job its tools can't do.

## What gets worse

- A second way is a second sign-in: a key beside a sign-in, possibly for another account than the first. The apps list marks an app whose connections here are signed in as different accounts, and nothing stops it.
- A chat has more to choose from: every listing of a server's tools ends with one to three more lines, for the many services with no second way too.
- A card that asks only about an address is one more kind of card.
- "Asana is connected" no longer says what a chat can do there: its page has to show each way, and disconnecting one.
- On a build before this, a further way is not there and the card for an address reads as the app connected, and nothing says so.

## What a full build removes

- `switchWayIn`, `byKey` and `onSite`: connecting another way adds it.

X keeps its own path, since its tools run on the Grok plan and not on a connection of the app's. GitHub's command line stays an app of its own: it is connected by a go-ahead for a sign-in the computer already has. An app that has connected nowhere still moves to its site (`asana.site`, `webChosen`), since there is nothing yet for the site to be beside.

## Steps

1. Second addresses alone (`hosts`, `keyOrigins`), with directory rows for the services whose docs name one: GitHub's is in, and Stripe, Box and Airtable have one.
2. The further ways' records, the request that picks one, and the offer, for entries that list an API with a key page and a guide.
3. The app's page: each way with its account and Disconnect, and the addresses a key goes to.
4. The removals above. Nothing stored moves: an app on its site gains its server's tools as a way beside it.
5. Directory entries: an API row for each service whose tools leave out a common job.
