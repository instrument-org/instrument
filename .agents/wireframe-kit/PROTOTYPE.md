# A prototype

A part that defines `META` and `SCREEN` (`{ w, h, draw, controls }`, the skill's `prototype.md`) instead of `states` builds one live screen from the skill's `prototype.html`, with the same build command. It is a JS file, not a part of frames. The build runs it in Node first, so put its listeners under `if (typeof document !== "undefined")`.

Check it as you would frames, in place of a browser tool. `--click` presses the control with those words or that `aria-label`, `--wait` gives a timed step time to run, and they go in the order written, with a picture and any errors after each. `--option A` opens that version:

```bash
node .agents/wireframe-kit/check.mjs <page>.html --option A --click "Send" --wait 1500 --click "Undo"
```
