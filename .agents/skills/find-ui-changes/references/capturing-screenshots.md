# Capturing Screenshots Of A Surface

How to drive the running Studio app and produce one cropped image per surface in the queue.

Read `.agents/skills/studio-chrome-devtools/SKILL.md` for the general picture. This file covers only what is specific to screenshotting review surfaces.

## Drive it with studio-drive.mjs

```bash

scripts/studio-drive boot --purpose "ui review"              # your own instance, on its own port
scripts/studio-drive goto /skills
scripts/studio-drive modal settings
scripts/studio-drive shot shots/settings.png --selector '[role=dialog]' --pad 8
scripts/studio-drive stop
```

`boot` starts an instance this run owns rather than attaching to whatever is on the conventional port, which is usually a window a person is working in. Boot from the same checkout the range came from, and confirm nothing landed after your range that touches these surfaces: a worktree on a feature branch will show UI that is not in the queue.

`goto` and `state` go through the renderer's dev-only drive handle, so a surface is one call away instead of a click chain, and `state` tells you where you actually are. `click` matches on accessible name and dispatches real input. `shot --selector` crops browser-side at native resolution.

## Choosing the frame

A full-window shot is right when the surface is about framing or layout. A cropped element is right for everything else — pass `--selector` or `--text`. Trim panels to the region that carries the change: a viewer body that is 60% empty reads as a bug in the screenshot rather than as a viewer.

Check the reported `dimensions`. A crop that silently did not apply comes back at full-window size.

Pick a task that already holds the files or state a surface needs rather than driving the agent to produce them. For states with no ordinary path — the post-update toast, the running-agent quit prompt — see the App states debug page in [states-and-input.md](../../studio-chrome-devtools/references/states-and-input.md).

## Attaching to Notion

Upload each PNG straight to Notion, never through a public file host:

1. Call the Notion connector's `create-file-upload` with the `filename`. It returns a short-lived `upload_url` for that one file (20 MiB at most) and the `upload_headers` to send.
2. POST the file to it once: `curl -sS -F "file=@shot.png" -H '<each upload header>' '<upload_url>'`.
3. Place the `markdown_source` from that response on the page with `update-page`, soon: an upload left off a page expires.

Get the user's approval for the specific batch before uploading. Approval given for one set of screenshots does not carry to the next: a capture can pick up a real task title, a real filename, or a surface that has not shipped, and only the user can judge that.
