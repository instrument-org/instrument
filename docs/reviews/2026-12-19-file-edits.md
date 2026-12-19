# File edits and working file recovery

Reviewed: `89666385b..d03215480` (627 commits, 1,718 files, +71,154 / -15,065)

Focused review under REVIEW.md for ordinary actions that silently change files. Read the edit tool’s match selection and write path and the working folder Trash, put-back and cleanup paths. Two Important findings. A temporary Vitest probe ran six cases through TOOLS.EditFile with mock-fs and checked the result and file contents. Four reproduced incorrect writes. Two exact duplicate controls correctly refused a single edit and replaced both occurrences with replaceAll.

## Findings

### A. Replacing absent tabs can add a column to every CSV row

- Status: fixed
- Where: [edit-file.ts:577](/packages/workspace/src/tools/edit-file.ts#L577), [edit-file.ts:595](/packages/workspace/src/tools/edit-file.ts#L595), [edit-file.ts:1013](/packages/workspace/src/tools/edit-file.ts#L1013)
- What: Verified by probe. Replace tabs with commas using replaceAll on `"Name,Price\nTea,3\n"`. The tool reports success and writes `",Name,Price\n,Tea,3\n,"`. Every row shifts and a phantom row appears. A single edit on `"Name,Price"` also succeeds and writes `",Name,Price"`.
- Note: The whitespace fallback trims the tab to an empty pattern. It returns a zero-length span at each line start, including after the final newline. Empty matching predates the range. The switch to spans makes a single line look unique and applies bulk insertions by line. For whitespace-only searches, stop after literal matching and refuse a miss.

### B. A repeated phrase on one line can pass the uniqueness check

- Status: fixed
- Where: [edit-file.ts:599](/packages/workspace/src/tools/edit-file.ts#L599), [edit-file.ts:1067](/packages/workspace/src/tools/edit-file.ts#L1067), [edit-file.ts:1124](/packages/workspace/src/tools/edit-file.ts#L1124)
- What: Verified by probe. Search for `Pay now` in `Pay  now or Pay  now.` (two spaces in each occurrence) and replace it with `Buy`. Both single and replaceAll calls succeed and write `Buy or Pay  now.`. The single edit should refuse the ambiguity. The bulk edit should change both.
- Note: The whitespace fallback calls exec once per line. Since fdced3160 the returned positions alone determine uniqueness and replacement count. Enumerate all matching positions within the existing work budget, preserving the shared overlap rule.

## Not covered

No live OS Trash or restart tests. No exhaustive review of the range, including launch, authentication, browser input, model selection and transcript rendering.
