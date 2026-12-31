# Responsive layout

How Studio decides what "narrow" means. The short version: a viewport media query answers _how big is the OS window_, and almost nothing in the renderer is actually asking that. Layout wants _how much room does this component have_, which is a different number.

## Why the window is the wrong number

What sits between the window and a page moves no viewport breakpoint:

- **The sidebar, the side panel and split sides.** The sidebar of tab groups is dragged between 200px and 440px, and the side panel between 240px and 440px (`SIDEBAR_WIDTH_MIN`, `SIDE_PANEL_WIDTH_MAX` and the rest in `apps/studio/src/client/atoms/tab-groups.ts`); a group shown as two sides splits what is left between them, each side no narrower than 320px (`SIDE_WIDTH_MIN`). In a window too narrow for the sidebar beside two sides, the sidebar is drawn narrower, down to 200px, and takes its stored width back once there is room (`sidebarBounds`). All of it changes what a page gets and none of it moves the window.

The app's zoom is the one thing a viewport breakpoint does follow. It is Electron's page zoom (`followAppZoom`, `apps/studio/src/electron-main/windows/app-zoom.ts`), adjustable 0.5x to 2x: at 2x a 1440px window is a 720px viewport to its page, media queries included. It compounds with the rest, so a zoomed-in window with a wide sidebar out can leave a page a few hundred px.

## The shell container

`AppTabView` names the box a page actually occupies (`apps/studio/src/client/components/window/app-tab-view.tsx`), and each side of a split group names its own (`group-view.tsx`), so a screen in a side reads the side's width, not the window's:

```
@container/app-content
```

It is a per-tab flex box inside the portal container, itself inside the window's card beside the sidebar, so its inline size already accounts for the sidebar, the side panel, split sides and the zoom. A page adapts to it by prefixing utilities with the container instead of a viewport breakpoint:

```
lg:px-8   ->  @5xl/app-content:px-8
```

Tailwind's container scale is not the viewport scale. The sizes that line up exactly: `@3xl` = 768px (`md`), `@5xl` = 1024px (`lg`), `@7xl` = 1280px (`xl`). There is no container step at 640px, so `sm:` has no direct translation; pick `@xl` (576px) or `@2xl` (672px) by what the layout needs.

The container wraps the route content only. It deliberately sits _below_ the portal target that `PortalContainerProvider` renders as the route's sibling -- see the containing-block gotcha below, which is load-bearing and cost real debugging time to find.

## Which tool for which question

| Question                                                                       | Tool                 |
| ------------------------------------------------------------------------------ | -------------------- |
| How much room does this component have?                                        | container query      |
| How big is the OS window / what device is this?                                | viewport media query |
| Does responsive state need to leave CSS (close a panel, tell another process)? | JS measurement       |
| Is the window too short for what cannot scroll?                                | `short:` variant     |

Reach for JS last. A layout that merely _looks_ different is a container query; JS is for when a width has to change application state. Note that a structural switch is usually not a real exception: when a responsive change looks structural, check whether grid placement can express it before reaching for a boolean in JS. Reparenting is the only thing CSS genuinely cannot do, and a grid usually makes reparenting unnecessary.

Portalled dialogs are a legitimate media-query case: they are sized against the window, not against the page behind them.

A short window is the window's own question, since a dialog, the sidebar and a page all lose the same height. The `short:` variant in `globals.css` is a media query for a page under 700px tall, which a zoomed-in window is sooner. It is for what cannot scroll and would be cut off or crowd out what the person came for: a dialog's padding, the reply box under a question card, the sidebar's rows, which become one line. A page that scrolls keeps its spacing.

