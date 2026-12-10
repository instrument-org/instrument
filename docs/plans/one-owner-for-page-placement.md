# Plan: one owner for where a window's pages are drawn

Status: done.

Where a tab group's web pages stand in a window, which element the window's page stage is in, which side draws its own page panel and which side draws the group's side panel, is decided today by six parties that each fixed one ordering bug. This plan puts the decision in one pure function and its application in one step that runs as hosts come and go, inside the commit that changes them.

## The flow today

- **The window's page stage** (`pageStageAtom`, `tab-surface.ts`) is one element for the window's life that holds `BrowserTabs`: the page panel of the tab up, its edit session, its asks tray. The shell portals `BrowserTabs` into it and moves it (`window-shell.tsx`) in a layout effect, to the `host` of the `slot` fact the tab up says, or to a hidden holder.
- **The slot** is said by the keyboard side's `SideCard` through `useTabSurface("slot", …)` in a layout effect, keyed by the window's tab, read by the shell from `tabSurfaceAtom` a render later. Each surface change renders the whole shell.
- **`takePageHost`** (`group-view.tsx`, from 9c384d045, narrowed in 716509ff9) moves the stage inside the ref callback of the side's next page element, when the side has the keyboard and the stage is in the side's last element, so a tab switch places the next page in the commit that parks the old one. Two writers move the stage, and 716509ff9 is the bug their disagreement caused.
- **A side without the keyboard** draws its own page: `SideCard` says a `PageHost` for `side:<group>` through `usePageHost` (`page-hosts.ts`), a passive effect, into `pageHostsAtom`, which `BrowserTabs` reads and portals a `ComposePagePanel` from into the side's element. Two commits after the side's element mounts, and after a paint when the change did not come from a discrete event.
- **The side panel** is drawn by the keyboard side's tab, or by the side that stays while the keyboard side is still opening (451d1007f), worked out inline in `GroupSides`. With the keyboard side opening and the other side leaving, nobody draws it.
- **A tab's press** (`page-press.ts`, 0c4eb5f34) has the pool stand the pressed guest over the leaving page's slot before React renders (`showInPlaceOf`, a claim of its own), and `BrowserTabs` settles it in a layout effect after its panel's slot has claimed the page (`settlePress`). The press restates where the stage is (`isSideUp: isUp && isOnScreen && isActive && hasKeyboard`) rather than reading it.
- **Holds** (`page-width-hold.ts`, `page-height-hold.ts`) keep a page's size through slides and splits. They size pages; they do not place them, and stay as they are.

## The model

`page-placement.ts`, pure, node-tested:

- Input: each side the window draws, by key (the window's tab, the group, the side): its group is up, its window tab is in front, it has the keyboard, the page tab it has up drawn (its page element mounted), and that element's row slots.
- `placePages(sides)`: the stage stands in the one side that is in front, has the keyboard and has a page drawn, else the holder; every other side whose group is up and that has a page drawn draws its own panel. So the stage is only ever in the keyboard side's element or the holder, and never in a side drawing its own panel.

One controller per window (`PagePlacer`, behind an atom as the stage is) owns the stage, the holder and a stable element per side for that side's own panel, created once and kept for the side's life, so `BrowserTabs` portals into an element it knows at render time. Sides register their page element from its ref callback and their facts from a layout effect; each registration recomputes `placePages` and moves the elements at once, only where a parent differs, so it is idempotent and lands in the commit that changed it, before the stage's panel measures its slot. `BrowserTabs` and the stage's row slots read what the controller decides through `useSyncExternalStore`, which re-renders before paint.

The press stays the pool's: it acts before any render on guests that live outside React's tree, and its settle has to follow the stage panel's own claim in the same commit, which a placement step running as hosts register cannot (settling before that claim parks the arriving guest and drops its focus, `placeGuest`). What changes is that the press reads where the stage is from the controller instead of restating the rule.

The Files viewer's and Quick Look's hosted pages keep `pageHostsAtom`: one host per group, drawn over a file, not part of a side's placement.

## As built

- The model and owner are in `page-placement.ts` (`placePages`, `PagePlacer`, `pagePlacementAtom`); `SideCard` registers its page element and facts, a small `WindowPage` in `window-shell.tsx` portals `BrowserTabs` into the stage and reads its row slots, and `BrowserTabs` portals each side's own panel. the stage carry in `takePageHost`, the shell's layout effect, the `slot` fact, `pageStageAtom` and the side's `usePageHost` are gone.
- The side panel needed no step: since 46cdbf614 an opening side is drawn whole on its first frame, so the keyboard side always draws it and the case 451d1007f covered no longer arises.
- The press reads `holdsStage` from the owner for `isSideUp`.
- The browser tests (`page-placement.browser.test.tsx`) watch the window at every DOM change and every frame through keyboard moves between two page sides, tab switches on each side, and a chat beside a page. They pass on the parent commit too: its passive `PageHost` effects are flushed early by the sync renders its own relays cause, so no wrong state reaches a frame there. They fail when the owner tells its readers in a microtask, gives the stage to a side without the keyboard, or draws no side's own page.
- `tabs:drive` checks placement after every step (`pagesPlaced`) and gains a window reload (`reloadKeeps`) and a tab group switch and a keyboard move taken while the sidebar slides.

## Measurements

`tab-feel` on the MacBook (Apple M5, 10 cores), dev build, visible clean room, 20 page tabs in 4 tab groups, 7 rounds of each action, two runs at each commit, ms as median of `shown` (worst), `blank` being frames showing neither page:

| action | before | before, again | after | after, again |
| --- | ---: | ---: | ---: | ---: |
| switch tab, page awake | 24.9 (35.6) | 21.3 (182.9) | 31.1 (33.8) | 27.2 (37.4) |
| switch tab, page asleep | 73.1 (85.2) | 73.8 (82.7) | 66.6 (78.2) | 69.8 (81.7) |
| switch tab group, page awake | 88.3 (98.5) | 91 (95.7) | 85.6 (94.4) | 89.1 (96.9) |
| open a page beside a chat | 201.2 (270.7) | 243.1 (293.8) | 205.2 (281.2) | 282 (305) |

`blank` was 0 in every round of every switch. The guest's own `placed` for an awake switch was 13.6, 13.4, 12.9 and 18. The awake switch is shown about 6 ms later in both pairs, less than one screencast frame, which seven rounds a side cannot tell from the screencast's frame steps; it is the one number to watch before this lands.
