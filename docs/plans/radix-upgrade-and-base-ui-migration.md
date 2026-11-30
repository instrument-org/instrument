# Radix upgrade, and whether to move to Base UI

Status: open. Phase 0 landed (`fa27ad0e2` took the July 2026 Radix releases, `894c2cdd6` the 2026-10-05 ones, `a00b6fa98` the 2026-10-12 ones); Phase 4 landed (cmdk is gone; `command.tsx` is the app's own listbox); Phase 1 spiked in `381e87427` and `6ea1f2816`, kept off main, with a clean result (below); phases 2 and 3 not started, no Base UI on main (checked 2026-11-30, see [the state of the field](#the-field-on-2026-11-30)). Phases 1+ are optional and should only start when `components/ui/` is otherwise quiet, because every step rewrites shared wrappers that large UI work touches.

## The question

Studio's primitives are Radix, pinned about a year behind upstream. Base UI (from the people who built Radix) reached 1.0 in December 2025, and shadcn made it the default base in July 2026. Two separate decisions hide behind "should we switch": whether to take a year of Radix bug fixes (cheap, clearly yes), and whether to change primitive libraries (expensive, not yet).

## Where the two libraries stand

Verified July 2026. Version claims here go stale fast; re-check before acting on them.

**Base UI** is stable and moving fast. 1.0 on 2025-12-11, 1.6.0 on 2026-06-18, roughly monthly minors, about 410 commits in 90 days, ~7.7M weekly downloads. The package is `@base-ui/react` (renamed from `@base-ui-components/react` at 1.0). Peers React 17/18/19; runtime deps are floating-ui plus the babel runtime.

**Radix is maintained, not dead.** Publishes continued through 2026-07 (`@radix-ui/react-dialog` 1.1.23, `select` 2.3.7, `tooltip` 1.2.16, unified `radix-ui` 1.6.7), about 173 commits in 90 days. It ships bug fixes, tree-shaking, and occasional new parts, but no new component families.

**shadcn supports both.** Base UI is the default for new projects; Radix stays supported via `shadcn init -b radix`, and every component ships for both bases. Upstream's own statement is that they are not migrating their production app and that switching component libraries is the worst thing to do to a working product. A migration skill exists (`npx skills add shadcn/ui`, then ask an agent to migrate one component at a time); it carries the full rename/prop/behavior mapping and works progressively with both libraries installed.

## The field on 2026-11-30

Checked against GitHub and npm on that date. Like the section above, these go stale fast.

**Radix has one maintainer who works in bursts.** One WorkOS engineer merged all 149 pull requests of the preceding 12 months. Since January 2025 the main branch has gone 36 to 106 days without a commit seven times; the gap that began 2026-10-14 is of that kind. Nothing from Radix or WorkOS says anything about its status. 147 issues and 164 pull requests were open, with no maintainer reply to any opened after 2026-10-14. The 2026-10-12 releases are mostly a types change (optional props accept an explicit `undefined`). The fixes with more reach (outside click deferred, pointer transfer to a flipped submenu, IME keydowns, an `aria-hidden` fork) exist only as 2026-10-14 release candidates, pinned to exact versions, which cmdk's range does not accept without an override. They matched the released line on every reading of the overlay probe below; nothing of ours is known to need them.

**Base UI is the best staffed, and its zoom bug is the hazard we already build around.** Ten or more people merge, most of them at MUI. [mui/base-ui#6252](https://github.com/mui/base-ui/issues/6252) reports popups landing in the wrong place when the popup itself sits under an ancestor's CSS `zoom`; its fix was an open pull request. Radix positions through the same Floating UI arithmetic and carries no fix either, and nothing here patches it: this app mounts floating content outside the zoom (`document.body`, or the portal container that [use-portal-container.tsx](../../apps/studio/src/client/hooks/use-portal-container.tsx) scales back to 1x) and has the content zoom itself ([responsive-layout.md](../architecture/responsive-layout.md)). Base UI's Portal takes a `container`, and the Phase 1 spike showed the same arrangement carries over once each Positioner is told `positionMethod="fixed"`. 1.9.0 (2026-10-09) was the last release, and main held an unreleased rewrite of how every popup opens, closes and is positioned, published only as canary builds; a spike is best run against one of those. Published migrations from Radix ran 134 to 604 files, and each found behavior changes only by using the app (a disabled context-menu trigger that made its content unclickable, radio menu items that no longer close).

**The rest of the field, each with its blocker for this app:**

| Library | State | Blocker here |
| --- | --- | --- |
| UI SDK (`@ui-sdk/react`, from shadcn at Vercel Labs) | A beta begun 2026-10-26, one committer; behaviors for several frameworks, a `Command` component, popups in the browser top layer | Escape reaches only the last layer opened, with no way to raise another (vercel-labs/ui#1065), which is two layers side by side in a split |
| Ark UI | Mature, two people merging; the most explicit focus controls; a published Radix migration (DXOS, 597 files) | No copy-in wrappers for Tailwind, so 53 written by hand; zoom as for Base UI |
| React Aria Components | Five people merging at Adobe; an official shadcn base | Popover placement under CSS `zoom` open since 2024 (adobe/react-spectrum#6431); modals always trap focus; open bugs with a second window |
| Ariakit | One maintainer, before 1.0 | No slider, switch, scroll area, progress, avatar, accordion or toggle |
| Headless UI | No merges in 90 days | No tooltip, submenu, context menu or hover card |
| Chromium's own primitives (Electron 44 is Chromium 152) | Popover API, anchor positioning, `closedby` dialogs, `interestfor` hover intent and `focusgroup` are shipped | Menu elements and combobox are behind flags; the top layer orders by show order and cannot paint over a `WebContentsView`. Keybase's desktop app moved onto the top layer and off it again a day later, keeping only anchor positioning |

**How the Radix bumps were checked.** One scripted run on the documents fixture, old and new side by side, reading the keyboard's place and the open overlays after each step: a click in each side of a split, the command menu opened and closed from each side, a dropdown's arrow keys and outside press, a sidebar row's menu, the Project and History popovers, the Model list, the New project dialog's tab trap and focus return, the Theme select with typeahead, select and popover boxes at two zoom levels, and a press inside a page with a popover open. A hover tooltip never showed for a scripted hover on either version, so tooltips were not compared.

## Our exposure

Counted 2026-10-02:

- 23 individual `@radix-ui/react-*` packages in [apps/studio/package.json](../../apps/studio/package.json), 53 wrappers in [apps/studio/src/client/components/ui/](../../apps/studio/src/client/components/ui/), 30 files importing Radix directly.
- 157 `asChild` occurrences across 84 files.
- 164 `data-[state=…]` class selectors across 41 files, plus keyframe `animate-in`/`animate-out` from tw-animate-css.
- 11 sites reading `--radix-*` sizing vars, all of them dividing by `--content-zoom`.
- 11 files using `onOpenAutoFocus` / `onCloseAutoFocus` / `onFocusOutside` / `onInteractOutside` with `preventDefault`.
- One non-modal overlay over the browser view ([browser-panel.tsx](../../apps/studio/src/client/components/window/browser-panel.tsx)).

Not affected either way: sonner, react-resizable-panels. cmdk, which brought its own Radix dialog, is gone: the pickers that used it (the model picker, the provider picker, the project picker on a new chat and three debug pages) run on [command.tsx](../../apps/studio/src/client/components/ui/command.tsx), a listbox of the app's own, and the command menu and the omnibar each drive theirs.

Our wrappers are heavily customized. Most diverge from the stock shadcn originals by roughly their own file length, so any golden-pair three-way merge conflicts as the rule, not the exception. The largest are sidebar (567 lines), context-menu (325), menubar (307), dropdown-menu (288), command (215), select (209).

## Phase 0: take the Radix fixes (independent of any migration)

We are on roughly August 2025 versions: dialog 1.1.15, select 2.2.6, dropdown-menu 2.1.16, popover 1.1.15, tooltip 1.2.8, context-menu 2.2.16. The intervening fixes map directly onto this app's problem areas:

- menus not closing when the window loses focus, which is an Electron-shaped bug
- nested modal/non-modal layer bugs, pointer-events with overlapping layers, dismissable layer intercepting outside interactions
- React 19 infinite re-render caused by unstable composed ref identities
- dialog: `stopPropagation` on the overlay blocking dismissal; broken ARIA references when title or description are absent; dev-only title/description warnings removed
- select: typeahead focusing a removed element, empty-string item as a clear option, presence-based exit animations, placeholder reset on controlled resets
- tooltip: content mounting twice, `skipDelayDuration={0}` not actually skipping
- `/* @__PURE__ */` annotations so unused parts tree-shake

Steps:

1. Bump all 23 packages to current, or consolidate onto the single `radix-ui` package (1.6.7), which is what shadcn's Radix registry now uses and which removes cross-package version skew. We currently resolve two copies of `react-slot`.
2. Pin exact versions and read the changelogs for the newest patch: 1.1.23 and 2.3.7 are "reverted breaking changes that caused compatibility issues with React Server Components", so that line has recent churn.
3. QA overlays by hand: dialogs stacked over dialogs, menus over the browser view, select typeahead, tooltip delays, context menus in the file grid, all at more than one UI zoom level.

## Phase 1: spike zoom-sensitive overlays on Base UI (done)

The piece no upstream migration knowledge covers is how the zoom compensation in [responsive-layout.md](../architecture/responsive-layout.md) carries over when positioning moves onto a separate Positioner node. A debug page built a menu with a submenu, a select, a popover, a tooltip, a context menu and a dialog holding a select and a popover, each once on the Radix wrapper and once on `@base-ui/react`, and a studio-drive probe measured both at 80%, 100%, 150% and 200% in the right side of a split. It ran on 1.9.0 and again on a canary of Base UI's main branch from 2026-11-30, which carried the unreleased rewrite of how popups open, close and are positioned; every reading was the same on both. The page and the probes are in `381e87427` and `6ea1f2816`, commits kept off main.

What it settled:

- **Each Positioner needs `positionMethod="fixed"`.** With the default (`absolute`) every popup lands wrong under zoom, a menu 248px left of its trigger at 150%. Fixed is what Radix does, and with it all six kinds land where Radix puts them to within a pixel, flips at the window's corner included.
- **The arrangement is the same as Radix's.** The Portal takes the container from `usePortalContainer` (an element; Base UI does not take a fragment), the Positioner stays unzoomed, the Popup carries `useAppZoomStyle`, and `--available-height` and `--anchor-width` are divided by `--content-zoom` as the `--radix-*` variables are. Zoom on the Positioner lands far off.
- **`alignItemWithTrigger` on a select is wrong under zoom** (357px off at 200%). Radix's item-aligned select drifts too (84px at 200%). The popper placement, which all but one of the app's selects ask for, is right on both.
- **Focus matched where it matters.** A dialog traps Tab; a select or a popover inside it closes alone on Escape, leaving the dialog; typing in a popover inside a dialog works; the keyboard returns to each trigger, on the side of the split it was on.
- **Defaults that differ and would need a decision or a prop:** a popover lets Tab leave and then closes, where ours loops (`modal="trap-focus"`); Escape in a submenu closes only the submenu, where Radix closes the whole menu; a modal menu covers the window with a backdrop, where Radix sets `pointer-events: none` on `body`; a context menu closing leaves focus in the page, where Radix drops it to `body`.
- **The window's own overlay rules key on Radix's attributes.** [window-drag-overlays.ts](../../apps/studio/src/client/lib/window-drag-overlays.ts) finds an open overlay by `data-state="open"`, which Base UI does not set (`data-open`). A Base popup marked `data-no-window-drag` was found, and a press inside a web page then closed a popover through the same synthetic press that closes Radix's; that press, sent by hand, closes a Base menu too.

Not covered: a real press inside a page while a modal Base menu is up, whether a modal menu's backdrop reaches the other side of a split, a popup over the browser panel, bundle size. A canary build pulls a subdependency by URL, which the install policy refuses, so the canary run had `blockExoticSubdeps` off on its own branch.

## Phase 2: adopt Base UI where it adds capability, not where it re-litigates working code

Both libraries coexist in one app without conflict. The low-risk entry point is new surfaces rather than replacements: Base UI has Combobox, Autocomplete, `useFilteredItems`, Number Field, Field/Form, Toast, Drawer, Meter, and OTP Field, none of which Radix will ever have. Our mention autocomplete in [prompt-editor.tsx](../../apps/studio/src/client/components/prompt-editor.tsx), [provider-picker.tsx](../../apps/studio/src/client/components/provider-picker.tsx), and the cmdk palette are all hand-built approximations of Combobox/Autocomplete.

## Phase 3: progressive wrapper migration

Only after phases 1 and 2 have shown the shape. Order is bottom-up: leaf wrappers (button, label, separator, toggle) first, then disclosure (accordion, collapsible, tabs), then overlays (dialog, sheet, popover, tooltip, hover-card), then menus (dropdown-menu, context-menu, menubar), then select, then sidebar. One component and its consumers per commit, project green at every step, Radix removed only after the last wrapper.

The upstream skill drives this and writes a per-component report. Its structural rules that matter most here: positioning props must be destructured in the wrapper and forwarded to the Positioner explicitly, or they silently land on the Popup and positioning breaks with no type error; and a clean three-way merge is not proof of a clean file, so grep each migrated file for leftover Radix imports.

## Phase 4: retire cmdk (landed)

cmdk depended on Radix's `react-dialog` and had not released since March 2025. [command.tsx](../../apps/studio/src/client/components/ui/command.tsx) keeps the parts its callers used (`Command`, `CommandInput`, `CommandList`, `CommandItem`, `CommandGroup`, `CommandEmpty`) on a field and a listbox of its own: one item is always lit, the arrows and Return work from the field, and the typed words find items the way [name-match.ts](../../apps/studio/src/shared/name-match.ts) finds names everywhere else, in the order the caller listed them. cmdk ranked by its own fuzzy score, which also matched letters scattered through a name.

## What changes at call sites

Mechanical, mostly:

| Radix | Base UI |
| --- | --- |
| `asChild` | `render={<X/>}` |
| `data-[state=open]` / `closed` / `checked` / `unchecked` / `active` / `on` | `data-open` / `data-closed` / `data-checked` / `data-unchecked` / `data-active` / `data-pressed` |
| `animate-in` / `animate-out` keyframes | `data-starting-style:` / `data-ending-style:` transitions |
| `--radix-<comp>-content-available-height` | `--available-height` |
| `--radix-<comp>-trigger-width` / `-height` | `--anchor-width` / `--anchor-height` |
| `--radix-<comp>-content-transform-origin` | `--transform-origin` |
| `Overlay` / `Content` / accordion and tabs `Content` | `Backdrop` / `Popup` inside `Positioner` / `Panel` |
| `onOpenAutoFocus` / `onCloseAutoFocus` + `preventDefault` | `initialFocus={false}` / `finalFocus={false}` |
| Tooltip `delayDuration` | `delay` |
| Select `position="popper"` | `alignItemWithTrigger={false}` |

Needs a decision rather than a rename:

- Tabs default to manual activation; `activationMode` is gone.
- Menu checkbox and radio items default to not closing on click.
- `ContextMenu` loses `modal`, and its trigger loses `disabled`.
- Tooltip loses `skipDelayDuration` and `disableHoverableContent`.
- Navigation menu hover delay drops from 200ms to 50ms.
- `onValueChange` widens to `(value | null, eventDetails)`, so `useState<string>` setters passed directly stop typechecking.
- Accordion and toggle-group lose `type="single" | "multiple"` in favor of always-array values plus a `multiple` boolean.
- No Label, AspectRatio, or VisuallyHidden primitives: native `<label>`, CSS `aspect-ratio`, `sr-only`. Popover `Anchor` is gone.

Portal container support survives: Base UI's Portal parts accept `container`, so [use-portal-container.tsx](../../apps/studio/src/client/hooks/use-portal-container.tsx) carries over, re-threaded per component.

## Risks specific to this app

- **Zoom compensation.** Was the highest risk; the phase 1 spike found the workaround carries over unchanged once every Positioner is `positionMethod="fixed"`. A wrapper that forgets the prop is wrong only when zoomed, which nothing typechecks, so the wrappers set it and a test should pin it.
- **Press activation.** [2026-07-27-controls-activate-on-press.md](../decisions/2026-07-27-controls-activate-on-press.md) and [2026-07-29-controls-activate-on-release.md](../decisions/2026-07-29-controls-activate-on-release.md) reason from Radix's per-primitive press timing and its handler composition. Base UI ships its own Button primitive with its own semantics, so the evidence behind both decisions has to be re-gathered and the docs rewritten.
- **Electron overlays.** Webview pointer-event interplay, non-modal overlays above the browser view, and [leaking-z-index-stacks.md](../findings/leaking-z-index-stacks.md) were all tuned against Radix's dismissable layer. Base UI has far less Electron exposure, so bugs we hit will be newer and less reported.
- **Silent visual regressions.** 164 state selectors and an animation idiom change are wide, mechanical, and untypechecked.

## Recommendation

Do phase 0 now. Treat phases 1 to 4 as optional and sequenced behind a quiet `components/ui/`, entered through new surfaces rather than a wholesale switch. Staying on Radix indefinitely is a supported position: it is maintained, shadcn keeps shipping both bases, and our wrappers already absorb most of the API surface.

## Docs to update if this lands

- [responsive-layout.md](../architecture/responsive-layout.md): var names and which node carries zoom.
- The two press-activation decisions, once re-verified.
- [leaking-z-index-stacks.md](../findings/leaking-z-index-stacks.md): the portal claim is Radix-specific as written.
