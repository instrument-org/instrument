# Whether react-docx saves an edited Word document without losing parts of it

**Status:** open · **Check after:** 2027-01-19, or at the next react-docx release whose notes mention editing or export · **Last checked:** 2026-12-19

## What we're waiting to learn

Word documents open read-only in their tab, though `@extend-ai/react-docx` can edit and export them. Spreadsheet editing shipped only after a save that rewrites just the edited cells ([spreadsheet-editing.md](../plans/spreadsheet-editing.md)); Word editing waits on the same question for its library.

At 0.15.5 the answer was no. A no-edit save kept every package part, but dropped block-level content controls and some bookmark and comment range ends between paragraphs. An edit was patched in place only in a paragraph of plain runs. Any other paragraph, about a third of a typical document's (a spelling mark is enough), was rebuilt from the library's model. A rebuild dropped bookmarks, comment anchors, fields (left as plain text), right-to-left direction and MathType equations, and wrote run properties out of schema order, so 21 of 51 documents that validated clean no longer did after one edit. Unreleased work after 0.15.5 restored range markers between paragraphs, but left the in-place condition unchanged.

Word matters less than spreadsheets, and the library ships about weekly, so the choice was to wait for its in-place edit to cover more paragraphs rather than build a splice save of our own.

## The signal

Repeat the 2026-12-19 check on the newest release:

- A corpus of about 65 real `.docx` and `.docm` files from varied producers (Apache POI and LibreOffice test documents, python-docx output), covering tracked changes, comments, footnotes, headers and footers, fields, content controls, images, charts, SmartArt, equations, custom XML and right-to-left text.
- Each opened with `useDocxEditor` in edit mode in headless Chromium, saved with `getDocxBytes()` with no edit, then with one word added to the first body paragraph through `commitParagraphText`.
- The package diffed part by part against the original, and every save run through the Open XML SDK's `OpenXmlValidator`, counting only errors the original lacks.

What to read from it:

- **How many edits were patched in place, against rebuilt.** At 0.15.5: 21 in place, 26 rebuilt, out of 47.
- **What a rebuild still drops,** by feature.
- **New validator errors after one edit.** At 0.15.5: 26 files.

## Where to look

extend-hq/react-docx#58, which reports these losses with the corpus results; react-docx's releases and changelog; and the check above run against the newest version.

## What each answer means

- **Edits patch in place in nearly every paragraph, with no new validator errors:** turn on edit mode, saving as spreadsheets do (on its own, the original kept for Undo, refused when the file changed on disk), for body text first.
- **Rebuilds remain, but drop nothing and validate:** the same, with a real-Word open of a few saves before shipping.
- **Rebuilds still drop content:** wait again and move the date, or, if Word editing has become wanted, build a save that splices only the edited paragraphs' text into the original XML and refuses edits it can't make that way.

## Result

