# Reproducing bugs in the live Studio UI

## Debug pages first

The `/debug/*` routes are worth checking before reading the DOM by hand. In developer mode, Command K lists every one of them.

- **`/debug/components/transcript?scenario=<id>`** -- a chat played through a scripted scenario (`routes/debug/-transcript/scenarios.ts`), so a transcript rendering bug can be reproduced without a model turn.
- **`/debug/components/*`** -- the app's components in the states the product draws them in.

If what you need isn't visible there, a new scenario is usually cheaper than a one-off script.

## Reading inside a web page

```bash
scripts/studio-drive run $F -e 'return page().eval("({ w: innerWidth, h: innerHeight })")'
```

`tab(name).page()` reads a page in another tab. To prove a layout mismatch, compare the guest's own viewport with its container's `getBoundingClientRect()` from the app's page (`js`), not with a screenshot.

## Measuring on screen

A screenshot is in device pixels and the app adds its own zoom, so never convert its pixels by hand. Measure with `thing.box()` or `thing.measure(...)`, which answer in CSS pixels, and keep the screenshot for a person to look at.
