---
name: photoshop
description: "Read and write Adobe Photoshop .psd and .psb files: layers, groups, masks, text and the saved composite. Use when a task opens, makes or changes a Photoshop file."
---

# Photoshop

The format is Adobe's "Photoshop File Formats Specification". Read and write it with [ag-psd](https://github.com/Agamnentzar/ag-psd) (MIT): `npm install ag-psd`, or take the copy at the end of `viewer/index.html`, which defines the global `agPsd` (`readPsd`, `writePsd`, `initializeCanvas`); `make-samples.mjs` shows how to load it in Node.

- `readPsd(bytes, options)` gives `{ width, height, bitsPerChannel, colorMode, children, canvas }`. `children` lists the bottom layer first. A group has `children`; a layer has `canvas` (or `imageData` with `useImageData: true`) placed at `left`, `top`. In Node there is no canvas: pass `useImageData: true` and `skipThumbnail: true`, and call `initializeCanvas` with a `createImageData` before reading 8-bit files.
- `blendMode` is a name (`"multiply"`, `"pass through"` for groups), `opacity` and `fillOpacity` run 0 to 1, `hidden` is the eye, `clipping` clips a layer to the nearest one below without it, `mask` is a gray picture (white shows) with a `defaultColor` outside its rectangle.
- Text, shape, smart object and adjustment layers carry `text`, `vectorFill`/`vectorMask`, `placedLayer` and `adjustment`. Their pixels are what Photoshop last drew, and an adjustment layer has none. Layer styles (`effects`) are settings only; no pixels are saved for them.
- The composite (`psd.canvas`) is the whole image as Photoshop drew it, styles and adjustments included. A file saved with "Maximize Compatibility" off has none worth showing: `imageResources.versionInfo.hasRealMergedData` is `false`.
- Writing: ag-psd writes the layers it is given and never draws a composite. Changing pixels, order, visibility or blending leaves the old composite wrong, so write a new one (`imageData` on the document) or mark it missing as above. Read with `useImageData: true` before writing back, or the canvas's premultiplied alpha changes pixels. Set `invalidateTextLayers: true` after editing text so Photoshop redraws it. Write to a new file and read it back before replacing the original.

## Viewer

`viewer/` is a viewer for the app's file tab: `viewer.json` names it, the extensions it opens and its `icon` (an SVG or PNG beside it, which those files wear in the app), and `index.html` is the whole viewer, self-contained. It reads the file through `instrument.file()`, draws, then calls `instrument.ready()`; `instrument.on("file", …)` hears a new version, `instrument.mode` is `"tab"` or `"thumbnail"`. It has no network and no other file. The person turns it on; an agent cannot.

It shows the saved composite, which is exact. Hiding or showing a layer, or a file with no composite, draws the layers in the viewer: pixels, masks, clipping, opacity, groups, solid-color shapes and the blend modes a canvas has. Adjustment layers, layer styles, smart filters, Blend If, knockouts and the other blend modes are left out, and the bar marks the picture "Approximate" with what it left out. The library is the last script in `index.html`, one line; the viewer's own code is above it.
