# One line for what still runs at a chat's end

Status: done. Built as planned, with these differences: the line is drawn inside the transcript (a `chatEnd` prop a chat's own conversation passes) rather than beside `LeftOpenLine` in `chat.tsx`, so the debug page's records and the surface's stop and open reach it; with only commands running the line's mark is a terminal window and it doesn't move, since a command outliving its call is not the agent at work; the rating card waits with the footer; a timer command's row says when it ends and counts down; the ended-commands route, read only by the command cards, is gone; and the checks are a jsdom test of the transcript plus node tests of the list, since nothing they check needs layout. [Scheduled chats](scheduled-chats.md) puts its schedule line in the same spot once nothing runs.

## Problem

When the chat's own turn ends in words while its tasks keep going, the chat looks finished and isn't:

- The reply's footer (time, model, copy, branch) and the suggested next messages show as soon as the chat's own reply ends in words (`hasFooter` in `repliesOf`, `packages/workspace/src/lib/transcript/turns-of.ts`), while its tasks still run.
- The box keeps Stop, since Stop shows while any session of the chat runs, tasks included (`isChatRunning` in `apps/studio/src/client/hooks/use-agent-session-status.ts`), so the footer and Stop disagree.
- Nothing at the chat's end says what is still going. The task cards above say it one by one, if they are on screen.
- A command the agent left running gets a card of its own under the reply (`CommandCards` in `turn-view.tsx`, `command-card.tsx`) and a badge in the chat's head (`TaskBackgroundProcesses`), each with its own list; tasks get neither.
- A command's mark is a clock (`ClockCountdown` in `command-card.tsx` and `running-badge.tsx`), the mark a scheduled chat will take.

## What a person sees

One thing ends the chat at a time, in this order:

1. **A card waiting for an answer** (permission, question, sign-in) is the end, with nothing under it.
2. **The chat's own turn working**: its live row is the end, as today.
3. **Anything else still running** (the chat's tasks, and the commands it or its tasks left running) is one line under the last reply: the working mark, "2 tasks and a command running", the clock of the longest-running item, and a caret. It uses `RunningBadge`'s words, counting tasks as well as commands ("1 task running", "3 commands running", "a task and 2 commands running").
4. **Nothing running**: what is there today (the left-open tabs line, or nothing).

Pressing the line opens a popover with one row per item: its mark (the check box for a task, as its tab has; a terminal window for a command), its title, its current step (a task's live step with working dots; "Command" for a command), and its clock, which turns into Stop under the pointer. A task's row opens the task's tab.

- **The footer waits.** The footer and the suggested next messages under the chat's last reply wait until none of the chat's tasks is running, so they come with the end of the work. A running command alone doesn't hold them, since it doesn't keep the chat working and Send is already back.
- **Command cards go.** The line replaces the cards under the reply. A command that ended after its turn leaves no card; its call is already a step in the turn.
- **The head's badge** counts tasks too and opens the same list, so a person scrolled up reads the same thing in the same words.
- **Command mark.** Commands take `TerminalWindow` everywhere they show a mark (the card's list row, the badge), so a clock always means a schedule.

Wireframe: `2026-12-06-chat-end-one-line-and-schedule-controls.html`, End group (frames 1 to 6). Frame 6's schedule line arrives with scheduled chats; here the end at rest is what it is today.

## How it works

- **What runs.** Tasks: the chat's task sessions that are running, from the chat's activity (`useChatActivity`, `sessionActors` with `agent.running`), each titled and stepped from `useTaskFacts`. Commands: `useChatCommands` / `useTaskBackgroundProcesses` across the chat and its tasks. One hook joins them into the list both the line and the badge draw.
- **Where the line goes.** Under the transcript, beside `LeftOpenLine` in `chat.tsx`, shown when the chat's own session isn't working, no ask waits, and the list isn't empty. It is never drawn inside a turn, so a wake turn that opens below the reply pushes it down rather than splitting it.
- **The footer.** `Transcript` passes whether the chat's tasks are running; `TurnBody` draws `ReplyFoot` under the last reply only when they aren't. `repliesOf` stays a pure read of the turns. In a task's own transcript nothing changes, since tasks start no tasks.
- **Stop.** A task row calls the surface's `onStopTask`, a command row `useStopBackgroundProcess`, the calls the task card and the badge's list already make.
- **Docs.** `docs/architecture/transcript.md` (the footer under the last of a reply's turns) and `docs/architecture/background-processes.md` (where a running command shows) change with the code.

## Order of work

1. The joined running list (hook) with node tests over its counting and wording.
2. The line and its popover at the chat's end; the head's badge draws the same list; command marks become `TerminalWindow`; `CommandCards` removed.
3. The footer waits for the chat's tasks.
4. Browser tests at the layer that adds something: the line shows while a task runs after the chat's reply and goes when it ends; the footer appears only then; a waiting card leaves nothing under it.
5. Checked in the running app with a chat that starts two tasks and a long command.
