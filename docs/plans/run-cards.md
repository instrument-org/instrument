# Plan: a card that runs a prepared action at the person's word

Status: done. A card that runs again later waits on scheduled chats.

## What this is for

Some work ends in one step the person wants to set off themselves: add these items to the cart now, send this, run this cleanup. The agent can prepare that step as a command (often running a script it wrote in the chat's work folder), but the moment to take it is the person's. Today the agent either asks in words and waits for a reply it then acts on, or puts up a `choose` card whose answer wakes it to run the step itself.

A run card puts the step in front of the person as a step that has not run yet: what tapping does, one line why, and a button named for the action. One tap runs the prepared command and the output wakes the agent. The tap is the person's go-ahead on timing and intent, not a grant: the command runs in the chat's normal sandbox, exactly as the agent's own bash would, on the computer the chat belongs to.

## The shape

1. The chat's agent prepares the step (a script in the work folder, a command line) and checks what it can without taking the step.
2. It runs `instrument card run --title '<what tapping does>' --reason '<one line>' --action '<button>' '<command>'` (or the command on stdin). `--action` is a word or two ("Send", "Add to cart"); the button says Run without it. `--detail` is Markdown for what the command acts on, when there is something to check: an order, an email, the files to delete, a picture. The command puts up a `run` ask and ends the turn, as `printers print` does.
3. The card, over the reply box, shows a dashed circle where a step's mark goes, the title, the reason, **Not now** and the action's button, and on another computer "Runs on {computer}". A small muted caret beside the title opens the command in place, there for whoever wants it and never presented as something to read: the person approves an action, not a script. A detail is open under the reason, drawn as a `choose` card's is (the same Markdown, scrolling past a share of the chat's height, a button that opens it in Quick Look), with the buttons at the card's foot; a card without one keeps them beside the title.
4. The button, from any device, is an answer like any other. The chat's computer takes it, runs the command in the chat's own shell (role `chat`, the chat's session, its folders and rules), and closes the ask with what happened. The card goes away while it runs; the chat shows the run as a working line at its end, and the reply box offers Stop on that computer.
5. The agent is woken with a `data-runAnswer` note: the exit code and output (head and tail kept), or why it did not run. In the transcript the answered card is a step row among the turn's steps, drawn with the row a tool call uses (`RowLine`): its title, a mark and what came of it (You pressed {action}, Not now, Stopped, Failed, Timed out, Couldn’t run, Interrupted). It opens in place, as a call's row does, onto the detail the card showed, the command, what it printed, a nonzero exit code, and why it did not run when it did not.

## Rules

- Chat only. A task says in its report what to run.
- `--title` and `--reason` are required, `--action` is at most 24 characters, the command is at most 8,000 characters, as an admin command is, and the detail at most 20,000.
- One run card up at a time in a chat: a second is refused until the first is answered.
- A command the person said Not now to since they last wrote is refused (the admin card's rule, shared).
- A message the person writes, or a Stop, moves an unanswered card past, as it does a permission card the chat asked: the person changed the subject, and the agent prepares again if the step is still wanted.
- The app never reads the command to decide what it touches or does: no file capture, no browser check. What the card says is the agent's title, reason and detail; the agent is told to write the detail from the same data its command uses, and nothing checks that the two match.
- A site's human-verification check goes to the person with `instrument window wait`; the agent-facing text says so.
- Answers are fresh for ten minutes (`isFreshAsk`), as every ask's are. A computer back from sleep never runs on an old tap; the card asks again.
- A run is capped at ten minutes, the bash tool's longest wait; past it the run is stopped and the note says so.
- The chat's Stop stops a running command, as it would the agent's own bash call. The card closes as stopped with a note that starts no turn.
- An app that quits while the command runs closes the card as `interrupted` on the next launch: it may have partly run, and the note says to check before asking again.

## Telling the agent

Run cards are behind the Developer flag `run_cards` (off by default, not in Labs). Only prompt text names an `instrument` subcommand, so while the flag is on the session's system information carries one line with this computer's own commands (`computerCommandsText`), since the system prompt is the same on every computer: a step whose moment is the person's is prepared and put up with `instrument card run`, with the button named by `--action`, and not work asked for now, a choice, words for someone, or a human check. With the flag off that line is left out, `instrument card` is left out of the command's help, and a call is refused as not available on this computer. Without the line the agent, asked to leave the moment to the person, wrote the script and told them to run it in Terminal.

## Records

A new ask `kind`, `run`: `command`, `title`, `reason`, `action` (absent for Run), `detail` (when given) and `running` (the answer whose run started, written just before it starts). An answer is `{ kind: "run", decision: "run" | "declined" }`. Any device may answer, since running happens only on the ask's computer. An older build skips every line of the ask and every answer to it, so it shows no card, which is the same as the rule for an ask only its computer answers; `chat-records.md` says so. The outcome wakes the asker with a new part, `data-runAnswer` (with `action` and `detail` when given), which an older build reads as `data-unknown`.

## Overuse

The owner's main concern. The card is for a step the person set the timing of, or one that goes out or spends where they want to say go. It is not for:

- Work the person already asked for and that only touches the chat's own files: the agent does it.
- A choice between options: a `choose` card.
- Words for someone: a message fence, whose card's Send is the yes.
- A question the agent can ask in a line.
- A site's human check: `instrument window wait`.

Evals cover each of these with the card case beside them (`evals/cases/run-card.ts`).

## Ruled out

- Showing the command at the card's top level, or the files it uses: the person reads an action, not a code review. The command is one quiet caret away before the tap, and the answered row opens to it and its output afterward.
- Reading the command to find the files it uses, or whether it drives the browser: the product never infers what a command touches from its text.
- Running the command as a background process of the session (in `jobs`, stopped with the chat's processes): it would tie a card's run to a turn that ended. The run is the card's, and the chat's Stop reaches it.
- A grant per command or per script: permissions stay folders and apps ([principle](../principles/permissions-are-folders-and-apps.md)).
- Answering only on the chat's computer, as admin does: nothing about the run needs the person at that screen, so a phone or another computer can answer.

## Later

- Run again: a card that stays up and runs the same command each time, for a step the person repeats. It waits on scheduled chats, which settle how a chat acts while nobody watches.
