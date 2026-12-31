# Drawing from snapshots

A snapshot is Studio's own page in one state, and `snap(state, edit)` draws a frame from it at true size, edited by name. What the edit leaves alone is the app itself, so there is no component to read and nothing to get wrong.

## Pick a state

The library is `.agents/wireframe-kit/snaps/` in this checkout, or wherever `SNAP_LIBRARY` points. Git ignores it, and each worktree keeps the screens of its own branch. A worktree without one starts from the main checkout's, which is quicker than capturing every state again: `cp -cR "$(git worktree list --porcelain | head -1 | cut -c10-)/.agents/wireframe-kit/snaps" .agents/wireframe-kit/snaps` (a clone on macOS, so it takes no room; leave out `-c` elsewhere). Never keep a library in a synced folder such as iCloud Drive: a capture rewrites hundreds of files. `INDEX.md` lists the states. Each has three files under `states/`: look at `<name>.png`, search `<name>.outline.txt` for the name of a control, and leave `<name>.json` alone.

```bash
node .agents/wireframe-kit/snap/peek.mjs tg-chat-alone-panel "Add an app" '{"role":"button","contains":"Add"}'  # elements as compact HTML, to clone or restyle
node .agents/wireframe-kit/snap/capture.mjs tg-chat-alone-panel         # take a state again, in about a minute
```

Capture a state when the library lacks it, the screen has changed since the date in `INDEX.md`, or `INDEX.md` marks it **before** a commit (taken before the app dropped something every state shows, such as the bell) or lists it under "Not in capture.mjs". A new one is an entry in `STATES` in `snap/capture.mjs`, in your own worktree: a name, a line on what it shows, its themes, and how to reach it. The capture runs off screen on an invented workspace and leaves every other state as it was. For a state the app can't reach on demand (a failure, a slow load, a screen not built), edit the nearest one.

## Draw it

```html
<script>frame({ title: "Side panel", now: true, note: "…", body: snap("tg-chat-alone-panel") })</script>
<script>frame({
  title: "Side panel: Browse apps",
  note: "Under Add an app, Browse apps opens the Apps page on its shelves.",
  body: snap("tg-chat-alone-panel", ($) => {
    const add = $({ role: "button", text: "Add an app" });
    add.after(add.clone().text("Browse apps"));
  }),
})</script>
```

- `$(target)` finds one element: its exact words, or `{ contains }`, `{ role, text }`, `{ label }`, `{ selector }`, `{ within, text }`, with `nth` for one of several. One that matches nothing draws the frame as an error naming the close matches, which `check.mjs` prints.
- Edits: `.text()`, `.html()`, `.replace()`, `.before()`, `.after()`, `.append()`, `.prepend()`, `.clone()`, `.remove()`, `.attr()`, `.addClass()`, `.css()`, `.look(target)`, `.find(target)`, `.up("li")`. The skill's `snapshots.md` has the details of each.
- Edits mark nothing: `.note("words")` adds a callout and `.fresh()` NEW, only where the reader should look.
- New markup can use the app's classes written out whole (`bg-popover`, `text-muted-foreground`, `shadow-sm`). A clone of a neighbor is closer than a kit function, which gets only the app's stylesheet there.
- A wholly new surface can replace one region and keep the window around it real. `$.root.append(...)` puts something over everything.
- The in-app browser's page is a picture, so draw over it. Native macOS menus and dialogs are in no snapshot; the kit's `mac.js` has them.
- A dark capture is `<name>.dark`. The build adds each state a part names, so a part never runs the skill's `add-snapshot.mjs`.
- The `source` line says the frames are snapshots of Studio, the date they were captured, and what you drew yourself.

## When something is off

The room starts from `snap/seed/wf-pricing.seed.json`: the files its folder holds (`snap/seed/files/`) and the chats it runs through the model. A machine without the seed makes it on its first capture, which takes a few minutes longer. To give the app something the seed lacks (a kind of chat, a file type, a project), add it to the recipe, delete the cached seed (`~/Library/Caches/instrument-studio-drive/*/walkthrough-seeds/wf-pricing` on a Mac) and capture again.

The seed's chats run on the Claude model of the Instrument account you are signed in to, so an account that can't run it (a trial ended, a limit reached) makes chats that stop on their first message. Check the `chat` state's picture after a new seed: it shows an answer with a table. The capture leaves out a chat's billing note, which belongs to that account and not to the screen.
