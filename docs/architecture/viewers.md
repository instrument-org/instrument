# Viewers

A viewer is a web page an agent writes so a file type the app can't show opens in a file tab, and can be edited there. It lives in the workspace beside the skill that knows the format, and runs only while the Developer flag Viewers is on.

The code: `apps/studio/src/shared/viewers.ts` (manifest, bridge, policy), `shared/viewer-bar.ts` (the bar's controls and keys), `electron-main/lib/viewers.ts` (listing and serving), `electron-main/lib/viewer-saves.ts` (writes), `client/components/extension-viewer.tsx` and `viewer-bar.tsx` (the frame and its bar), `client/components/window/viewer-page.tsx` (its page). Working example: `fixtures/viewers/pixquare`.

## Where it lives

```
Skills/<id>/
  SKILL.md
  viewer/
    viewer.json
    index.html
    icon.svg       (optional)
    sample.px      (optional)
    ...            any other files index.html loads
```

`<id>` is the skill's folder name, which names the viewer everywhere. A viewer in Skills shows the files of its types. When several open one type, the first by id shows it until the person picks another from View With in the file's menu, or Default (No Viewer for a type only a viewer shows); the pick applies to every file of the type, its icon and picture included.

## `viewer.json`

```json
{
  "name": "Pixquare",
  "description": "Shows the artwork, its layers and its frames.",
  "extensions": ["px"],
  "icon": "icon.svg",
  "sample": "sample.px",
  "edits": true
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `name` | yes | What the bar, the menus and the page call it. |
| `extensions` | yes | The types it opens, without the dot. |
| `description` | no | One sentence on its page. |
| `icon` | no | An SVG or PNG in the folder, worn by its files and its page. |
| `sample` | no | A file in the folder, which its page's Open Sample opens beside the page. |
| `edits` | no | `true` lets it write the file it was handed through `save`. |

A manifest that doesn't read leaves the viewer out. A field that doesn't read (an icon outside the folder) is left out on its own.

## The bridge: `window.instrument`

The app puts a script at the head of `index.html` that gives the page `window.instrument`. The page does nothing else to talk to the app.

```js
const file = await instrument.file(); // { name, bytes: Uint8Array, modified, hash }
draw(file.bytes);
instrument.ready(); // within 3 seconds, or the file shows without the viewer
instrument.on("file", (file) => draw(file.bytes)); // the file was written
```

| Call | What it does |
| --- | --- |
| `file()` | The file: `{ name, bytes, modified, hash }`. |
| `ready()` | Says it has drawn. Without it within 3 seconds, or with an error thrown first, the area shows the file as the app would, with a way to ask for a fix. |
| `on("file", fn)` | The file changed on disk; `fn` gets it again. |
| `on("theme", fn)` | The app's theme changed; the CSS variables are already set. |
| `on("bar", fn)` | A bar control was pressed: `{ id, value }`. |
| `mode` | `"tab"`, or `"thumbnail"` while drawing a card's picture. |
| `theme` | `"light"` or `"dark"`. |
| `canSave` | Whether `save` may write: a manifest with `edits`, drawn in a tab that may change the file (a saved version may not). Known once `file()` resolves. |
| `save(bytes, file)` | Writes `bytes` over the file, where `file` is the version the edit started from (or its `hash`). |
| `bar.set(controls)` | Sets the controls in the app's bar. |
| `worker(path, options)` | Starts a `Worker` from a script in the folder. |
| `folder` | The folder's URL, for a worker's own imports. |

The page reads the app's colors as CSS variables: `--background`, `--foreground`, `--card`, `--muted`, `--muted-foreground`, `--border`, `--primary`, `--accent`, `--destructive`, `--ring`, `--font-sans`, `--font-mono` and the rest.

### Saving

```js
try {
  const written = await instrument.save(newBytes, file);
  file = { ...file, bytes: newBytes, ...written }; // the next save names this version
} catch (error) {
  if (error.reason === "changed") offerToReload(); // written elsewhere since
}
```

A save writes only the file the viewer was handed, and only while it is still the version named; otherwise it is refused with `reason` `"changed"`, `"not-allowed"` or `"failed"`. Nothing is shown to the person per save: undo is the viewer's own. Before an opening's first save the app keeps a copy of the file as it was, up to 20 per file, none for a file over 50 MB; nothing shows those copies yet.

The page can be taken away at any moment (the tab closed, another file or No Viewer picked) and gets no warning, so an edit it is still waiting to save is lost. A viewer that waits a moment before it saves saves at once on `mouseleave`, on `blur`, and when ⌘ or Ctrl goes down.

### The bar

The app draws a bar over the viewer: its name first, whose menu picks the viewer, Default (No Viewer for a type only a viewer shows), Improve, and Details for its page. After the name come the controls the viewer sets.

A viewer draws no toolbar of its own: every button, toggle and choice of tool goes through `bar.set`, and the page itself is the file and its panels (layers, frames, colors).

```js
instrument.bar.set([
  { id: "prev", kind: "button", label: "Previous", key: "," },
  { id: "play", kind: "toggle", label: "Play", pressed: playing, key: "space" },
  {
    id: "tool",
    kind: "segmented",
    label: "Tool",
    value: tool,
    options: [
      { value: "pencil", label: "Pencil", key: "b" },
      { value: "eraser", label: "Eraser", key: "e" },
    ],
  },
  { id: "undo", kind: "button", label: "Undo", key: "mod+z", disabled: !canUndo },
]);

instrument.on("bar", ({ id, value }) => {
  if (id === "play") setPlaying(value); // a toggle's new state
  if (id === "tool") setTool(value); // the segment picked
  render();
  setBar(); // the bar shows what the last set said
});
```

- Kinds: `button`, `toggle` (`pressed`), `segmented` (2 to 6 `options`, `value`). Every control has `id` and `label` (text, 24 characters at most) and may be `disabled`.
- At most 8 controls; a longer list is refused. `bar.set` replaces the last set; call it again whenever what a control shows changes.
- `key` is a hint the control's tooltip shows: modifiers `mod` (⌘ on a Mac, Ctrl elsewhere), `ctrl` (Control on a Mac), `alt`, `shift`, then one character or a named key (`space`, `enter`, `escape`, `tab`, `backspace`, `delete`, `up`, `down`, `left`, `right`, `home`, `end`, `pageup`, `pagedown`, `f1` to `f12`). A key that doesn't read shows no hint.
- The viewer answers its own keys with a `keydown` listener while it has the keyboard. A key the app binds (⌘T, ⌘W, ⌘1 to ⌘9, ...) reaches the app first.

### Files and workers

The page may load any file in its own folder by a relative URL: scripts, styles, WASM, fonts, pictures, data. A link that leads out of the folder isn't followed. Writing any of these files reloads an open viewer, except the manifest, the sample, hidden files and `node_modules`.

```html
<script src="parser.js"></script>
```

```js
const wasm = await WebAssembly.instantiateStreaming(fetch("decoder.wasm"));
const worker = await instrument.worker("decode-worker.js");
```

A worker script runs from a `blob:` URL, so it imports other files by full URL: `importScripts(instrument.folder + "lib.js")` in the page's terms, passed to it in a message.

### Zoom

The app's zoom (CSS `zoom` on the window's root) reaches the frame as its page zoom: inside it, pointer coordinates, `getBoundingClientRect()` and layout sizes all stay in the page's own px, and `devicePixelRatio` rises with the zoom (2 at 1x on a Retina screen, 2.5 at 1.25x). So a viewer needs no zoom handling for layout or clicks, and the host never passes coordinates across the frame. A canvas sizes its buffer from the current `devicePixelRatio` and redraws when `matchMedia(`(resolution: ${devicePixelRatio}dppx)`)` changes, since a zoom change can arrive without a resize.

## Limits

- The page runs in a sandboxed frame with an opaque origin: no cookies, storage of the app's, or other pages.
- No network: it loads nothing but its own folder, and `fetch` reaches nothing else.
- No frames, forms, popups or navigation.
- It reaches the file it was handed, and only through the bridge; it writes only that file, and only with `edits`.
- In a card's picture (`mode` `"thumbnail"`) it can't save, set the bar, start a worker, or load files from its folder: everything it needs has to be in `index.html`.
- The person can switch any type back to Default or No Viewer with View With in the file's menu.
