# Plan: a card that runs a prepared action at the person's word

Status: done. A card that runs again later waits on scheduled chats.

## What this is for

Some work ends in one step the person wants to set off themselves: add these items to the cart now, send this, run this cleanup. The agent can prepare that step as a command (often running a script it wrote in the chat's work folder), but the moment to take it is the person's. Today the agent either asks in words and waits for a reply it then acts on, or puts up a `choose` card whose answer wakes it to run the step itself.

A run card puts the prepared command in front of the person with its title, a line on what it does, the exact command and the computer it runs on. One tap on Run runs it and the output wakes the agent. The tap is the person's go-ahead on timing and intent, not a grant: the command runs in the chat's normal sandbox, exactly as the agent's own bash would, on the computer the chat belongs to.

## The shape

1. The chat's agent prepares the step (a script in the work folder, a command line) and checks what it can without taking the step.
2. It runs `instrument card run --title '<what tapping does>' --reason '<one line>' '<command>'` (or the command on stdin). The command puts up a `run` ask and ends the turn, as `printers print` does.
3. The card shows the title, the reason, the exact command, any work-folder file the command names (its text, as captured when the card went up), and which computer runs it, with **Run** and **Don’t run**.
4. Run, from any device, is an answer like any other. The chat's computer takes it, runs the command in the chat's own shell (role `chat`, the chat's session, its folders and rules), and closes the ask with what happened. The card shows the run while it goes, with **Stop** on that computer.
5. The agent is woken with a `data-runAnswer` note: the exit code and output (head and tail kept), or why it did not run.

## Rules

- Chat only. A task says in its report what to run.
- `--title` and `--reason` are required, and the command is at most 8,000 characters, as an admin command is.
- One run card up at a time in a chat: a second is refused until the first is answered.
- A command the person said no to since they last wrote is refused (the admin card's rule, shared).
- A message the person writes, or a Stop, moves the card past, as it does a permission card the chat asked: the person changed the subject, and the agent prepares again if the step is still wanted.
- A file in the work folder the command names is read when the card goes up (no link followed), hashed, and its text kept on the ask when it is small text. Before the run each is hashed again, and the run is refused if one changed or is gone, so what runs is what the card showed.
- Never for a site's human-verification check. The agent-facing text says the tab goes to the person with `instrument window wait`, and the command refuses a card whose command or files drive the browser while the chat's tab shows such a check.
- Answers are fresh for ten minutes (`isFreshAsk`), as every ask's are. A computer back from sleep never runs on an old tap; the card asks again.
- A run is capped at ten minutes, the bash tool's longest wait; past it the run is stopped and the note says so.
- An app that quits while the command runs closes the card as `interrupted` on the next launch: it may have partly run, and the note says to check before asking again.

## Telling the agent

Only prompt text names an `instrument` subcommand, so the chat's system prompt carries one line next to the rule on what goes out or is bought: a step whose moment is the person's is prepared and put up with `instrument card run`, and not work asked for now, a choice, words for someone, or a human check. Without it the agent, asked to leave the moment to the person, wrote the script and told them to run it in Terminal.

## Records

A new ask `kind`, `run`: `command`, `title`, `reason`, `files` (path, hash, size, text when kept) and `running` (the answer whose run started, written just before it starts). An answer is `{ kind: "run", decision: "run" | "declined" }`. Any device may answer, since running happens only on the ask's computer. An older build skips every line of the ask and every answer to it, so it shows no card, which is the same as the rule for an ask only its computer answers; `chat-records.md` says so. The outcome wakes the asker with a new part, `data-runAnswer`, which an older build reads as `data-unknown`.

## Overuse

The owner's main concern. The card is for a step the person set the timing of, or one that goes out or spends where they have to see the exact action first. It is not for:

- Work the person already asked for and that only touches the chat's own files: the agent does it.
- A choice between options: a `choose` card.
- Words for someone: a message fence, whose card's Send is the yes.
- A question the agent can ask in a line.
- A site's human check: `instrument window wait`.

Evals cover each of these with the card case beside them (`evals/cases/run-card.ts`).

## Ruled out

- Running the command as a background process of the session (in `jobs`, stopped with the chat): it would tie a card's run to a turn that ended, and Stop on the chat moves the card past rather than stopping a run the person started. The card's own Stop does that.
- A grant per command or per script: permissions stay folders and apps ([principle](../principles/permissions-are-folders-and-apps.md)).
- Answering only on the chat's computer, as admin does: nothing about the run needs the person at that screen, so a phone or another computer can say Run.

## Later

- Run again: a card that stays up and runs the same command each time, for a step the person repeats. It waits on scheduled chats, which settle how a chat acts while nobody watches.
- The phone app answering asks; the records already allow it.
