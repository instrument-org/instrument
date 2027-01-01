---
name: problem-reports
description: "Read problem reports people send from the app (feedback, crashes, hangs, errors) and PostHog Error Tracking issues, and tie fixes to them. Use when given a PostHog error-tracking link (us.posthog.com/.../error-tracking/<id>), reading or resolving an error issue, reading a report or a #customers card, writing back to the person who sent one, recording what you learned about one, tying a commit to a report or a Slack thread, including one that went out without its line, or when the person pastes or relays an ask from someone outside the app (a text, an email, a DM), which can be filed as a report."
---

# Problem reports

Feedback, crashes, hangs and errors people send from the app are problem reports, each with a fingerprint (`feedback:<id>`), read with the reports CLI in the `internal` reference (`agent-reference get internal --path`), run in that checkout as `pnpm --silent --filter @instrument/reports reports <command>` (pnpm refuses `-s` there) and written `reports <command>` below. A #customers card's text names the report's id, linked to its page (`reports.instrument.work/reports/<id>`), which `reports files <id>` reads; `reports show <fingerprint>` lists the issue's reports, the commits made for it and its history.

## PostHog error issues

An issue in PostHog Error Tracking (an exception from Studio, the API or the website) is in the same CLI, with the fingerprint `posthog:<the id in its link>`:

- `reports show posthog:<id>` gives its status, counts and history. Its events and their properties are only in PostHog.
- A commit that fixes it carries `Report: posthog:<id>`, as for a report.
- One no commit fixes (a bot, a canceled load) is closed with `reports resolve posthog:<id> --note "<why>"`, once the person agrees. PostHog reopens it if the error happens again; `reports archive` keeps it closed.
- The reports worker copies the status to PostHog within ten minutes and updates the #alerts card, so closing one needs no PostHog key and no browser.

## Before proposing a fix

Check each thing a report claims against the code before picturing it or proposing a fix: some turn out to be meant, or to have another cause than the report gives. To show a claim and its fix as pictures, see [states-and-input.md](../studio-chrome-devtools/references/states-and-input.md#picturing-a-bug-and-its-fix).

When the fix already exists, check whether the sender can get it ([releasing.md](../../../docs/architecture/releasing.md#who-has-a-fix)). If no stable release has it, open your answer with that: "Fixed on main, but they can't get it yet." Then recommend a backport, or say why it can wait for the next stable release. Never tell them to update until that release is out.

## Tying a fix to its report

A fix is tied to its report by the commit alone:

- The commit carries `Report: <fingerprint>`, one line per report it fixes; `Report: <fingerprint> (partly)` when it leaves part of the report open, and `Related-report: <fingerprint>` for a change that fixes nothing. A squash-merged pull request carries the lines in its description, which becomes the commit's message.
- Once the commit is on `main`, the reports worker ties it to the issue within seconds of the push (within ten minutes when GitHub's webhook delivery fails), resolves it, and tells its Slack card; when a published release contains it, the issue records the version, and only a report from that version or later reopens it. Nothing is resolved by hand for a fix.
- What you learned that no commit records goes into the issue's history with `reports note <fingerprint> "<text>" --finding`: a cause, a report artifact that is not a bug, a complaint the fix leaves open. A commit that went out without its line is tied with `reports link <fingerprint> instrument <sha>`.
- A fingerprint pasted from someone's local `main.log` may never have reached the reports database. Run `reports show <fingerprint>` first, and leave the `Report:` line off when no issue comes back.

## Asks from outside the app

When the person pastes or relays an ask from someone outside the app (a text, an email, a DM, a screenshot of a thread, something said in person), offer to file it as a report so it is tracked until the fix ships. Once they agree, file it with `reports file-for` in the `internal` reference; its usage is in that repo's `apps/reports/README.md`, under Filing an ask on someone's behalf and Diagnosing from the CLI.

- It gets an ordinary `feedback:<id>`; the fix carries `Report: <fingerprint>` like any report. Who asked and how to reach them stay in the reports store: never put a name, number or "tell X" in a commit, comment or doc.
- Its card goes to the same channel as app reports. Once a release ships the fix, the card's thread mentions whoever filed it: "<summary> shipped in <version>. Tell <name> (<channel>)." The mention finds them by `--filed-by`, or git's `user.email` when that is the work address Slack knows.
- `--contact` is needed for all but `other`. `reports reply` refuses these; the person who filed it answers them the way they asked.

## Writing back

Writing back to the person who sent a report is done from the `internal` reference; its `AGENTS.md`, under Problem reports, says how. Write to people outside the team only that way, never from a personal account.

## Slack asks

A commit made for an ask in Slack (a teammate's thread, not a report) carries `Slack: <link to the thread's first message>` instead, and needs no issue: once it is on `main`, the reports worker replies once in that thread linking the commit. A commit can carry both kinds of line. One that went out without it is tied with `reports link-thread <link> instrument <sha>`. Never post to the thread yourself, and never file a Slack ask as a report to get the reply.
