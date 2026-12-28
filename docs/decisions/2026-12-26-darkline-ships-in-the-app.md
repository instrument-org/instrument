# Darkline ships in the app

Date: 2026-12-26

Reverses the first-use download the `darkline` command arrived with on 2026-12-18.

## Decision

Darkline, the command line the agent reads, fills, edits, redacts and checks PDFs with, ships inside the app on every platform, as FFmpeg and 7-Zip do. `apps/studio/scripts/download-darkline.ts` vendors the project's own build for the target into `resources/darkline/`, checked against the hashes in `electron-builder/darkline-release.ts`. The first-use download, its mirror copy and its progress lines are gone, and a launch deletes the copy an earlier build downloaded.

The version is 1.6.1, and never goes below 1.5.21.

## Why it is bundled

- **A download can fail at the moment it is needed.** A person offline, behind a proxy or on a locked-down network asked about a PDF and got "could not be downloaded". Every skill script that calls `darkline` needed the download handled before it ran.
- **Size is a fair price for that.** It adds 56 to 78 MB to the installed app, by platform, and about 19 to 31 MB to each download. FFmpeg set the precedent: megabytes are worth it when they make something work that otherwise might not.
- **It is one file.** A single program with no libraries beside it runs from the app's folder under each platform's sandbox, which a chat can read and not write, and is signed with the app's other programs.

## Why 1.6.1

- **Redaction.** Through 1.5.20, `darkline redact` marked a picture in place, once for all its uses. With one picture shown twice on a page, it could cover the wrong place, leave the content in the saved file and report `verified: true`; with one area on each of several scanned pages, it blacked out every page's areas on all of them ([anomalyco/darkline#790](https://github.com/anomalyco/darkline/issues/790)). 1.5.21 is the first release with the fix.
- **Check boxes.** Before 1.5.1, a blank form check box with no "off" picture came out ticked, in the text and on the rendered page, so an IRS W-9 with one box ticked read as all of them ticked.
- **The newest release.** 1.6.1 was hours old when chosen. A wrong redaction rules out every release that had been out longer, and among 1.5.21, 1.5.22 and 1.6.1, which gave the same results on every check below, the newest has the most fixes: 1.6.0 also stops an export from overwriting the PDF it reads.

What was compared, on 1.1.1, 1.5.21, 1.5.22 and 1.6.1: twenty redactions over invented PDFs (a picture shared by pages, shown twice on one, and separate scans; stored plain and as JPEG; placed directly and inside a form), reading every picture left in the saved file; and text, Markdown export, rendering, form filling, merging and splitting over 42 PDFs. 1.1.1 failed all twenty redactions and the later three passed them all. `darkline-redaction.test.ts` holds each new version to the picture shown twice.

## The risk

Darkline is weeks old, has one main author and releases daily, and its `redact` still calls itself experimental. That was as true of the download. Bundling changes how a bad version is replaced: only by an app update, where either way the version was pinned in the app. The pin moves on purpose, never automatically, and `darkline update` is refused in a chat, since it would replace the app's own copy. A new release can also add a power: 1.6.0's `darkline print` can send a job straight to a printer, which is refused too, since printing goes through a card where the person presses Print. Read `darkline --help` for new commands on each move.

The bundled skills are tested against the same version in their own repository, and `verify-darkline.test.ts` fails until the two agree.

## Alternatives weighed

**Keep the download.** It leaves the failure where it is.

**Ship it and keep the download as a fallback.** Darkline is built for every platform the app ships, so nothing would use it.

**1.5.11 or 1.5.18, out for longer.** Both fix the check boxes and neither fixes the redaction.

## What would move us

- A release that fixes wrong output, a leak or a crash: move the pin, after the checks above.
- The project stopping: keep the pinned version while it works, and look for the next tool before a fault forces it. [The follow-up](../follow-ups/darkline-in-the-app.md) says what to watch.
