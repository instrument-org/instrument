# CSS zoom: mixing rect (on-screen px) with layout px

**Status:** guidance, with an audit heuristic. Every site listed below is fixed, including the three once flagged as open candidates. Kept for the heuristic, which is what a new site needs. Checked 2026-10-02: `studio-command-menu.tsx`, `nav-tasks.tsx` and `welcome-modal.tsx` were deleted with the 1.x window (a73917f45); the other files named below still exist.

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

## Known sites

- Fixed: the transcript's scroller (scroll gap). Studio's own `ScrollOwner` (`apps/studio/src/client/components/ui/scroll-owner/`) has since replaced the third-party one, and measures only in layout offsets.
- Fixed: toast stacking and swipe (`apps/studio/src/client/components/ui/toaster.tsx`). Sonner, the toast library before it, measured toast heights with the rect and spent them on a `translateY`, and spent swipe deltas from `event.clientX/Y` on a `translate`; both are layout px inside the zoomed subtree. An expanded stack's 14px gap rendered as 135px at 2x and -7px (overlap) at 0.5x. Radix's toast, which replaced it, spends the raw `clientX/Y` delta the same way, so the toaster runs its own swipe: it divides the pointer's delta by `cssZoomOf` (`node.currentCSSZoom`, the effective zoom of the whole ancestor chain, which needs no wiring to `zoomAtom`), and measures a stack's cards with `offsetHeight`. Covered by `apps/studio/src/client/components/ui/toaster.browser.test.tsx`.
- Fixed: `studio-command-menu.tsx` (virtualizer, uses `offsetHeight`).
- Fixed: `model-picker.tsx` (virtualizer, was `getBoundingClientRect().height`).
- Fixed: `nav-tasks.tsx` (rect delta divided back to layout px before feeding the virtualizer's `scrollMargin`), `hooks/use-hash-link-scroll.ts` (rect delta over zoom before `scrollTo`), and `studio-modals/welcome-modal.tsx` (cursor deltas over zoom before the spotlight mask).

## References

- `docs/architecture/responsive-layout.md` (the rect vs layout-px gotcha and the sanctioned zoom helpers for portalled content).
- `apps/studio/src/client/hooks/use-app-zoom.ts` for the zoom rationale and the upstream floating-ui issue.
