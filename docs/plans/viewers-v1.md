# Plan: viewers v1

Status: open. Phases 1-7 landed on the branch; the viewer-writing skill (phase 8) is drafted outside the repo; the scope audit (phase 9) has made its first cuts.

A viewer is one HTML file an agent writes into `Skills/<id>/viewer/` that shows (and, where it says so, edits) a file type Instrument can't show. Version 1 does one job: a person meets a file nothing shows, asks Instrument to make a viewer for it, and then views, edits and improves it. Everything else waits until people use that.

## The design

1. **Zero to one.** Viewers are for types Instrument can't show. A file nothing shows gets main's file card plus one plain sentence naming the file and a Make a viewer button wearing the Instrument mark. The button opens a chat beside the file with the request typed in its box; the person presses Send. For a type Instrument already shows, the only way in is a last item in the file's ⋮, "Make a Viewer for .x Files…". The toolbars of the app's own views get nothing added.
2. **On by default, no asking.** There is no sharing in v1, so a viewer in Skills is on for its types until the person turns it off. A viewer the person just made shows the file beside the chat by itself. A viewer whose manifest says it edits just edits.
3. **Switching.** For a type Instrument already shows, the file's ⋮ › View With lists the viewers for the type and Default, Instrument's own view. The choice holds for the type, not one file. For a type only a viewer shows, the viewer's name menu has No Viewer, back to the file card.
4. **The viewer's bar.** A viewer gets a bar Instrument owns: at its left the viewer's name, whose menu lists the views for the type, then Improve <name>… and <name> Details…. After it, the viewer's own controls, which it declares while it runs with `instrument.bar.set`: a few kinds, at most eight, each with an optional key its tooltip shows. The viewer answers its own keys while it has focus. Nothing of the viewer's goes in the location row.
5. **Saving.** No toast per save; undo is the viewer's own. Instrument keeps one copy per opening, taken before that opening's first save, capped per file, and none for files over 50 MB. The copies are a safety net kept out of sight in v1.
6. **The viewer's page.** A tab of its own, built like an app's page: icon, name, the types it opens, Open Sample (the sample opens in a split, in an ordinary file tab, drawn by the viewer itself), ⋯ with Show in Skills and Turn Off, a box that asks for changes in a chat, and recent files. Reached from <name> Details… and from the viewer's skill in Settings › Skills. `viewer.json` gains an optional `sample`.
7. **What a viewer can load.** Files and workers from its own folder; never the network.
8. The feature is called a viewer, and stays behind the Developer flag Viewers.

Not in v1: a File types page in Settings (after a spike on taking the Mac's default for Markdown), sharing, approval prompts, the app's own views moved to this format, the comment tray.

## Phases

1. Removals: the Turn on / Not now offer, the consent to edit, the toast with Undo on every save, a copy per save.
2. The bar: the name menu, controls over the bridge, keys and the refusal of reserved ones.
3. Make a viewer (card and ⋮), View With, a new viewer showing its file by itself.
4. The viewer's page, `sample`, Open Sample.
5. Loading files and workers from the viewer's own folder.
6. The bridge call that writes into the chat box.
7. `docs/architecture/viewers.md`, the short reference for the manifest, the bridge and the bar; the Pixquare fixture moved onto the bar, with a sample.
8. The skill that teaches an agent to make a viewer, ending in a required test: open the sample, edit, save, and read it back.
9. Scope audit: remove anything more complex than v1 needs. List every capability against the one story (make a viewer for a file Instrument can't show, view and edit it, improve it) and cut what the story doesn't use. Cut so far:
   - Pixquare is the one example fixture; the Photoshop fixture is out.
   - A control's key is a hint its tooltip shows, and the refusal of reserved keys (phase 2) is gone: the viewer answers its own keys, and one the app binds reaches the app first.
   - The bridge has no call that writes into the chat box (phase 6). The app's own ways in stay: Improve <name>… in the name menu, the page's box that asks for changes, and Make a viewer.
