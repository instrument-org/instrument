# CSS zoom: mixing rect (on-screen px) with layout px

**Status:** guidance, with an audit heuristic. Every site listed below is fixed. Kept for the heuristic, which is what a new site needs. Checked 2026-10-02: `studio-command-menu.tsx`, `nav-tasks.tsx` and `welcome-modal.tsx` were deleted with the 1.x window (a73917f45); the other files named below still exist.

## Symptom

Scroll and virtualization UI misbehaves only when the app UI zoom is not 1x (`zoomAtom`, 0.5x-2x). Two observed shapes:

- A scroll-to-bottom / scroll-to-end affordance stays visible while the viewport is already pinned to the bottom (and only clears on click), and stick-to-bottom auto-follow stops sticking. Grows worse the larger the zoom and the shorter the viewport.
- A virtualized list spaces its rows out with gaps and its scrollbar range stretches, proportional to the zoom factor.

## Root cause

The whole main window is scaled with CSS `zoom` on `ZoomRoot`. Under an ancestor `zoom`, Chromium splits its measurement APIs into two coordinate spaces:

- `getBoundingClientRect()` returns **on-screen px** (multiplied by the zoom factor).
- `element.scrollTop`, `scrollHeight`, `clientHeight`, `offsetTop`, `offsetLeft`, `offsetWidth`, `offsetHeight`, and `ResizeObserver` box sizes return **layout px** (unscaled).

Any single computation that reads a rect value and combines it with a layout-px value is wrong by the zoom factor at zoom != 1. It is silent at the 1x default, so it slips through review.

Two recurring instances:

- **Scroll gap.** Distance-to-bottom computed as a rect-derived content bottom minus `scrollTop`/`clientHeight`. The rect term is `zoom x` larger, so the gap reads non-zero at the bottom: the button never goes inert and follow-bottom never arms. This is what stranded the scroll-to-end button in the third-party `@shadcn/react` message-scroller. Fixed by measuring the gap purely from `scrollHeight - scrollTop - clientHeight` (minus the tail spacer), which all share the layout-px space that `zoom` scales uniformly.
- **Virtualizer row measure.** A TanStack `measureElement` that returns `getBoundingClientRect().height` while rows are positioned via `transform: translateY(start)` and a spacer of `getTotalSize()` (both layout px). Every row reports `zoom x` its height. Fixed by measuring with `offsetHeight`.

## Audit heuristic

Flag any expression where a `getBoundingClientRect()` value is added to, subtracted from, or compared against `scrollTop`, `scrollHeight`, `clientHeight`, `offsetTop`/`offsetLeft`/`offsetWidth`/`offsetHeight`, a `ResizeObserver` size, or a value later fed to `scrollTo`/`scrollBy`/`translateY`/a spacer height.

Safe by contrast:

- **rect-vs-rect** (`a.getBoundingClientRect().top - b.getBoundingClientRect().top`) cancels the zoom factor. Only when that delta is then added to a layout-px value (e.g. `scrollTop`) does it become a hazard.
- Values passed to a **native** scroll (`scrollIntoView`, `scrollTo({top:0})`) or a native Electron overlay are already in the space the engine expects.
- Pointer coordinate mixing (`event.clientX - rect.left`) inside a zoomed subtree needs a `/ zoom` correction; see `studio-sidebar-rail.tsx` for the reference pattern. Placing something at that point rather than measuring from it is the same correction: `useWindowPointStyle` (`hooks/use-app-zoom.ts`) turns a window coordinate into the `left`/`top` an element inside the zoom root needs, and `window-point.browser.test.tsx` presses a real button in real Chromium to hold it.

Two shapes that heuristic misses, because no rect is read at the site:

- **A float on `document.body` that nothing zooms.** It is placed right and drawn at 1x beside text drawn larger. A float placed by hand gets two boxes: an outer one that floating-ui measures and moves in on-screen px, and the card inside it, which zooms itself (`useAppZoomStyle` in React, `mountFloat` in the Markdown editor). One box can't do both, since floating-ui reads its size in layout px. List them with `rg 'document\.body' apps/studio/src/client`.
- **A length Radix measured.** `--radix-*-trigger-width`, `--radix-popper-anchor-width` and the `available` pair are on-screen px, and the content reading them zooms itself, so each is divided by `var(--content-zoom)`. `use-app-zoom.test.tsx` fails on one that isn't.

## Third-party libraries

A library that maps the pointer onto its own layout makes the same mistake in code we don't own, often in dozens of places. Two fixes, chosen by whether its content should follow the app's zoom:

- **Zoom it back to 1.** A box with `style={{ zoom: 1 / appZoom }}` around the library gives it an effective zoom of 1, where on-screen px and layout px agree. Its content then draws at 1x whatever the app's zoom, so it fits a canvas with a zoom control of its own: Excalidraw (`excalidraw-file-editor.tsx`) and the spreadsheet grid (`xlsx-viewer.tsx`).
- **Hand it the conversion.** Where content should keep the app's zoom, correct the one entry point: the library's own option for converting a pointer, a drag the app runs itself with the delta over `cssZoomOf`, or a `pnpm patch`.

