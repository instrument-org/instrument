# Finding and showing small jumps

A small jump is something that moves, vanishes or changes size in one frame where a person expects it to stay or slide. Almost none can be seen in a still or read off the code: run the app, film the moment, then read the code for why.

## Finding them

1. **Stage the moment.** A person's ordinary moments find the most: a reply ending, a retry, a question arriving, the sidebar sliding over each kind of page, a chat opened from another. `model.replies` stands in for the model, and `/debug` has cards a run cannot easily reach.
2. **Press what nobody thought of.** `press-controls.mjs` presses every control on each screen and lists what snapped, came back or blinked. Read its `unfinished` and `unreached` before calling a screen clean. It sees each screen as opened, so menus, dialogs and later steps need their own run.
3. **Slow the answers.** `jumps.mjs` shows what moves as data lands late, and `flicker.mjs` what flashes ([screen-checks.md](screen-checks.md)).
4. **Film each candidate in a production build** ([measuring.md](measuring.md#driving-a-production-build)) with `film.mjs`, and look at the frames. Most of what a development build shows is its own slowness.
5. **Watch the whole window**, not only the part being checked. A page's biggest jump is easily missed while looking at its toolbar.

## What usually causes one

- **A gap between two states:** the old thing leaves before the new one is ready. Keep it until then, inert if it can be pressed.
- **Two copies of one thing:** the window's own copy (a message just sent) lacks a field the stored one has. Give the copy the field.
- **A size learned after paint:** a `ResizeObserver` setting state shows one frame at the old size. `flushSync` in the observer puts it in the same frame.
- **One part slides and its neighbor snaps:** a page takes its end width on a slide's first frame. Mark the part `FOLLOWS_SLIDE` (`lib/page-width-hold.ts`).
- **An uneven pair:** it eases open and is unmounted shut, or one action's Undo restores what a sibling's does not. Look for the sibling that does it right.
- **A spinner for a wait too short to need one:** wait about a quarter second before showing it.

A search for these gives places to look, not findings. Once one is confirmed, look for it on every other screen in the same round: a fix to one page's slide leaves the same jump on the rest. Before changing one, read `git log -L` on its lines: some are a choice, such as laying a page out once per slide.

## Showing the change

A person judges a motion by watching it. Film the same script in both builds, one after the other on a quiet computer, and put them side by side:

```bash
uv run .agents/skills/studio-chrome-devtools/scripts/compare-films.py scenes.json before-and-after.mp4
```

Three or four moments make a round, the most felt first, each about 4 times slower and shown twice. Look at the frames around the change yourself before handing it over. Time the slide in both builds too, so a smoother picture is not a slower app.
