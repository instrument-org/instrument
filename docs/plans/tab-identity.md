# A tab has an id of its own

Status: done.

## Why

A tab has no id of its own. `WindowTab` is `TabHistory & TabVisit` ([`atoms/window.ts`](../../apps/studio/src/client/atoms/window.ts)), so the tab is its current visit and `id` is the visit's: a page's is its guest's session id, which the CDP bridge hands agent-browser as a target id. Every visit (`visitInTab`, `stepTabVisit` in [`tab-history.ts`](../../apps/studio/src/client/components/window/tab-history.ts)) builds a new tab out of the visit and copies by hand what should last, and identity was patched on in three side fields:

- `agentId`, the id agents name the tab by (`agentIdOf`, 54 call sites);
- `stripKey`, the strip's and React's key (55);
- `reopenedFrom`, the ids it had before each reopen (`reopenedTab` in [`tab-model.ts`](../../apps/studio/src/client/components/window/tab-model.ts)).

Lookups OR them three different ways (`isTabNamed`, `agentNamedTab` in [`hosted-page.ts`](../../apps/studio/src/client/components/window/hosted-page.ts), a plain `tabs.find((t) => t.id === id)`), and each transition decides by hand which tab-life fields survive. The live bug: the agent replacing its own scratch page with a file or an app screen (`replace` in `use-openers.ts`) drops `openedBy`, so the tab then counts as the person's ([review finding P](../reviews/2026-12-12-outgrown-structures.md)). The fixes so far, each for one transition: `002cb9bcd`, `93c777f5c`, `9141afa80`, `574b09259`, `aec8cd543`, `167c2aae2`, `54fbf1c9d`, `5510811ec`, `31a3314b4`.

## The shape

A tab has a permanent `id`, minted once as it opens and kept through every visit, back and forward, a page becoming its file's tab and back, a move between groups or windows, and a close and reopen. What it shows is a visit, with an id of its own, `visitId`.

```ts
/** What a tab shows, and the id the visit goes by. */
type TabVisit =
  | (Omit<BrowserTab, "id"> & { kind: "page"; visitId: string }) // visitId: the guest's session id
  | { history?: ScreenHistory; href: string; kind: "screen"; visitId: string };

/** What describes the tab, whatever it shows. */
interface TabLife {
  future?: TabVisit[];
  group?: string;
  id: string;
  movedFrom?: string;
  openedBy?: ChatId;
  past?: TabVisit[];
  promptedAt?: number;
  reopenedFrom?: string[]; // read only, see below
  shownToPerson?: true;
  side?: 1;
  signIn?: {...};
}

// On the tab, visitId is left out while the tab shows its first visit.
type WindowTab = TabLife & (TabVisit with visitId optional);
```

Flat fields, the visit's id renamed, rather than a nested `tab.visit`: nesting moves every read of `tab.url`, `tab.href` and `tab.kind` (several hundred, across about a hundred files) for no gain in what the types say, while keeping `tab.id` as the tab's leaves every read that means the tab (most of them: the strip, the ops, the lookups, `up` and `focused`) as it reads now. `BrowserTab` keeps its `id`, the id a page opens under, which is a new tab's own id.

A visit is built by construction, not by a copy list: `visitInTab(tab, visit)` is `{ ...lifeOf(tab), ...visit, past, future }`, where `lifeOf` picks the `TabLife` keys by a list the type checks (`satisfies Record<keyof TabLife, true>`), so a field added to `TabLife` survives every visit without anyone touching a transition. A visit kept in `past` or `future` is only a `TabVisit`, so stepping back restores what the tab showed and never what it was.

A tab's first visit goes by the tab's id, and the tab then carries no `visitId`: `visitIdOf(tab)` is `tab.visitId ?? tab.id`, and a visit stepped back to whose id is the tab's drops the field again. A tab that never went anywhere has one id for both, and a page's CDP target id is its tab's id until the tab visits something else. Nothing reads that equality: the guest is always found by `visitIdOf`. Leaving the field out of a first visit is what keeps a tab without `agentId` the same record through the migration, and the several hundred tab literals in tests as they are.

What reads the visit's id, and nothing else does:

- the guest: `browserTargetOf(visitIdOf(tab))`; the page registries a guest is keyed by (pressed, used, waiting, loading), `TabGuestOpen`, main's `tab-guests.ts`, the browser view manager, and an op that names a page by its guest (`popupClosed`, `pageBecameDownload`), which finds the tab by `visitIdOf`;
- React's key for what a side draws, so a new visit is drawn afresh as it was; a screen's router stays keyed by the tab's id and is made again when the tab's visit changes (`use-group-tab-routers.ts`);
- a file tab's drawn page: `hostGroupOf` names the file tab by its id, now permanent. A hosted page's record gets its own tab id, minted by the window that asks `pageBecomesFile` and passed in the op's arguments, since the page's visit id can be the file tab's own id; `useHostedPage` answers the page's guest beside its record's id.

Guest-keyed functions are left taking `string` where they did: the reads were found by every `browserTargetOf(` and `parseBrowserTargetId(` call, not by the compiler.

`agentId` and `stripKey` go: the tab's `id` is both. `reopenedFrom` stays as a read-only field on tabs migrated from it, since a reply link written before `574b09259` (when a reopen gave a tab a new id) can name an id that only that list has; a reopen keeps the tab's id and mints only a new `visitId`, and adds to it only where a tab open already has that id (a tab on the closed list twice and reopened from both), which comes back under its new visit's id (`withFreeIds`).

## One lookup

`tabNamed(tabs, id)` in `tab-model.ts` replaces `isTabNamed`, `agentNamedTab` and the hand-rolled finds that mean "the tab this id names", in this order:

