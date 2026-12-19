# Whether Darkline has earned a place in the app's own screens

**Status:** open · **Check after:** 2027-03-01 · **Last checked:** never

## What we're waiting to learn

The agent reads, fills, edits and checks PDFs with Darkline (`packages/workspace/src/lib/darkline/`), a command line downloaded on first use and served from the download mirror. The viewer stays on pdfium, which ships inside the app: a feature on a screen must work without a download, so anything the viewer did with Darkline would mean bundling it, about 50 MB a platform. Darkline was a day old and had one main maintainer when we adopted it (2026-12), which is enough for the agent, where a failure costs one command, and not for a screen.

We want to know whether it has grown into something we would bundle, and whether agents use it enough to say PDFs matter to the people using the app. If so, these become a plan, in this order:

1. Scanned PDFs that can be searched and selected in the viewer: OCR once, written into the file as an invisible text layer.
2. Comparing two versions of a PDF: Darkline's text and visual diff, side by side.
3. Search inside PDFs from the app's search: Darkline's text extraction feeding the index.
4. Editing a line of text in place in the viewer, Darkline's standout feature and the largest piece of UI.

## The signal

- **The project:** its release cadence since 1.1.1, the number of people with more than a handful of commits, open issues about crashes or wrong output, and whether `redact` has lost its EXPERIMENTAL label.
- **Our use:** downloads per version from the mirror (`pnpm mirror downloads` in the internal repository), read against the number of copies of the app in use.
- **Failures:** problem reports whose transcripts show a `darkline` command failing or giving a wrong answer, and how many were Darkline's fault rather than the agent's.
- **Linux OCR:** whether Darkline downloads its own recognition models yet. Without them, `darkline ocr` and `--ocr auto` read nothing on Linux, where macOS and Windows use the system's own OCR.

## Where to look

Darkline's GitHub releases and issues; the mirror's download counts; problem reports mentioning `darkline`.

## What each answer means

- Steady releases, more than one regular maintainer, few correctness bugs, and agents using it daily: write the plan for item 1 first, and decide on bundling there.
- Steady but still one maintainer: keep it for the agent only, and look again in six months.
- Releases stopped or correctness bugs piling up: keep the pinned version for the agent while it works, and look for the next tool before a bump forces the question.
- Still no Linux models: either have the `darkline` command fetch them, or say in the pdf skill that OCR isn't available on Linux.

## Result
