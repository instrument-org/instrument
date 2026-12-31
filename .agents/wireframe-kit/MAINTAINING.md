# Maintaining the Studio wireframe kit

The kit is meant to be edited by whoever draws with it. This is how to keep it true to the app. `RAW=3` or `RAW=all` on `build.mjs` also writes frames alone at true size to the temp folder, and a part written as a JS file with `META` and `states` builds as one of frames does.

## Measuring against the app

A baseline frame's `measure` names a state in the snapshot library (`snaps/INDEX.md`, captured by [`snap/capture.mjs`](snap/capture.mjs)): the app's own page in that state at 1280x800, light theme. To check a frame, build the baseline, take the frame alone at true size and look at it beside the state's picture:

```bash
node .agents/wireframe-kit/build.mjs .agents/wireframe-kit/baseline.js ~/wireframes/kit-baseline.html
node .agents/wireframe-kit/check.mjs ~/wireframes/kit-baseline.html --frame 3   # frame 3 at true size
# then look at .agents/wireframe-kit/snaps/states/<measure>.png beside it
```

Capture the state again first when the app has moved (`node .agents/wireframe-kit/snap/capture.mjs <state>`), or add one to `STATES` there when a surface has none. The pictures, like wireframes, live outside the repository.

[`measure/`](measure/measure.mjs) is the older ghost overlay: it boots Studio and drives it into its own named states, which still walk the app before tab groups (the chat list, the rail), so it no longer reaches what the baseline draws. Use it only after its states in `measure/capture.mjs` are rewritten for the tab-group window.

The check should print nothing about the baseline but its callouts and one line on Setup apps, whose row of categories is 4px wider than its column in the app's own classes.

## Changing the kit

- **When a round draws a surface the kit lacks**, or corrects one it draws wrong, move that piece into the kit file for its surface as a function, add a frame for it to `baseline.js` (with a `measure` key naming a snapshot state, added to `snap/capture.mjs` when the library lacks one), rebuild the baseline, and list it in [`REFERENCE.md`](REFERENCE.md).
- **When the app changes, capture and compare** (above) rather than patching from memory, then correct the kit until the frame matches the state's picture. Each file's header says when it was last measured. The build warns about a kit file when five or more commits have touched the components its header names since the file last changed, and about a piece when two or more have touched the ones its own comment names since its lines last changed ([`behind-app.mjs`](behind-app.mjs)), so name a file's components in its header and each piece's in the comment over it. A piece that still matches the app takes `checked <date>` in that comment, which starts its count again.
- **Colors and shadows come from the app.** `kit.mjs` reads them from Studio's `globals.css` at each build, so a token changed there needs nothing here; a value a piece spells out by hand does.
- **When the app drops something** from the sidebar, the side panel or the window's frame, delete the kit's piece for it rather than keeping it under a note (a part copies whatever is exported), move `APP_SINCE` in `snap/capture.mjs` to the commit that dropped it, so `INDEX.md` marks every state taken before, and add a pattern to `RETIRED` in `build.mjs` when a part could still draw it by hand.
- **A new file** goes in `kit/` and in `KIT_FILES` in [`kit.mjs`](kit.mjs), after the files whose top-level values it uses. [`kit/pieces.js`](kit/pieces.js) is not in `KIT_FILES`: only a part of frames loads it, after the skill's pieces.
- **Names in a JS part are global.** A JS part (`META` and `states`) shares one scope with the kit, so a part that defines a name the kit has fails the build with that name, and the template's own top-level names (`layout`, `stage`, `step`, `views`, `more`, `rack`, `shortcut`) are caught by the build's compile check. A part of frames may shadow any of them.

Not in the kit yet, so drawn by hand when a round needs it: an app's own page.
