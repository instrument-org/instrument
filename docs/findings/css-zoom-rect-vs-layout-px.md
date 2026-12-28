# CSS zoom: mixing rect (on-screen px) with layout px

**Status:** guidance, with an audit heuristic. App windows are scaled with Electron's page zoom, where this cannot happen. It applies inside a box that has a CSS `zoom` of its own.

## Symptom

Scrolling, dragging, placement or virtualization is off by a constant factor, and only at a zoom other than 1:

- A scroll-to-bottom button stays visible at the bottom, and following the end stops.
- A virtualized list spaces its rows out, or overlaps them.
- A menu, a dragged row or a selection lands the zoom factor away from the pointer.

## Root cause

Under an ancestor's CSS `zoom`, Chromium measures in two units:

- `getBoundingClientRect()` and a pointer's `clientX`/`clientY` are **on-screen px**, multiplied by the zoom.
- `scrollTop`, `scrollHeight`, `clientHeight`, `offsetTop`, `offsetWidth`, `ResizeObserver` boxes, and every length written in a style are **layout px**.

An expression that reads one and combines it with the other is wrong by the zoom, and right at 1x, so it slips through review. Viewport units and media queries ignore CSS `zoom` altogether, and content portalled to `document.body` escapes it.

## Audit heuristic

Flag any expression where a rect or a pointer's coordinate is added to, subtracted from, or compared with a scroll offset, an `offset*` or `client*` size, a `ResizeObserver` size, or a value later written as `left`, `translate`, a spacer's height or `scrollTo`. A rect against a rect cancels the zoom out; `el.currentCSSZoom` or a rect's width over `offsetWidth` gives the factor.

## Third-party libraries

The app was scaled with CSS `zoom` on its root through 3.2.0-alpha.0, and the libraries under it got this wrong in code we don't own: Radix's scroll area and toast, floating-ui, TanStack's column resizing and virtualizer, Sonner, ProseMirror's `scrollRectIntoView`, Milkdown's table handles, the spreadsheet grid, PDF selection, the slide deck's virtualizer and Video.js popovers. Five of them carried a `pnpm patch` for nothing else. Scaling the window with its page zoom removed the whole class: every measurement is in one unit, in our code and in theirs. Scaling a part of the app with CSS `zoom` brings it back for whatever is inside, so give content its own scale through its font size or its library's own zoom.

An `<iframe>` or a `<webview>` is safe either way: its own rects, pointer and layout agree. Math in the parent across its edge is not.

## References

- [`responsive-layout.md`](../architecture/responsive-layout.md#page-px-and-window-px): page px and window px.
