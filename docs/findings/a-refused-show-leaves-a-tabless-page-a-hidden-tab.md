# A refused show leaves a page with no tab as a hidden tab

**Status:** open, last checked 2026-12-14.

An agent's page with no tab (a page tab in no group, `apps/studio/src/electron-main/stores/workspace/tabless-pages.ts`) is given its tab before an ask that shows it goes to the window: `actOnTablessPages` in `packages/workspace/src/lib/chat/window-tab.ts` calls `giveTablessPageItsTab` for `show`, `bringAcross`, `step` and `replace`, and the window decides afterwards. When the window then refuses the show (the person is working on the side it would open on: "Not shown: the user is working on the right side…"), the page keeps the tab it was given, hidden behind on that side, instead of going back to having none.

Seen while driving a chat whose group already had a blank popup up on the right. Nothing is lost: the page is where every agent page went before pages with no tab existed, it lists as a hidden tab, and a later show brings it up.

## What would resolve it

- Ask the window whether it would show the page before giving it a tab, or make giving the tab and showing it one window action, so a refusal leaves the page with no tab.
- A page with no tab is an ordinary tab in no group, and giving it its tab sets its group, so the window refusing the show could set its group back to none (one more op beside `adoptPageBesideChat`).
