# Plan: one owner for where a window's pages are drawn

Status: open. Nothing built yet.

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
- `sidePanelSide(...)`: the keyboard side draws the group's side panel, or, while that side is still opening, a side that stays; never no side.

One controller per window (`PagePlacement`, behind an atom as the stage is) owns the stage, the holder and a stable element per side for that side's own panel, created once and kept for the side's life, so `BrowserTabs` portals into an element it knows at render time. Sides register their page element from its ref callback and their facts from a layout effect; each registration recomputes `placePages` and moves the elements at once, only where a parent differs, so it is idempotent and lands in the commit that changed it, before the stage's panel measures its slot. `BrowserTabs` and the stage's row slots read what the controller decides through `useSyncExternalStore`, which re-renders before paint.

The press stays the pool's: it acts before any render on guests that live outside React's tree, and its settle has to follow the stage panel's own claim in the same commit, which a placement step running as hosts register cannot (settling before that claim parks the arriving guest and drops its focus, `placeGuest`). What changes is that the press reads where the stage is from the controller instead of restating the rule.

The Files viewer's and Quick Look's hosted pages keep `pageHostsAtom`: one host per group, drawn over a file, not part of a side's placement.

## Steps

1. `tab-feel` gains a split opening beside a chat; baseline taken on the MacBook at the parent commit.
2. The pure model and its node tests.
3. The controller; `SideCard`, the shell and `BrowserTabs` move to it; `takePageHost`, the shell's layout effect, the `slot` fact and the side's `usePageHost` go. The press reads the controller.
4. `GroupSides` draws the side panel from `sidePanelSide`.
5. Browser tests for the invariants, each watched failing on the parent commit; `tabs:drive` checks placement after every step and gains a relaunch and steps taken mid-slide.
6. Measure again; `windows.md` gets the model; this plan is done.

## Measurements

`tab-feel` on the MacBook dev build, visible, 20 page tabs, 7 rounds, before and after: a switch to an awake and to a sleeping page tab, a tab group switch, and a split opening beside a chat, as median `placed` and `shown`, and `blank` (any frame neither page). Kept: no bare frame, an awake switch shown about 61 ms after the press.