A panel kept beside what a person reads in a tab (a Markdown file's outline) shows as a Mac sidebar does ([`panel-fold.ts`](../../apps/studio/src/client/lib/panel-fold.ts)): kept until put away by hand, folded while its tab is too narrow, back once there is room, with a margin so a divider drag does not flap. A built-in page folds under `PAGE_FOLD_PX` (`useIsNarrower`). A new in-tab panel uses the same rule. A width changes how a layout looks, never what a press on it does.

A tab's row (`@container/tabrow`, [`tab-location-row.tsx`](../../apps/studio/src/client/components/window/tab-location-row.tsx)) gives up its controls a rung at a time as its side narrows, as a browser's toolbar does, so the address keeps its room down to the narrowest side (`SIDE_WIDTH_MIN`, 320px). The rungs are in [`tab-row-folds.ts`](../../apps/studio/src/client/components/window/tab-row-folds.ts); a folded control is listed at the top of the row's ⋮ menu, where a press presses the control itself, and a control stays in the row while its own card or menu is open. The address field is never narrower than the marks at its ends with a few letters between, so a row that still runs out of room runs past its end instead of drawing its controls over each other.

## Page px and window px

The renderer has one unit, its page's px. Rects, `clientX`, `offsetWidth`, `scrollTop`, `vw` and media queries agree at every zoom, and a portal to `document.body` is as zoomed as the rest. A length is converted only where it crosses out of the page, by `pageZoom()` ([`page-zoom.ts`](../../apps/studio/src/client/lib/page-zoom.ts)):

| Length | Unit |
| --- | --- |
| Anything the page lays out, measures or reads off a pointer's `clientX` | page px |
| A pointer's `screenX`, window bounds, `capturePage` rects, traffic lights | window px, `page px x zoom` |
| A `<webview>`'s own `innerWidth` and pointer | the guest's px: window px over the guest's own zoom |
| `env(titlebar-area-*)` | page px; Chromium converts it |

`pageZoom()` reads the zoom Chromium has applied, not `zoomAtom`, which changes a moment before the page does. `--app-zoom` on the document is the same number for a stylesheet, and `inPage` writes a length over it, for one that must keep its size on screen. It is said by a `resolution` media query for each whole percent, since Chromium lays the page out for a new zoom before any script hears of it, and a web page whose box waited for a script would be laid out once at the wrong width.

`DialogContent`/`AlertDialogContent` cap both axes at the window with `dialogMaxSize` ([`window-max-size.ts`](../../apps/studio/src/client/lib/window-max-size.ts)) as an inline `max-width`/`max-height` built from their `maxWidth`/`maxHeight` props, and `TooltipContent` caps its `maxWidth` with `windowMaxSize`. A dialog that wants to be 42rem wide passes `maxWidth="42rem"`; the window cap is added for it. `dialogMaxSize` caps at the window less a toolbar band's depth on each side instead of the fixed gutter, so any dialog that runs out of window keeps the same edge, clear of the band and the traffic lights. A dialog that should grow with the window up to its size, such as Settings, adds `h-full` rather than sizing itself to its content.

That is a prop and an inline style rather than a Tailwind class because a class is the form of this that can go missing. `cn()` merges a caller's `max-w-*` over the primitive's own and takes the window cap with it, silently. An inline style outranks every class, so the cap cannot be merged away. `apps/studio/src/client/components/ui/dialog-size.browser.test.tsx` holds an oversized dialog inside the window.

## Animating a width

A width that slides must not lay its content out on every frame. A chat, a folder or a web page laid out at twenty widths in a third of a second is what makes a slide stutter: measured on a laptop's production build at 60 Hz, a web page beside the sliding sidebar took 19 to 20 widths and 110 to 117 ms of its own main thread per slide, and five to ten of the app's frames in each slide ran 33 to 50 ms while the page's surface caught up. Held, it takes one width and 32 to 41 ms, and one or two such frames.

So through a rail's slide, and through a side opening or closing beside another, each side's page is held at one width (`apps/studio/src/client/lib/page-width-hold.ts`):

- **The page takes the width the slide leaves it at on the slide's first frame** and keeps it, against the edge of its frame away from the rail. A rail closing uncovers a page already laid out; a rail opening covers one. The frame around the page still follows the slide on every frame and cuts the page to itself, a web page included (`data-guest-clip`, which `useBrowserSlot` reads).
- **What is centered in the page, or stands at either edge, moves with the frame.** The page's width changes on the first frame, so a chat's column would go to its new middle at once and wait there for the rail. Marked `FOLLOWS_SLIDE`, it is moved by a transform to keep its place in the frame, set from a `ResizeObserver` on the frame: after the frame is laid out and before it is drawn, so nothing is laid out or read for it. A column wider than the frame, as one is while a rail closing uncovers it, starts at the frame's left edge, so its lines read from their start. The transcript, the composer, a chat's title, its head's buttons and files card, both ends of a page's address row, the bookmarks bar, New Tab's columns, a folder in Files and every page of the app are marked: a page by its scroller, with the most its centered column is wide, or `start` for one that fills the side (History, Bookmarks). A page that is not leaves the sidebar's width at once. A part marked inside another keeps its own place, wherever the one around it goes, and an `end` inside a centered column keeps to the column's right edge, as a page's main button does: Files stays by its left edge, its places and its names with it, while the preview at its end stays by the right one. An address field takes its end width at once and runs under the row's ends, which stand on the row's own ground. A page that comes in with the slide has no earlier place, and is uncovered as it stands.
- **A web page keeps to its frame's left edge at the wider of its two widths.** It is drawn over its place by a process of its own, so nothing in it can be marked. Its place (`WIDEST_THROUGH_SLIDE`) follows the frame as `start` and is laid out at the wider of the widths the slide starts and ends at: a rail opening covers the page and the page takes its narrower width as the slide lands, and a rail closing uncovers one already at its wider width. Laid out narrower at the start, it left a bare strip in the frame until the rail crossed it. A column centered in a web page still moves by half the rail's width as the page changes width. The page is placed again in the frame's own observer (`measureSlots`), since it hears of a move a frame late by itself.
- **The width to come is read, not computed.** `holdPageWidths` lays the rail out at its end for a moment, reads each frame, and puts the rail back, all before the first frame is drawn. Every other slide under way is laid out at its end for the read as well, so two rails that trade places (the sidebar opening as the side panel steps out of its way) leave the pages where both put them.
- **A width script sets from the room there is joins as a `SlidePart`.** A split's shares are one: computed in a render from the row's measured width, they run a frame or two behind the row and the sides visibly bounce. Through a slide the left side's width is a line in CSS from where the slide finds it to where it leaves it, against the row's own width (`SIDE_PLACE_HELD` in `group-view.tsx`), and no render runs per frame. A side that opens with the slide, as the side panel steps out to make room for it, starts that line at nothing at the row's end and comes in with the room, since its share of a row that has yet to widen is a sliver. A side that starts to open or close mid-slide ends that hold at once, since motion moves the places from there. The row lays itself out for every read after the rails, moving or not, so its shares are those of the row the rails leave.
- **Whatever stops a slide lets the pages go.** A spring that is stopped never lands, so the rail ends its hold from every place that stops one (a drag taking the handle, a width redrawn at once, an unmount), and the room's spring is put at rest once it is within half a pixel, so the pages are let go into a room that has stopped moving. Every page held is let go, one whose tab group went behind another mid-slide included.

What decides a second slide has to decide before the first one's first frame. The side panel's room follows the sidebar's open flag, and a side opening or closing, in a layout effect for that reason, and a rail starts its slide in one: decided a frame later, the pages take a width neither slide leaves them at. As a window opens it is decided in the first render (`useSidePanelRoomAtStart`), so a window too narrow for the panel never shows it sliding away.

A new sliding width does the same: mark the page beside it with `heldThroughSlides` (it stands alone in the frame it fills, a flex row) and call `holdPageWidths` as the slide starts, with the element the slide moves. `StudioSidebarRail` calls it for every slide it runs and a split's row for a side opening or closing (`group-view.tsx`). The page of each side of the tab group up is marked (`SideCard`), and so is the folder beside its places in Files (`computer-page.tsx`).

Pages nest, a folder's inside its side's. A slide holds the outermost pages beside what it moves: a page that what moves is inside of keeps its width and is left alone, and a page inside a held one follows it, laid out once when the one around it is. One a slide of its own already holds (a folder whose places are sliding as the sidebar starts to) is read again with the page around it at its new width. A page out of sight, a folder in a tab group behind the one up, is left alone. A CSS `transition` on `width` with content beside it, or a spring on a flex basis, is the shape to look for when a resize animation feels rough.

A height is held the same way. A bar over a page that grows in or folds away (the bookmarks bar, a sign-in bar) calls `usePageHeldThroughFold` (`apps/studio/src/client/lib/page-height-hold.ts`): the page under it takes the height the fold leaves it at on the first frame, against the bottom of its frame, which a tab's `Bare` hands the bars over it. Bars folding over one page at once share the hold: the height is read with each at its end, and the page is let go with the last. That frame stands inside the one holding the page's width, so `useBrowserSlot` cuts a web page to every `data-guest-clip` box around it, not the nearest alone. A web page under the bookmarks bar took six sizes as the bar showed; held, it takes one.

## Gotchas

- **Never put a container above portalled floating UI.** floating-ui treats any element whose `container-type` isn't `normal` as a containing block for fixed-position content (`isContainingBlock` in `@floating-ui/utils/dom`) and subtracts that element's rect from every position it computes. Chrome does _not_ actually make one, so the correction is pure error: every menu, popover, tooltip and context menu shifts by the container's offset. It is silent, it grows with distance from the container's origin, and near the top-left it is small enough to look plausible. A context menu landing under the cursor also puts a destructive item where the click lands. This is why `@container/app-content` wraps the route content instead of the window's content column: the portal target is the route's sibling, so the container must stay below it. Verifying that Chrome doesn't create a containing block is _not_ sufficient -- what matters is what the positioning library believes.
- **A container query naming a container that has no matching ancestor does not match, silently.** There is no warning and no fallback. This is why the breakpoint variants are not globally redefined as container queries: dialogs portal outside `app-content`, and every `sm:max-w-*` on them would quietly stop applying.
- **CSS `zoom` splits an element's px in two.** Inside a box with a CSS `zoom` of its own (a Word document's pages), `getBoundingClientRect()` and `offsetWidth` differ by the factor. See [`docs/findings/css-zoom-rect-vs-layout-px.md`](../findings/css-zoom-rect-vs-layout-px.md).
- **The app window has `minWidth: 900`** (`apps/studio/src/electron-main/windows/app-window.ts`), so `sm:` (640px) and `md:` (768px) are always true up to a zoom of 1.1 and turn false on a small window zoomed further. A layout that has to answer to its room uses the container.