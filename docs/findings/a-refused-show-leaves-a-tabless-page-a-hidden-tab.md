# A refused show leaves a page with no tab as a hidden tab

**Status:** fixed, checked 2026-12-14.

An agent's page with no tab (a page tab in no group, `apps/studio/src/electron-main/stores/workspace/tabless-pages.ts`) is given its tab before an ask that shows it goes to the window: `actOnTablessPages` in `packages/workspace/src/lib/chat/window-tab.ts` calls `giveTablessPageItsTab` for `show`, `bringAcross`, `step` and `replace`, and the window decides afterwards. When the window then refused the show (the person is working on the side it would open on: "Not shown: the user is working on the right side…"), the page kept the tab it was given, hidden behind on that side, instead of going back to having none.

Seen while driving a chat whose group already had a blank popup up on the right. Nothing was lost: the page was where every agent page went before pages with no tab existed, it listed as a hidden tab, and a later show brought it up.

## The fix

`askWindow` remembers the page it gave a tab for the ask, and when the window answers the show `unshown`, it hands the page back (`WorkspaceConfig.tablessPages.backToNoGroup`). Main applies `pageBackToNoGroup`, which takes the page out of the group as a close would and keeps it as a page tab in no group again, so its group's layout is as it was before the page was given its tab. The tab sequences model checks that layout (`refusedShowUndone`).

Asking the window whether it would show the page before giving it a tab was the other way: it needs the tab in the group to decide, so it would have meant a second window action that adopts and shows together.