Content inside an iframe or a `<webview>` is safe: the frame's own clientX, rects and layout px agree, and only `devicePixelRatio` rises. Parent-side math across the frame's edge is not.

## Known sites

- Fixed: the transcript's scroller (scroll gap). Studio's own `ScrollOwner` (`apps/studio/src/client/components/ui/scroll-owner/`) has since replaced the third-party one, and measures only in layout offsets.
- Fixed: toast stacking and swipe (`apps/studio/src/client/components/ui/toaster.tsx`). Sonner, the toast library before it, measured toast heights with the rect and spent them on a `translateY`, and spent swipe deltas from `event.clientX/Y` on a `translate`; both are layout px inside the zoomed subtree. An expanded stack's 14px gap rendered as 135px at 2x and -7px (overlap) at 0.5x. Radix's toast, which replaced it, spends the raw `clientX/Y` delta the same way, so the toaster runs its own swipe: it divides the pointer's delta by `cssZoomOf` (`node.currentCSSZoom`, the effective zoom of the whole ancestor chain, which needs no wiring to `zoomAtom`), and measures a stack's cards with `offsetHeight`. Covered by `apps/studio/src/client/components/ui/toaster.browser.test.tsx`.
- Fixed: `studio-command-menu.tsx` (virtualizer, uses `offsetHeight`).
- Fixed: `model-picker.tsx` (virtualizer, was `getBoundingClientRect().height`).
- Fixed: `nav-tasks.tsx` (rect delta divided back to layout px before feeding the virtualizer's `scrollMargin`), `hooks/use-hash-link-scroll.ts` (rect delta over zoom before `scrollTo`), and `studio-modals/welcome-modal.tsx` (cursor deltas over zoom before the spotlight mask).

- Fixed: the spreadsheet grid (`@extend-ai/react-xlsx`), zoomed back to 1 in `xlsx-viewer.tsx`. A click selected the cell a zoom-factor away.
- Fixed: PDF text selection (`@embedpdf/plugin-interaction-manager`'s `PagePointerProvider` divides the pointer's on-screen offset by the document's scale only). `pdf-viewer.tsx` hands it the on-screen scale, the document's times the app's zoom.
- Fixed: the data grid's column resizing (`@tanstack/table-core`'s resize handler adds the on-screen drag to a layout-px width). `data-grid.tsx` runs the drag itself with the delta over `cssZoomOf`.
- Fixed: Radix scroll area's scrollbar drag (`@radix-ui/react-scroll-area`, the Files views): pointer offsets against `clientWidth`/`clientHeight`. A `pnpm patch` divides them by `currentCSSZoom`.

- Fixed: popovers as wide as their field (`omnibar-list.tsx`, `search-field.tsx`, `file-system-search-field.tsx`), which were `zoom x` too wide, and the model picker's width cap.
- Fixed: floats left at 1x: the Comment button and card (`ask-selection.tsx`, `ask-popover.tsx`), and the Markdown editor's block menu, language list and HTML source popover.
- Fixed: `composer-dock.tsx` eased a card taking another's place to a rect height set as a layout height.
- Fixed: the corners a web page and an extension's side panel are cut to (`zoomedRadius`), which stayed at 1x while the frame's own grew.

- Fixed: slides (`@extend-ai/react-pptx`). Its virtualizer adds a rect delta to `scrollTop` to find where the list starts, so every resize of a scrolled deck put the start off by `(zoom - 1) x` the distance scrolled. In a 60-slide deck at 125%, a search for slide 50 landed on slide 37, and the slides on screen were blank because others were the ones drawn. The patch divides the delta by the scroller's zoom.
- Fixed: the Markdown editor's table handles (`@milkdown/components`). A dragged row was drawn a zoom factor too tall and 52px below the pointer at 125%, and dropping it did not move the row; the line that adds a row or column was a zoom factor too long. The patch reads each rect, and the pointer, in layout px.
- Fixed: scrolling to the caret in the Markdown editor and the composer (`prosemirror-view`'s `scrollRectIntoView`, which adds an on-screen distance to `scrollTop`). In the Markdown editor, Enter or undo with the caret scrolled away left it still out of view, up to 900px past the edge at 125%. Plain typing was fine, since the browser scrolls to that itself. The patch divides the distance by the scroller's zoom, as CodeMirror does.
- Fixed: the video and audio player's popups (`@videojs/core`'s popover positioner). It writes on-screen px as `left` and `top` of a popup in the zoomed subtree, so at 125% the volume opened 150px to the side and below its button, off the window. The patch turns the rects into the popup's layout px.

The four patches read `currentCSSZoom`, which is 1 where nothing is zoomed. When one of these libraries moves to a new version, the browser tests that zoom the deck (`pptx-viewer.browser.test.tsx`), the editor (`floats-zoom.browser.test.tsx`) and the player (`media-player.browser.test.tsx`) say whether its patch is still needed: take it out and run them.

## References

- `docs/architecture/responsive-layout.md` (the rect vs layout-px gotcha and the sanctioned zoom helpers for portalled content).
- `apps/studio/src/client/hooks/use-app-zoom.ts` for the zoom rationale and the upstream floating-ui issue.
