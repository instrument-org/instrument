# Setup steps are a note beside the other app

Date: 2026-12-08

## Context

Connecting 1Password takes four steps inside 1Password, and the app showed them on a card at the bottom right of the screen. People did not see it appear: their eyes were on 1Password's window, which had just come forward. The same problem waits wherever setup leaves Instrument, in an app's own settings (Obsidian's command line, Figma's desktop server) and in the Mac's privacy panes.

## Decision

One card for every step done outside Instrument, standing beside the other app's window with a tail pointing at it, following the window, and up only while that app is in front ([the steps window](../architecture/steps-window.md)). It is a passive note: all the steps at once, nothing to tick and nothing to click through, dark in either appearance so it reads as a tooltip and not as another window. It says when the steps are done, where the app can tell, and closes itself.

What was drawn and turned down:

- **Steps shown inside Instrument.** The person is not looking at Instrument while they do them.
- **A bar along the other window's edge, ringed in the other app's color.** Loud, and a horizontal bar does not fit more than a step or two.
- **Checkboxes the person ticks.** They read as the thing to press, and a tick the app cannot verify says nothing.
- **One step at a time with Next.** Clicking through a note is work the steps do not need.
- **Ticks that fill in as each step is done.** Only the last step can be read from outside the other app; the ones before it would need the Accessibility permission, which is not asked for.
- **A drawn switch.** It reads as the control to press.
- **Dragging Instrument onto 1Password's browser picker.** That window does not take a drop.

## Consequences

- The card knows where the other window is and nothing about what it shows, so its steps are written to be followed from any screen of that app.
- Docking is the Mac's alone. Elsewhere the card floats by itself, as it did.
- A shortcut is shown only once it has been pressed in that app.
- A small picture of the pane to look for is not ruled out, if it can be done tastefully. It is not built.
