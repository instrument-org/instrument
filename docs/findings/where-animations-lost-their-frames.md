# Where animations lost their frames

**Status:** a record of causes found and fixed, each measured at the time; two leads still open (below). Checked against the code 2026-12-30.

These are things that were found making motion in Studio stutter, what was measured, and what was done about each. They are not rules. Each was the best answer found for one case, a few were reversed later, and a new approach that measures better is worth more than matching what is here. Read the cited commit before relying on a number: its body has the setup, the trace and what was rejected.

The one part already written up as architecture is holding a page at one width or height through a slide ([responsive-layout.md › Animating a width](../architecture/responsive-layout.md#animating-a-width)). Hover and press feedback not easing is a [decision](../decisions/2026-07-27-hover-and-press-feedback-does-not-ease.md), and which text moves is a [principle](../principles/text-animates-when-changed-out-from-under.md).

## How the measuring was done

Most of these were found with per-frame sampling or a CDP trace against a driven instance (`scripts/studio-drive`, `studio-chrome-devtools` skill), often at 4x CPU slowdown, counting frames over 16 or 33 ms, style recalcs, elements styled and paints. A dev build overstates costs; several were rechecked on a production build on a laptop. 2d72ba3d0 and 9a4b26f8c added the drive probes that time tab switches and trace parks, placements and a CPU profile.

## What was found

### Animated properties that cannot run on the compositor

Motion on `left`, `top`, `width`, `height` or `background-position` lays out or repaints every frame; `transform` and `opacity` on an HTML element usually don't.

- The capture's flight into the corner animated position and size: one 100 ms frame per flight. Moving only a transform, every frame was 16 to 18 ms (543247fec).
- The working shimmer animated `background-position` on text clipped to its background: 145 paints a second across five shimmering places. A copy of the text masked to its glyphs with a bar sliding by `translate` took it to none (b40e530d8, whose body lists the rejected variants).
- The composer's attachments row grew from height 0 when a file landed. Under a chat it shrank the transcript's scroller every frame: one layout of the whole transcript per frame plus its scroll pinning (`scroll-owner.ts` `onResize`, which forces layout), about 40 ms of layout and 37 ms of resize work over the 400 ms in a 300-turn chat, against 1 layout and under 1 ms of pinning with the row put in at full height. Longest frame in that window 34 against 18 ms at 1x, 117 against 83 ms at 4x, dev build. The row and the notes docked above the box now fade at full height. The larger stall on a first paste is the commit that makes the draft, which re-renders the window shell, the command menu and the transcript; not acted on.
- `transform` on an SVG element did not run on the compositor: the planning dot cost 188 style passes over three seconds, 25 as a plain element with the same gradient (d4880ae3d).

### Selectors and properties that restyle far more than they look like

- A `:root:has(...) *` rule made Chromium invalidate the whole document whenever a matching subtree landed, as every streamed reply row did: 3.6 s of style recalc in a replay at 4x against 0.42 s once the rule keyed off an attribute a MutationObserver keeps (af96d38ff). That commit commits to no `:root`, `html` or `body` `:has()` subject; nothing lints for it.
- A `:has()` in a compound Chromium tests on every ancestor flags them all. `.prose-custom > div:first-child:has(pre) pre` is matched from each `pre` upward, so every ancestor `div` that was a first or last child had `:has(pre)` tested on it and kept the flag, up to the window's own wrappers, from the first code block drawn anywhere until reload. Each element inserted under a flagged ancestor then restyled that ancestor's whole subtree: a streaming reply restyled about 1,400 of the window's 2,200 elements every frame, against 62 with the `:has(pre)` dropped, which matches the same elements without it. Style recalculation over a 300-word reply went from 2.1 to 2.4 s down to 0.17 to 0.19 s on a production build on a Mac Studio, and with the window's renderer on the efficiency cores about 400 of 720 frames were drawn before and all of them after (the commit that drops `:has(pre)` from the code block's edge rules). Scrolling a long chat paid it too, since turns mount as they near the viewport: over 27,000 px of a 300-turn chat, style recalculation was 1,254 ms with the rule and 108 ms without, and 44 to 47 of 90 frames ran over 25 ms against none. The flag alone costs nothing: a page with only that rule restyles 2 elements per insert. It takes two more things in the sheet, each as harmless alone: any rule Tailwind's `group-has-*` writes (`:is(:where(.group\/x):has(…) *)`), which makes a flagged ancestor mean "restyle everything under it", and any `:has()` argument every element can match (`:has(+ *)`), which makes every insert count. The app's sheet has both, so one rule of the first kind is the whole cost. A compound that names a class, id or attribute stops the walk before `:has()` is tried, an argument that reaches siblings only (`:has(+ * + *:hover)`) depends on no insert inside them, and child combinators alone try it on one element; all three restyle 1. A block has to stream in to show it: a finished, highlighted block drawn once did not flag the wrappers above it. A trace's `disabled-by-default-devtools.timeline.invalidationTracking` category names the nodes and the rule. The flags outlast a rule deleted at runtime, and `location.reload()` keeps the cached stylesheet, so compare two builds only after `Page.reload` with `ignoreCache`, with a code block on screen in both. `apps/studio/scripts/check-has-selectors.ts` fails on the shape, and `streamed-insert-restyle.browser.test.tsx` counts what each word of a streamed reply restyles under the app's sheet.
- A rule with `:has()` that ends in something most elements match restyles the window from wherever it is used. `.gray-but-dots :has([data-icon-dot]) > :not([data-icon-dot], ...)` was for the side panel alone, but for an insert under any element some `:has()` depends on, Chromium restyles what the end of every `:has()` rule could match, and the window's own wrappers are such elements. Each word of a long streaming reply restyled 7,645 elements in 120 ms on an Intel MacBook, which drew 4 to 13 frames a second, and the window's memory climbed past 800 MB in style objects. With that rule gone, and two that ended in `[data-slot=...]` and in a table's fades ending in names of their own, a word restyles 14 elements in 1.5 ms. An attribute counts by its name and not its value, so `[data-slot=x]` reaches every element with a slot. `check-has-selectors.ts` refuses the shape, and `chat-renders.browser.test.tsx` counts what an update restyles in the whole window; the count over a reply on its own passed, since nothing around that reply was marked.
- A custom property on the split row's scroller, changed per frame to place the gutter, was inherited by every element of both sides and restyled them all each frame (ac6fc8245).
- A modal Radix menu still restyles the whole document twice on open, about 3 ms per thousand nodes (noted in 620e993e4, not acted on).

### Work kept mounted behind the screen on show

Tabs, tab groups and sides hidden with `visibility` and `opacity` stayed in layout, so a rail slide laid out and styled all of them. `content-visibility: hidden` cut elements styled per sidebar toggle from 41k to 53k down to about 5.8k with a chat up, and main-thread time by about half (0be457858, `group-view.tsx`). The transcript deliberately does not use it on rows, since paint containment clips hover chrome that overflows a row (`message-scroller.tsx`).

Related: a split re-rendered both side cards on every frame of a rail slide because it kept the row's width in state; handing them the same props took that from 34 renders to 2 (c799139b8). A split whose share follows a chat side's width still renders per frame.

### Looping animations out of sight

A spinner or shimmer left running in a closed rail costs nothing: the sidebar's spinners, kept mounted while it is away, sit under a container of width 0 with `overflow: hidden` and opacity 0, and Chromium then neither begins nor draws a frame for them. Opacity 0 alone, unclipped, still begins a frame every vsync without drawing one, and `content-visibility: hidden` stops the animations outright. Measured in headless Chromium with six of the app's spinners over 2 s: 121 frames drawn while visible, 0 begun or drawn in the closed-rail shape, 120 begun and 0 drawn at opacity 0 alone. A spinner is a transform on an HTML element with `will-change`, so a visible one draws frames but never repaints (`ui/spinner.tsx`).

### A heavy mount landing on the motion's frames

When the thing that animates in also mounts expensive content in the same task, the mount takes the frames.

- A split's new side mounted its whole content on the click: an 83 to 117 ms frame stalling the side panel's slide. Deferring the content behind an empty card (`useDeferredValue`) took the longest frame to 33 ms (674a1ce55).
- Waiting for that content before growing then left the click sitting still for 150 to 290 ms on a Markdown file. Starting the grow on the click and mounting after it landed brought click to movement to 61 to 85 ms (e50277cc1).
- Setup mounted the next page in the task that started the leaving page's slide. Mounting a frame later, with the leaving slide already on the compositor, removed a 65 to 70 ms freeze (56465ff14).
- A link opened beside a chat started a page process on the click frame; taking the window's spare guest instead kept that off the slide (7283d0231).
- All Tabs' switch grew its pictures into the window in the task that closed the menu and brought the tab group up, with the corner radius among the keyframes. With the renderer slowed 6x the flight began 494 to 760 ms after Return, and 2 of 10 flights showed one frame. Started two frames before the switch is asked for, on `transform` alone, 10 of 10 flights showed 12 to 15 frames with no wait over 35 ms while tasks of 437 to 750 ms held the thread (638ff524e). A keyframe on `border-radius` keeps an animation on the main thread, so the corners are a static clip around what moves; the two changes were not measured apart. A flight that starts before the switch cannot read where the tabs land, so it works that out from the group on screen, the side panel of each group and the split's own widths; landing where the group on screen was and moving onto the tab afterwards read as a second motion (da210bda0, reversed by ddc45440f).

### Shaders compiled on an app's first launch on a computer

The GPU compiles what a kind of drawing needs (a Graphite pipeline: a gradient, a path, a blur, each again for multisampled raster and for redrawing part of a tile) the first time the app draws it, and macOS keeps the compiled result per app in `$(getconf DARWIN_USER_CACHE_DIR)/<bundle id>.helper/com.apple.metal`. On a first launch, which is setup, every new kind of drawing stalls the frame it first appears in. On a MacBook (M5) a cold run of setup lost 416 to 501 ms on Welcome to the folder page, 100 to 133 ms on the model step to Apps and up to 150 ms in the fade into the app; with the cache warm all three drew on time. Every later run is warm, so a second walk, a Back and Continue loop, or a dev instance used before shows none of it, which is how four rounds of setup fixes each looked done. A new preview build is a new bundle id, so it is cold again.

To measure cold, move that `com.apple.metal` folder aside (or boot a `--built` instance with a purpose it never had) before launching. In a trace, the cost is `RasterDecoderImpl::DoEndRasterCHROMIUM::Flush` on `CrGpuMain`, and the `gpu.dawn` category names each pipeline as `DeviceBase::APICreateRenderPipelineAsync`. Not helping: `--enable-skia-graphite-precompilation` and `--gpu-rasterization-msaa-sample-count=0` changed nothing, `--disable-features=SkiaGraphite` dropped the app to software rendering, and a still copy of the next page drawn at 1% opacity, at full size or scaled down, compiled too little, since redrawing part of a moving page needs pipelines of its own. Playing the same motion at 1% opacity first did work: setup rehearses Welcome to the folder page and the Apps page's arrival out of sight while the page on screen is still (`setup-rehearsal.tsx`), and on its last page lets the window draw the app and Getting started behind it (setup's layer at 0.999 opacity, which stops Chromium skipping what an opaque layer covers) before fading out.

### Animation that was cut because it cost more than it gave

- Menus, popovers, selects, tooltips and hover cards faded and zoomed over 150 ms. A menu's first frame arrived about 14 ms after the press, so the animation was about ten times the cost of opening it. All of those now open and close at once; dialogs and sheets still animate (620e993e4).
- Stepping an animation to 15 fps (`steps(45)` over 3 s) saved paint on the small shimmer and card glint. On the agent page's arc, which travels across a whole page, it read as dropped frames and saved nothing, because the glow's breathing already had the compositor drawing every frame; that arc runs linear (872c9cb23).

### Animation that ran when nothing was resizing

- Side panel rows grew in on every height change (6c648bd19), which included the first measure from 0, so opening the panel animated every row. They now animate only while the window is resizing and 200 ms after (f465e19fe).
- A CSS transition starts only from a style the element already had, so the sidebar rows' height glide at the short mark runs on a crossing and not on first render or a new row (47c94e409).

## Tried, then reversed

The split's side opening went through five shapes in ten days, each measured and each fixing what the last one exposed:

1. An empty card at zero width that grew in once its deferred content drew (674a1ce55, 11-30).
2. Grown from the click, content mounted on landing (e50277cc1, 12-03).
3. A web page's side slid in whole with its toolbar, since an empty card read as a black slab sweeping across in the dark theme (e9e823d98, 12-09).
4. No slide: drawn at its landed width on the click frame, empty for one frame (ea8f7f068, 12-10).
5. Content mounted on the click frame too, since with no slide the empty card only showed a side with nothing in it (46cdbf614, 12-10).

The rails (sidebar, side panel) kept their slides throughout. Side panel rows animating on any height change and then only on resize (above) is the other reversal. The global `--default-transition-duration: 0s` tried and reverted is in the hover decision.

## Open leads

- The connect banner's fold into the address field still resizes the page under it every frame; the bookmarks and sign-in bars use `usePageHeldThroughFold` (8c67f5e77).
- A split whose share follows a chat side still renders both sides per frame of a rail slide (c799139b8).
- Most of the above was measured on macOS only; Windows and Linux frame costs are largely unmeasured.

## Testing note

Browser tests zero every transition and animation (`apps/studio/src/tests/setup-browser.ts`), so a test of motion checks the values a transition runs between, or turns motion back on for itself as `split-page-hold.browser.test.tsx` does.