1. a tab of a strip (no hosted page) whose `id` is the id;
2. one whose current `visitId` is the id, which an earlier build handed out as the tab's id while the tab stood at that visit;
3. a hosted page whose `visitId` is the id: the file tab that draws it, as `agentNamedTab` does now;
4. a tab whose `reopenedFrom` has the id.

## Agents and the CDP bridge

Agents name a tab by `tab.id`, the id they already held through `agentIdOf`. The id-to-guest mapping is already in one place on each side and stays there: the window's answer pairs each page tab's `id` with its `targetId` (main's `agent-tab-asks.ts` and `agent-tab-reads.ts`, the window's `agentPageOf` in `hosted-page.ts`, which for a file tab is its drawn page's guest), and the workspace's `chatPageTabs` reads that pair, which the bridge's `Tab` keeps as `tabId` and `targetId`. agent-browser only ever sees `tabId` as a target id, so a tab whose guest changes (a page, its file, the page again) keeps one target id for the agent. The change there is `targetId: visitIdOf(tab)` where it said `tab.id`.

## The kept tabs

The tabs are kept under `tab-groups.v3/<group>` (the `groups` file, and each window's own file for its hosted pages), a window's closed list under `app-tabs.v2` (each closed entry carries its tabs in `groupTab` and `groupTabs`), the closes waiting for a window under `closes-waiting.v1` in `layout`, and each window's list of its groups under `tab-group-list.v2`. All four change keys: `tab-groups.v4`, `app-tabs.v3`, `closes-waiting.v2` and `tab-group-list.v3`.

The list moves too, though its shape does not change, so that a build on the old keys and one on the new never see each other's tabs: an older build sweeping a listed group whose tabs it cannot find would otherwise drop it from the list both read.

Main migrates each kept file once, as its store opens and before any window reads it (`moveKeptTabs`, beside `copySharedSidebarOpen` in `electron-main/stores/workspace/kept-state.ts`, over `movedTabKeys` in [`tab-ids-migration.ts`](../../apps/studio/src/electron-main/stores/workspace/tab-ids-migration.ts)): where a file has none of the new keys, every old key it has is read, converted and written under its new key, and the file is marked moved (`tab-ids-moved.v1`), so a new key later emptied in use, as `closes-waiting.v2` is, never brings the move back. The old keys are left as they are. The conversion of each tab, a pure function with its own tests:

- `id` becomes `agentId ?? id`, the id agents already hold, so an id in an existing chat names the same tab;
- `visitId` is the old `id`, where the two differ;
- each `past` and `future` visit's `id` becomes its `visitId`;
- `agentId` and `stripKey` go; `reopenedFrom` stays;
- a member's `up` and `lead` naming a tab by its old id name it by its new one;
- a hosted page's group, `page:<old id of its file tab>`, is named for the tab's new id, from a map of old to new ids over every kept file, since the page is in the window's own file and the tab in `groups`. The page record an earlier build kept under the id agents held, which the file tab now takes, takes the file tab's old id instead, the id the tab's visit goes by.

Deterministic, and safe to run twice: a file with a new key is never migrated again.

Records are never rewritten. An id written into a chat's records before the migration (a reply's tab link, the reopen line's recorded tabs from `54fbf1c9d`, a change note's tab, an `openedTabs` entry) is either `agentIdOf(tab)`, the migrated tab's `id`, or an id the tab had at an earlier visit or before a reopen, which `tabNamed` finds by `visitId` or `reopenedFrom` as `isTabNamed` and `agentNamedTab` find it today. An id that names nothing today still names nothing.

### Going back to an older build

An older build reads only the old keys, which keep the tabs as they stood the first time the new build opened the workspace: it opens those, and nothing opened or closed since. Back on the new build, the new keys come back as that build left them, and the older build's changes are not seen. At worst, where the old keys were never written (a workspace that first opened on the new build), an older build finds no tabs and starts with a new one.

## The tabless pages fold in

A page an agent opens with no tab (`open-tabless-page.ts`, `window-tab.ts`, `capabilities/window.ts`; `418e2d489`, `8b88dc592`, `3e7b073d5`) becomes an ordinary page tab with no group, the kind the tab model already keeps under `tab-groups.v4/-` ([`tabless-pages.ts`](../../apps/studio/src/electron-main/stores/workspace/tabless-pages.ts)): kept by an op once the workspace has made and loaded its page, listed for its chat by `openedBy`, given a group by the op that adopts it (`adoptPageBesideChat`), and gone with its guest; a launch removes every one left. That removes the workspace's in-memory list. The `tabless` flag on records already written stays readable. It goes after the id rebuild, as commits of its own, since it needs the permanent id (the page keeps its id as it gets a group) and would make the rebuild unreviewable folded into it.

## Commits

1. This plan.
2. Tab-life fields survive every visit by construction (`TabLife`, `lifeOf`, `visitInTab`, `stepTabVisit`, `pageBecomesFile`, `pageTakesOver`), with the test that the agent's `replace` keeps `openedBy`, which fails on the code before it. No id changes yet.
3. The migration, as a pure function over kept values with its tests, not yet called.
4. The permanent id: `visitId`, `agentId` and `stripKey` gone, `tabNamed`, the new keys and the migration called at store open, tests that an id an agent holds names the tab after page to file to page, a close and reopen, and a move between groups; `tab-sequences.ts`'s identity rule reading `id`. Review P's status set in this commit.
5. The tabless pages as tabs with no group, as their own commits.

Review Q (one close or reopen changing three values with two owners) is not fixed by this: a reopen keeping the tab's id leaves the three asks and the repair after them as they are.

## Checks

`tab-sequences.test.ts` at a high count, `check:types` for both packages, the studio and workspace unit tests, the browser tests of any drag or pointer code touched, and `tabs:drive` against a running app before this lands.
