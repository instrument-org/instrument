# In-app browser: full-page screenshots tile unless taken a viewport at a time

**Status:** resolved 2026-11-24: `agent-browser screenshot --full` is taken a viewport's worth at a time and joined. What follows is why one capture of the whole page cannot work, and what the joined one leaves out.

See also [in-app-browser-device-emulation.md](in-app-browser-device-emulation.md): `Emulation.setDeviceMetricsOverride` (an agent's `set viewport`) reached the same root cause via a different CDP entry point, and is served by resizing the guest rather than overriding it. [browser-guest-raster-cap](browser-guest-raster-cap.md) measures the ceiling a guest's surface runs into, 1.3x the window per axis, which a full page is normally taller than.

## Symptom

`agent-browser screenshot --full`, sent to the guest as the one capture agent-browser asks for, produces a vertically **tiled**, far-too-tall image — the top of the page repeated many times — instead of a real full-page capture.

## Root cause

The in-app browser is an Electron `<webview>` guest, and its **compositor surface is pinned to the on-screen viewport**. A full-page screenshot uses CDP `Page.captureScreenshot` with `captureBeyondViewport: true`, which asks Chromium to render past the viewport. The guest can't rasterize beyond the viewport, so Chromium fills the over-viewport clip by **tiling the top of the page**.

(Secondary, not the main issue: agent-browser once built its clip from the deprecated device-pixel `contentSize` instead of `cssContentSize`, which doubled the tiling on HiDPI. It reads `cssContentSize` as of 0.44, and that alone does not help.)

## What we tried — all still tile

- **Rebuild the clip from `cssContentSize`** (correct CSS px): still tiles. It's a surface cap, not a clip-units problem.
- **`Emulation.setDeviceMetricsOverride`** to the full document height: still tiles.
- **Grow the guest element** to the document height and poll `getLayoutMetrics` until the visual viewport reports the new height, then capture (the approach some webview-based apps use): the **layout** viewport grows, so the poll passes, but the **rasterized surface does not** — so it still tiles. Verified in the running app.
- **DOM-serialization libraries** (snapdom / html-to-image family): avoid tiling, but drop cross-origin images, iframes, and canvas/WebGL, which makes them unreliable for arbitrary sites. Rejected.
- **Scroll-and-stitch**: works in principle (real pixel slices) but sticky/fixed headers repeat in every slice and it needs stitching + overlap handling. Deferred.
- **`captureBeyondViewport: false` with a clip outside the viewport**, which skips the work that makes long pages slow (below): the guest draws only what it has rasterized, the viewport, so the rest of the clip comes back as the page's background.

## What works: one capture per viewport's worth, none of them scrolled

Every attempt above asked the guest for one image larger than its surface. The guest does draw a `captureBeyondViewport` clip correctly wherever it lies in the document, without scrolling, as long as the clip is no larger than the viewport: Chromium moves what is drawn under the surface for that one capture and puts it back. So the gateway cuts the page into viewport-sized clips, captures each, and copies them into one bitmap (`packages/workspace/src/lib/pictures/capture-clip.ts`). The same path serves `screenshot <selector>` for an element larger than the viewport.

This is not scroll-and-stitch, and does not have its problem. The page is never scrolled, so it is laid out once, at the scroll position it is at, for every piece: a `position: fixed` header is in the image once, where that scroll position puts it, and a sticky element is where it is stuck now. Nothing is hidden and no overlap is trimmed by comparing pixels. `scrollY` and the visible view are the same after the capture as before.

Measured in the running app (macOS, 1280x800 and 577x800 at device scale 2, on a Display P3 screen):

- **Every piece is the viewport's size.** The last piece of a row or column reaches back over the one before, and the overlap is skipped by position. A clip that lies inside the visible viewport (an element in view) is cut out of one capture of the visible viewport, taken without `captureBeyondViewport`; one that fits the viewport but lies outside it is cut out of one viewport-sized piece. On a zoomed page the clip is read in the page's own px and taken in the unzoomed px the debugger reads (`clipAtZoom`), with the viewport's size from the visual viewport, which keeps the fraction a zoomed page measures it as (1163.636 at 110%, where the layout viewport says 1163). A local page of 12,000 numbered rows came back with no missing, repeated or misplaced row at zoom 1 and no seam at 110%, and a 3000 px wide element with no wrong column.
- **The image is sRGB.** The guest returns a capture in the display's color space, tagged with the display's profile when it is exactly the viewport's size and untagged otherwise, so mixed pieces decode as two colors (`rgb(0, 128, 128)` read as itself in full pieces and as `rgb(55, 126, 127)` in a short one). The picture worker converts the joined pixels to sRGB and drops the tag (`pictures/srgb.ts`, used by `join-pieces.ts`), for the matrix-and-curves profiles Chromium makes for a display. Over all 16.7 million colors it is within 1 of Electron's `nativeImage` on 0.6% of channels and equal on the rest; `nativeImage` itself is not available in the workspace host or its worker. A profile it cannot read (a lookup-table one) is kept as the image's tag instead, a PNG's color chunks or a JPEG's ICC profile. The viewport screenshot main takes (`capturePage`) is already sRGB.
- **Lazy content stays unloaded.** Nothing scrolls, so an `IntersectionObserver` never fires and a `loading="lazy"` image far below the viewport is its placeholder. Chromium loads lazy images within a few viewports of the visible one, so those near the top are there. Headless Chrome behaves the same way for the same reason.
- **An inner scroller is one screen.** The capture is of the document. A page whose content scrolls inside an element of its own has a document one viewport tall, and that is the image; `screenshot <selector>` on the scroller's content captures the rest.
- **The image stops at 16384 pixels a side** (`MAX_SCREENSHOT_PIXELS`): Chromium's largest texture, and where its own DevTools cuts a full-size screenshot. At device scale 2 that is 8192 CSS pixels, about ten viewports. The command says so under the saved path when a screenshot is that large.
- **The page gets a `resize` event per piece beyond the viewport**, from Chromium's emulation for the capture, with the size unchanged: 3 for a 3000 px wide element, 33 for a full page of 33 pieces, none for an element in view. No `scroll` event fires.
- **Long pages used to stall, and the cause is in Chromium.** Before every capture with `captureBeyondViewport`, `PageHandler::CaptureScreenshot` lays the page out at a viewport one pixel square (a workaround for a scrollbar bug) with the whole document recorded. Text there wraps a word or less to a line: a trace of one piece of Wikipedia's India article showed a document 5.46 million device pixels tall and 63.7 s in Layerize, so a freshly loaded India or China article failed every capture with main's 20 s command timeout (`page_wedged` to the agent, 4 of 4 attempts). While the pieces are taken, the page adopts a stylesheet that holds `html` at the page's width under a `(max-width: 10px)` media query, which no real viewport matches (`answer-capture.ts`). The same India piece then took 281 ms in place of 51 s and came back byte for byte the same, and freshly loaded India, China, United States, Germany and World War II articles each captured whole in 2.8 to 4.1 s.
- **The guest must stay awake.** A parked guest is put to sleep five seconds after an agent's last command when no working agent drives it, and a sleeping guest draws nothing, so a capture still running then would wait on a frame forever. The entry counts captures in progress (`capturesRunning`), which `isGuestBusy` reads.
- **Joining happens off both main threads**, in the workspace host's picture worker (`pictures/worker.ts`) and its thread pool. A PNG at the cap took about 0.6 s after the last piece on a desktop Mac: each piece's rows are unfiltered, converted to sRGB and filtered again, then compressed on several threads (`joinedPng`). A JPEG, or an element wider than the viewport, is decoded and drawn into one bitmap instead, which takes longer.

## What might still improve it

- Loading lazy content first would mean scrolling the person's page, which the capture avoids on purpose; an agent that needs it can scroll and wait itself.
- A page whose layout at a one-pixel viewport is costly for a reason other than its width (a script on `resize`, say) still pays for it once a piece. A capture that takes over 20 s fails with main's timeout, whose message to the log speaks of a covered window rather than a busy page.
- Pinch zoom (a visual viewport scaled inside the layout one) was not measured.
