# Tab service

Reviewed: `c10ea9624^..8d3fcde43`

The refactor that moved every tab into the main process (`docs/plans/tab-service.md`, steps B to E), read by two reviewers with no history: one the main-process half (the tab service, guests, the window out of sight, agent asks, the closed list kept in main, memory discards), the other the window half (commands and mirroring, the open ask and its table, the closed list in the window, kept screens).

## Findings

### A. Window › Reopen Closed Window brings back another window's closed tab

- Status: fixed `e9af93fdb`
- Where: [index.ts:117](/apps/studio/src/electron-main/menus/index.ts#L117)
- What: the menu item called ⇧⌘T's action, which reopens whatever closed last over every window. With a tab closed after the window, it reopened that tab and left the window closed; a window an earlier build closed has no time and lost to every timed close.

### B. An agent's waiting closes can be lost by the window that takes them

- Status: fixed `7525c92f1`
- Where: [kept-state.ts:530](/apps/studio/src/electron-main/stores/workspace/kept-state.ts#L530)
- What: closes kept for the next window were taken by a spare window, whose tabs adoption writes over; a window with no tabs saved read them back as its fresh default with an empty closed list and its first write took them off disk; and `putOnClosedList` dropped a close for an open window that had never saved its tabs.

### C. Main's rewrite of a window's tabs can cross the window's own write

- Status: fixed `74fde6e15`
- Where: [app-window.ts:1054](/apps/studio/src/electron-main/windows/app-window.ts#L1054)
- What: `putOnClosedList` tells a window its closed list over main's last stored copy of its tabs, so a strip change on its way shows the older tabs for one round trip before `mergedClosed` corrects it. `forgetClosedSince` and `mergeAllWindows` tell a window its whole tabs with no merge, so a write crossing them is lost; both start from a menu or settings.
- Note: the closed-list property in `tab-mirrors.test.tsx` (`320632dea`) then found the same root cause dropping a person's close, and bringing a reopened close back, when an agent's close crossed the window's write; main now tells a window only the entries it adds or takes off.

### D. The plan describes revision numbers the code does not have

- Status: fixed `803767fc2`
- Where: [tab-service.md](/docs/plans/tab-service.md)
- What: "How a change travels" said each change has a revision and a window that misses one asks for the whole state. Changes carry the ask they answer over ordered IPC, every ask is answered, and nothing re-syncs, which is enough.

### E. A group an agent closes stays in the sidebar of the window that lists it

- Status: fixed `71feb7da5`
- Where: [tab-groups.ts:1315](/apps/studio/src/client/components/window/tab-groups.ts#L1315)
- What: main drops the group's tabs on an agent's close of the group or of its last tab, and nothing took it off the window's list: the window's upkeep ran only on a new address. The group stayed as a row with no tabs, the window standing on it when it was up, until the next screen opened landed in it. Seen in the app when an agent's group close crossed ⇧⌘W on another group, which moved the window onto the agent's group before the drop arrived.
- Note: the closed-list property in `tab-mirrors.test.tsx` now runs each window's upkeep and checks that no window lists a group with no tabs; its shortest counterexample was the agent's close alone, with no crossing.

## Not covered

Most of `app-window.ts` in both halves, `tab-carry.ts`, `app-window-asks.ts`, `agent-group-changes.ts` and `agent-page-opens.ts` beyond the open paths, the browser view manager's `moveTarget`, `placement.ts` internals, most of `tab-model.ts` (`openBesideChat`, `normalizeSides`, the page conversions), and the step A table's rows for pages and files.
