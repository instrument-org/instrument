# Plan: the tab strip places its tabs from one computed layout

Status: open.

The window's tab strip (`apps/studio/src/client/components/window/tab-strip.tsx`) lays its tabs out with flexbox and moves them with CSS transitions on layout properties (flex-grow, max-width, min-width, margin, padding), a keyframe for a tab arriving and another for a tab leaving under the pointer, a 150ms timer that takes a closed tab away, and motion's layout projection for a drag. Each moves on its own clock, so any new state (held widths after a close, a density threshold, the row starting to scroll) can put them a frame out of step, and each such frame has been its own fix.

Chromium's strip has none of these: `TabStripLayoutHelper::CalculateIdealBounds` works out every tab's bounds in one pass, closing tabs included at zero width, and `BoundsAnimator` moves each tab from where it is toward its bounds, retargeting from its current place when the bounds change and leaving it alone when they don't (`TabContainerImpl::AnimateTabSlotViewTo`). A closed tab's view goes when its own animation ends. Holding widths after a close from under the pointer is not a per-tab cap there but a narrower width handed to the same layout (`override_available_width_for_tabs_`), so letting go is one more target.

## What changes

1. **One layout function.** `tabStripLayout({ slots, room, selectedKey, heldRoom })` in `tab-strip-layout.ts`, pure and unit tested, returns each tab's `left`, `width` and density, the content's width and whether the row scrolls. A slot is open, closing or carried; a closing or carried slot takes no width and no gap. Density and scrolling are decided from the tabs staying, never from what is drawn mid-motion.
2. **Tabs placed absolutely.** Each tab is `position: absolute` at its `left` and `width`, both motion values. The new-tab control sits after the content's end, and a scrolling row's content has the content's width.
3. **One animator.** A tab whose target changes eases from its current value over 150ms (200ms while something held over the row makes way), and one whose target is unchanged is left alone. Reduced motion jumps.
4. **A closed tab goes when its width reaches nothing**, not on a timer. A tab arriving starts at no width at its place.
5. **Held widths are room.** A close from under the pointer narrows the room to the content's end less the closed tab's width and gap; the pointer leaving or a tab opening gives the row's room back, and the tabs ease to it.
6. **Drag.** A held tab stands at the pointer as now; the others ease to their new places from the same layout, replacing `layout="position"`.
7. **Only the squeeze mode.** No screen uses the `compress` or `scroll` overflow, the hiding of tabs past the row's end, or fixed tabs; they go.

## Checks

- Node tests of the layout function: shares, the selected tab's reserved width, densities, the switch to scrolling, closing and carried slots, held room.
- The strip's browser tests rewritten for squeeze, with a frame-by-frame check that no tab other than one closing narrows or widens during a close from under the pointer, and that the release eases.
- In the dev app, every frame's tab boxes for: closing the selected last tab, a middle tab, several in a row, closing while scrolling, the pointer leaving, opening, and a drag.
- `tabs:drive` for the tab sequences.
