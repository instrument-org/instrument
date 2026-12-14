# Plan: a Getting started project

Status: done. Built, with an open question at the end.

Every person gets, once per workspace, a project called Getting started holding a few named tab groups, each one new chat with a request typed in it and not sent. Someone new gets it as setup finishes, with the window on the first group; someone already using the app gets it at launch, quietly, with the group up left up.

## What is made

- **The project**: "Getting started", over `Projects/Getting started` in the Instrument folder, marked with the projects' `plant` icon on `deep-teal`, pinned as a well on this computer. The person owns it and can delete it. Its `AGENTS.md` says the project is for trying Instrument and that a chat here, when it finishes, suggests another of its groups by name (the names made are listed), and, for each demo group, the path of the steps its chat reads first under `$INSTRUMENT_PROJECT`, which a chat's shell sets to the project's folder on whichever computer it runs.
- **The groups**, top to bottom: "Set up my apps" while this computer's To set up list has anything on it; "Watch a browser demo"; "Plan a weekend away", a weekend page near the person, whose place the chat can get from the location card; "Tidy my Downloads"; and, while the Scheduled Chats feature is on, "Watch a web page", whose words leave the page and what to look for in brackets for the person to replace (the chat asks for any left in), then checks it every morning and speaks up only when that changes, so it needs no app set up and a run on its own touches no file. The cap in `groups-for-picks.ts` fits them all. Each is a tab group named for it, listed in the project's well, holding one new chat on its own draft, filed under the project (`project:` in the draft), so the chat sent from it reads the project's instructions.
- **Every word** is in one file, [`content.ts`](../../apps/studio/src/electron-main/getting-started/content.ts): the name, mark, instructions and groups. [`groups-for-picks.ts`](../../apps/studio/src/electron-main/getting-started/groups-for-picks.ts) reads it.
- **The demos**: the browser demo group works through the practice page in [`pages/`](../../apps/studio/src/electron-main/getting-started/pages), with an `INSTRUCTIONS.md` for its agent. [`demos.ts`](../../apps/studio/src/electron-main/getting-started/demos.ts) says what it copies into the project's folder (`Practice page/`). Four more demos (a tour of Instrument, a side-by-side comparison run as tasks, a shoebox of receipts sorted into a spending page, and a Set me up interview) were cut after reviews; their pages are in git history. Make again in a workspace that has their groups closes those groups and takes back their unsent drafts, as it does every group it made last time, and leaves their files in the project's folder. A packaged build carries `pages/` under resources (`getting-started-pages`); development reads the source folder. The first time, a file or folder already at the top of the project's folder is left alone; Make again copies every shipped file over its copy, and neither takes away a file the demos do not ship.

A named tab group whose one tab is a new chat on a draft is one sidebar row, its name alone (`leadsWithName` in `group-row-lines.tsx`). Getting started names each group for its draft (`GroupOwn.namedForDraft`): once the chat starts from it, the name goes and the row is the chat's, its title, last reply and work under way (`draft-names.ts`). A name the person or an agent gives the group is its own and stays.

## When

[`make-getting-started.ts`](../../apps/studio/src/electron-main/getting-started/make-getting-started.ts) waits for the copier's first look (so a workspace another computer already made it in reads as made) and for setup's state to settle, then makes it once setup is down: at launch, and after each `setup.answer` and `setup.finish`. A launch that began with setup never finished is someone new, whose window comes up on the first group. Under `SKIP_ONBOARDING` (fixtures and clean rooms) it is never made on its own.

Main makes the project and the drafts, records it, then asks a window to list the groups (`listGettingStarted`), keeping the ask in the `layout` kept file (`getting-started-groups.v1`) until a window answers (`window.gettingStartedListed`), so an ask made with no window open, or just before a quit, is listed by the next window. Tab groups are per computer; a second computer on the workspace reads the record and makes none.

## Made once

The record is a key in a synced store of its own, `onboarding` ([`made-once.ts`](../../apps/studio/src/electron-main/getting-started/made-once.ts), [synced-stores.md](../architecture/synced-stores.md#onboarding)):

```jsonl
{"t":"set","seq":0,"at":"2026-12-11T12:22:11.540Z","device":"dev_56446FWA","key":"getting-started","value":{"drafts":["01M9JGVHTJQYXMX0PRP31D3M7M","01M9JGVHTJFCH4VG06RNY93N51"],"project":"prj_FFX3M9TEB5EHNMQHKGFEKHRS1G"}}
```

The key being there is what says made; a value this build cannot read still does. Deleting the project, closing the groups or deleting the drafts leaves it. A store of its own rather than a key in `projects`, whose readers take every key as a project's id: an older build never opens `onboarding` and its copier passes over the file.

## Making it again

The debug App states page's "Make Getting started again" (Setup section), or `scripts/studio-drive rpc setup.dev.makeGettingStartedAgain '{}'`, makes it fresh from the content file: the project made last time back in use with its instructions written again (a new one where it is gone), the demos' files copied fresh, new drafts and groups, and the window closing the groups showing last time's drafts. Those drafts, where never sent, go two seconds after the window answers, once no box is writing into them. Running it twice leaves one set. The `finished` scenario is someone already using the app, for the launch path.

## Open questions

- The record is written before a window lists the groups; the kept ask covers a quit before then, but a failure between making the drafts and recording leaves drafts with no groups.
