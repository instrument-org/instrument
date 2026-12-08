# Page holds through slides, splits and bar folds

Reviewed: snapshot at `8c67f5e77`

A bug hunt over the work that holds a page at one size while something beside it animates: the sidebar and side panel slides, a split's side opening or closing, the Files places sidebar, and the bookmarks and sign-in bars. One reader read `page-width-hold.ts`, `page-height-hold.ts`, the rail, `group-view.tsx`, the side panel and `use-browser-slot.ts`, and drove 62 scenarios in a running development build, of which 12 misbehaved, from the five causes A to E. F to H were found by reading.

## Findings

### A. A page whose tab group goes behind another mid-slide stays held

- Status: fixed
- Where: [page-width-hold.ts:61](/apps/studio/src/client/lib/page-width-hold.ts#L61), [group-view.tsx:1463](/apps/studio/src/client/components/window/group-view.tsx#L1463)
- What: Toggle the sidebar, or open or close a split, and bring up another tab group within about 250 ms. A side's page is among the pages only while its group is up, and only those were let go, so back in the group the page stood at the width the slide gave it, cut or with a blank strip beside it, until the next whole slide.
- Evidence: A group switch 0, 50, 150 and 250 ms into a sidebar slide left the page held in 4 of 6 runs (320 and 450 ms did not); 0 of 6 after the fix.

### B. A split opening as the side panel steps out of its way lays the side that stays out at a width it does not keep

- Status: fixed
- Where: [group-view.tsx:599](/apps/studio/src/client/components/window/group-view.tsx#L599), [use-side-panel-room.ts:132](/apps/studio/src/client/components/window/use-side-panel-room.ts#L132)
- What: Sidebar and side panel open beside a chat, then New Tab in Split. The sides were laid out for the read at the share the row had before the panel left, and the panel's room was decided a frame after the side started to open, so the chat was laid out at 448 px, cut as its card closed to 360 px, and laid out again at landing.

### C. A side closing during a rail's slide leaves the other at its split width over a blank row

- Status: fixed
- Where: [group-view.tsx:837](/apps/studio/src/client/components/window/group-view.tsx#L837), [group-view.tsx:500](/apps/studio/src/client/components/window/group-view.tsx#L500)
- What: Hide the sidebar and close a split within the slide. The slide's hold on the two places overrode the closing side's motion and the read of where it ends, so the side that stays stood 448 px wide in a 1224 px row for about 200 ms after everything had stopped, then jumped.

### D. A bar folding during a rail's slide lets the web page show over the side beside it

- Status: fixed
- Where: [use-browser-slot.ts:104](/apps/studio/src/client/hooks/use-browser-slot.ts#L104), [page-height-hold.ts:46](/apps/studio/src/client/lib/page-height-hold.ts#L46)
- What: A web page in the right side of a split, the bookmarks bar hidden and the sidebar hidden within one slide. The web page was cut to the nearest clipping box alone, the frame holding its height, which is as wide as the page held at its end width, so it covered up to 136 px of the chat for 12 to 14 frames.
- Evidence: 3 of 9 bar and sidebar cases showed it; 0 of 9 after the fix.

### E. The Files places sidebar sliding as the window sidebar starts to leaves the folder 224 px off

- Status: fixed
- Where: [page-width-hold.ts:100](/apps/studio/src/client/lib/page-width-hold.ts#L100)
- What: Toggle the places sidebar, then the window sidebar within the slide. The second slide left the folder alone as a page inside a held one, at the width the first slide read before the sidebar moved, so it was cut or stood beside a blank strip until both landed.

### F. A held page with no box is never let go

- Status: fixed
- Where: [page-width-hold.ts:69](/apps/studio/src/client/lib/page-width-hold.ts#L69)
- What: A page whose frame has no box takes no width, and was let go only by the width it had. Nothing registered is hidden that way; found by reading.
- Note: The same change as A.

### G. Two bars folding over one page share one hold

- Status: fixed
- Where: [page-height-hold.ts:31](/apps/studio/src/client/lib/page-height-hold.ts#L31)
- What: The bookmarks bar and a sign-in bar folding at once each held the page: the second read its height with the first mid-fold, and whichever landed first let the page go for both. Found by reading, and shown by a test with two bars.

### H. A folder in a tab group out of sight is held on every slide

- Status: fixed
- Where: [computer-page.tsx:811](/apps/studio/src/client/components/window/computer-page.tsx#L811)
- What: The folder beside its places is among the pages whether or not its tab group is up, so each sidebar slide read and set its width, which lays out contents a group out of sight is meant to skip.

### I. Escape leaves the floating side panel up while the caret is in the composer

- Status: fixed
- Where: [side-panel.tsx:343](/apps/studio/src/client/components/window/side-panel.tsx#L343), [prompt-editor.tsx:710](/apps/studio/src/client/components/prompt-editor.tsx#L710)
- What: The floating panel closes on an Escape nothing has taken, and the composer takes Escape for the chat's own use before it gets there.
- Note: Older than the work reviewed, by history: the panel's listener and the composer's handler both predate it. The panel takes the press first, unless a menu or dialog is up over both.

## Not covered

A window resized mid-slide, the sign-in bar in a running build, Quick Look, and Windows and Linux.
