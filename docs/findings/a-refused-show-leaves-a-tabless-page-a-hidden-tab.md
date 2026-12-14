# A refused show leaves a page with no tab as a hidden tab

**Status:** fixed, checked 2026-12-14.

An agent's page with no tab (a page tab in no group, `apps/studio/src/electron-main/stores/workspace/tabless-pages.ts`) is given its tab before an ask that shows it goes to the window: `actOnTablessPages` in `packages/workspace/src/lib/chat/window-tab.ts` calls `giveTablessPageItsTab` for `show`, `bringAcross`, `step` and `replace`, and the window decides afterwards. When the window then refused the show (the person is working on the side it would open on: "Not shown: the user is working on the right side…"), the page kept the tab it was given, hidden behind on that side, instead of going back to having none.

Seen while driving a chat whose group already had a blank popup up on the right. Nothing was lost: the page was where every agent page went before pages with no tab existed, it listed as a hidden tab, and a later show brought it up.

## The fix

`askWindow` remembers the page it gave a tab for the ask, and when the window answers the show `unshown`, it hands the page back (`WorkspaceConfig.tablessPages.backToNoGroup`). Giving the page its tab (`adoptPageBesideChat`) answers its group as it was before and after (`PageGivenGroup`), which main remembers; `pageBackToNoGroup` puts that group back exactly as it was (its tabs and sides, what each side had up, the keyboard's side, `chatSide`) and the page in no group, as one change. A close is not the inverse: a page that came up over another side's tab would hand that side to the tab after it, and one that took the place of a blank New Tab alone on its side would take the side with it. Once anything in the group has changed since (the person picked a tab, say), it leaves the page where it is, a tab behind in the group. The tab sequences model checks the kept tabs come back as they were (`refusedShowUndone`).

The window refuses a show only when the page would not come up on the side with the keyboard, so in the running app the refused page went in behind on that side: the cases a close got wrong (a page placed in front across from the chat, or in a blank New Tab's place) are ones the window shows. The exact restore holds for them either way.

Asking the window whether it would show the page before giving it a tab was the other way: it needs the tab in the group to decide, so it would have meant a second window action that adopts and shows together.
