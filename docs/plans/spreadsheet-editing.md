# Editing spreadsheets in their tab

Status: done.

Let a person edit an `.xlsx` in the viewer that shows it, and save it in place without losing anything Excel wrote. Today the viewer is read-only, so a workbook the agent made is a dead end the moment the person wants to change one cell, and an agent that assumes otherwise ("mark the row as done") promises something the app can't do ([give the agent the truth](../principles/give-the-agent-the-truth.md)).

Related: [document-viewers.md](document-viewers.md) (why the engines are `@extend-ai/react-xlsx` over Duke), [office-documents-with-libreoffice.md](office-documents-with-libreoffice.md) (the agent's own recalc and render, not the person's editing).

## The view is already the editor

`XlsxViewer` is react-xlsx's editor with `readOnly: true` on its controller. Turning that off gives cell editing, paste, fill and undo in the same canvas that draws the workbook now, so editing costs no viewing fidelity and needs no separate mode. What decides safety is the save.

## The save is where files lose things

react-xlsx's `exportXlsx()` calls Duke's `saveXlsxBytes()`, which rebuilds the whole package from Duke's model. An open-and-save with no edits, over Excel-authored files from Apache POI's test corpus (Duke 0.1.21):

| Dropped | Kept |
| --- | --- |
| Pivot tables and their caches, `vbaProject.bin`, external links, custom XML, sparklines, `docProps` (title, author), printer settings, headers and footers, the top 10, above average and duplicate values conditional formats | Charts, images, comments, tables, data validation, defined names, most conditional formats |

openpyxl, which the spreadsheet skill uses to edit a person's workbook, drops a different set on the same files (drawings and images). A workbook openpyxl made (chart, table, conditional formats, validation, frozen panes, a defined name) comes through a Duke edit and save whole but for `docProps`. Duke reads only relative relationship targets; `withRelativeTargets` (`xlsx-package.ts`) already fixes that before it reads.

## Patch the cells, keep every other part

react-xlsx's main branch adds `saveCellChanges` (`cell-package.ts`, behind `saveWorkbookEdits`): when every edit since the file was read is a value, formula, fill or number format, it rewrites only the touched `<c>` elements in the original sheet XML, appends styles it needs, refreshes dependent cached values, and leaves every other part's contents identical. Studio's version of it (`xlsx-save.ts`) also writes merged cells, a format copied from another cell and a renamed table column into the original XML. Anything else (a chart moved, a row hidden) falls back to the full rebuild. On a probe `.xlsm` with a macro project, an external link, custom XML and sparklines, the rebuild dropped all four and the patch kept them.

## What gets built

1. **Engine.** Move to a react-xlsx with the cell patch: the first npm release that carries it, else the patch carried in Studio against the released version until one does.
2. **Editing.** The viewer takes edits to values, formulas, fills and number formats. An edit only the full rebuild can save is undone, with a toast saying why, when the file holds something the rebuild drops (the parts in the table above, formats on whole columns and rows, the default font, page and view settings), and allowed otherwise; the edits before and after it are saved (`xlsx-edit-session.ts`).
3. **Saving.** Edits save on their own, as the Markdown, code, CSV and Excalidraw editors do: no ⌘S, no unsaved state to lose on close. Before the first save of a file, its original is kept where Undo can bring it back ([undo what can come back](../principles/undo-what-can-come-back.md)). When the file changed on disk since it was read, the edits not yet saved are made to what is there now, all but those to a cell that changed too, and the viewer reloads it.
4. **Formats.** `.xlsx` only. `.xlsm` (macros) and `.xls` and `.xlsb` (rewritten as another format) stay read-only.

## Numbers that match Excel

react-xlsx copies a formula unchanged wherever a fill, paste or sort takes it, stops calculating past 1,000 formulas and reads few typed formats. Duke does not calculate `A:A` or `1:1`. Studio supplies these itself, in `apps/studio/src/client/components/document-viewers/`:

- **Its own controller methods.** `editingController` (`xlsx-editing.ts`) replaces the library's fill, copy, paste, delete, sort and cell entry. References move with a formula (`xlsx-formulas.ts`), a sorted row's formulas stay on that row, and typed text is read as Excel's en-US entry reads it (`xlsx-cell-entry.ts`).
- **Whole columns and rows, bounded for the engine only.** `calculateWorkbook` (`xlsx-calculate.ts`) gives the engine `A$1:A$10007` for `A:A`, sized to the sheet, and every place that shows or saves the formula gives back `A:A`.
- **A small patch.** `patches/@extend-ai__react-xlsx@0.26.1.patch` adds `calculateWorkbook` and `setCells` (several cells in one undo step) to the controller and `cellAtPoint` to the open cell, and lets a calculated result replace the saved one.
- **Clicks in a formula.** While a formula is typed and has a place for a reference, a click, a drag or a header writes it there (`xlsx-formula-clicks.ts`). The library's own click closes the cell, and the next key typed then replaces what was clicked.

A function the engine lacks (`LET`, a link to another workbook) keeps the result saved in the file, and a saved workbook asks Excel to recalculate when it opens.

## Checks

- Node tests over a small corpus of Excel-authored files: edit one cell, save, assert every untouched part's bytes are unchanged and the edited cell holds the new value.
- One saved file opened in real Excel on the Windows test host, which no earlier round did.

## History

Two earlier rounds stopped short for fear of damaging a person's existing files. The first compared embeddable editors and found every free save path lossy (IronCalc, SheetJS CE, ExcelJS) or paid (Univer's import and export). The second built a spike (`0c6f49e09`, "studio: edit xlsx workbooks in their tab and save them with cmd+s") on the full rebuild, with a SHA-1 check against changes on disk and a save to a copy for workbooks with pivots or macros; its report found silent losses the guard missed (fonts forced to Calibri 11, theme colors made literal, tab colors dropped). It proposed patching cells instead, which is what the engine now does.

## Not in this plan

Word, PowerPoint and PDF editing, each to be checked the same way: does the viewer's own engine edit, and does its save keep what it doesn't model.
