# A context or prop value the React Compiler cannot keep renders everything that reads it

**Status:** open, recorded 2026-12-19. The cases named below are fixed. Others like them are likely, and nothing checks for them beyond `PRUNED` in `apps/studio/scripts/react-compiler-skips.ts`, which holds three components to their count of scopes let go of.

The React Compiler keeps a value (an object, a list, a callback) until one of the inputs it can see changes. When it cannot keep one, the value is new on every render of the component that builds it, and every consumer renders again with it: each screen under a context, each row under a list, a whole composer under one callback. Nothing fails and nothing looks wrong; the window just does several times the work an interaction needs, which shows up as a slow tab group switch or a keystroke that takes two frames.

## How it shows

In the studio-drive perf probe (`perf-probe-page.js`), `watch` the components that rendered most and read their reasons. A component that renders with nothing it shows changed names the value:

- `context:<first keys>`: a context value is new. The keys name it (`close,group,hasKeyboard` is `GroupTabContext`; `ask,browser,chatId` is a chat's `WindowContext`).
- `prop:<name>`: a parent hands it a new value. Many rows with the same prop, or a list prop such as `open`, point at the parent's hook.
- `state#<n>:0,1,2`: a jotai `useAtomValue` read a new value (jotai keeps a three-item tuple per atom). The value may be new while describing the same thing: a derived atom that builds `[]` anew, or a whole list read where one item matters.

To find the input that moved, compare the provider's value member by member across one interaction (walk the fiber tree from `#root`'s `__reactContainer$` key, take `memoizedProps.value` of each context provider), then compile the component that builds it and read which inputs its memo block checks. `babel.transformSync` with `babel-plugin-react-compiler` prints the compiled component, and its logger reports `CompileSuccess` with `prunedMemoBlocks` for scopes it worked out and let go of.

## Causes found, and what kept the value

- **A read the compiler cannot prove steady.** `GroupItem` took `chatId` from a call on `useWindowTabs()`'s object (`windowTabs.chatUpIn(group)`), so the compiler kept nothing of `GroupTabContext`'s value, and every screen in every group out of sight rendered on a tab group switch. Reading it through a hook (`useChatsUpIn`) let it keep the value: 4,351 to 1,771 components per switch (476d86c35).
- **Hooks called inside the object a value is built from.** `useOpenGroups` passed `groupLists({ chats: useQuery(...).data ?? [], drafts: useAtomValue(...), ... })`, and the compiler prunes a scope that interleaves hook calls with the values it would keep, so every sidebar row's `TabGroup` was new on each render of the window. Reading each hook into a `const` first, then building, let it keep them (ee00801bd).
- **A hook result that is a new object on every render.** TanStack Query's `useMutation` returns a fresh result object each render, so a context value whose callback closed over `createMessage.mutate` was new each time the chat screen rendered. Destructuring `{ mutate }`, which is steady, keeps it (4d66b3118).
- **A whole list read where one item matters.** Sidebar rows read every draft (`draftsAtom`) to find the one a new tab names, so typing in a chat's box (a draft no tab names) rendered every row. `useTabDrafts` selects the drafts a tab names and keeps one array until one of them changes: a key typed in a chat's box went from 486 components to 188 (ee00801bd).

## What not to do

`useMemo` around such a value looks like the fix and is not: the compiler then reports that existing memoization could not be preserved and skips the component whole, which renders more than before (476d86c35 tried it). Keep a value by making its inputs steady, at the hook that makes them.
