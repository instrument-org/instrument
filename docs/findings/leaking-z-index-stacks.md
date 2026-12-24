# Leaking z-index stacks in the renderer

**Status:** resolved for the surfaces listed below; the rule stands for new ones. Checked 2026-10-02.

## The problem

A `z-10` on a positioned element does not mean "10 above my siblings". It means
"10 within the nearest ancestor stacking context", and `position: relative`
alone does not make one. So a small local stack -- an overlay button over a
thumbnail, a progress bar over a video -- climbs until it finds a real stacking
context, and along the way it outranks unrelated chrome that only ever asked to
paint in normal flow.

The visible symptom was a video card in the file grid: its duration readout and
progress bar (`z-10`) painted over the composer's slash menu. Both were in the
transcript's stacking context, and the menu lost despite sitting later in the
DOM and asking for a higher `z-index`, because the composer wrapper in
`components/task/chat.tsx` carries `isolate`.

That last part is the non-obvious half. `isolation: isolate` creates a stacking
context but does not position the element, so the whole subtree paints as a
block-level in-flow descendant -- step 3 of the CSS painting order, _below_
every positioned `z-index` descendant of the same parent (step 6 and up). A
`z-20` inside an isolated, unpositioned wrapper therefore loses to a `z-10`
outside it. The composer's `isolate` is correct and deliberate (it contains the
tutorial card's `-z-10` background); the leak was on the other side.

## The rule

An element that stacks children against each other owns a stacking context:
give it `isolate`. Reach for a raised `z-index` only when the element genuinely
has to paint above something outside its own subtree, and expect to justify it.

Radix overlays sidestep this entirely: they portal out of the route content
(see `hooks/use-portal-container.tsx`) and land at `z-50` in the tab's own
stacking context, above any in-page stack. Floating UI built by hand does not,
which is the second reason the composer's slash menu now uses `Popover`.

## Where it was applied

`isolate` marks the owner of a purely internal stack in:

- `components/media-card-shell.tsx` -- scrim, overlay actions, expand button,
  and the video progress bar and duration
- `components/file-drop-region.tsx` -- the drag-and-drop overlay
- `components/code-block.tsx` -- the copy button over a code block
- `components/developer-strip/developer-errors.tsx` -- the per-row copy button
- `components/icons/planning-dot.tsx` -- the dot over its shockwave ring

Left raised on purpose, because each has to paint above a sibling subtree: the
sidebar rail's resize handle, `ui/sidebar.tsx`'s
fixed rail, `ui/button-group.tsx`'s focus ring, and the debug route's sticky
header. Anything inside a Dialog is already contained by the fixed `z-50`
content and needs nothing.

## Over a page guest

A shown page is a `position: fixed` element at the end of `document.body` (`lib/browser-pool.ts`), stacked by the `layer` its host hands it, so it sits above the window's own content. A `z-20` drawn inside a browser panel beats its `z-0` only while no ancestor of the panel makes a stacking context, and the tab frame (`window/group-item.tsx`) carries `isolate` for a project page's wash. Inside that frame no z-index reaches above the page. What has to show over a page either parks the guest while it is up (the sign-in, certificate and screen-share sheets and the hang card, through `hasLoadError` in `window/browser-panel.tsx`) or is drawn in the page's own box through `window/over-page.tsx` (`window/link-address-bubble.tsx`), or portals onto the body a layer above it (a page's own dialogs in `window/browser-page-dialog.tsx`, which park the page only in a floating host).
