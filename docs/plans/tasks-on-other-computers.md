# Tasks on your other computers

Status: open. Steps 1 to 4 are built behind the `other_computers` developer flag (e1803bc926, fc41d0ae09 and after), except step 2's eval cases, with `taskAsk` since replaced by `deviceAsk` ([sends to other computers](sends-to-other-computers-as-chat-records.md)) and an unanswered ask taken back after 10 minutes. Of step 5, the shared folder is looked over every minute while another device uses it, and replies between two Macs over iCloud Drive took 3.4 to 4.8 seconds (51b7fd98f6). Left: eval cases for when the agent sends work elsewhere, a recorded run of a task between two real computers, and deciding whether to offer it outside developer mode. A value in iCloud's key-value store was timed as a faster signal and is not worth building on ([result](../follow-ups/phone-request-signal.md#result)).

## Why

People who run Instrument on more than one computer ask for work that belongs on another one: "change this setting on both my computers", "check the installer on Windows". Today the agent can only say so. The phone already sends work to a named computer: its Send writes a draft with `send: <device id>`, and that computer sends it and runs the turn ([drafts.md](../architecture/drafts.md)). This plan lets the agent, and the person at a computer, do the same, with no live connection: everything goes through files each device already writes alone in the synced Instrument folder.

## Rules that hold throughout

- **One computer runs a session.** A task names its computer when it is asked, and only that computer writes its log. Other devices write messages and answers into a chat as they do today, never turns. Moving a message to another computer stops the tasks the chat started on the first, and the second starts its own.
- **The agent sends work elsewhere only when the person asks, or when the work can't be done on this computer** (a Windows-only check, a file only there). Never for speed. A chat on a computer with a second one must never be worse than on a computer alone.
- **Nothing waits in silence.** A task not started is reported, and one never started ends.
- **Results go where they sync.** A chat's work folder stays on its computer; anything the person should see goes in the Instrument folder.
- **A computer is its device.** The `DeviceId` every record already carries is the only id; "computer" is the word people read, and `c2` is a per-chat handle over it, as `t1` is over a session.

## Feature flag

One Developer flag, `other_computers` ([`features.ts`](../../apps/studio/src/shared/features.ts)), kept per computer in its machine folder's `preferences.json`. It covers two things, both on the asking side: the message box's computer picker, and chats starting tasks on another computer (`task new --on`, `instrument computers` and its line to the agent, and what a computer's page says of the tasks and messages it takes). With it off a computer shows no picker and starts nothing on another computer. Every computer answers what another device asks of it whether its flag is on or off, so the flag is not an opt-in. Settings › Computers is there for everyone once a second computer uses the folder, and so is choosing where a [scheduled chat](../architecture/scheduled-chats.md) runs.

## What changes on disk

No new files. Two fields, one record type, and one condition, all in files each device already writes alone:

| Where | Change | Older builds |
| --- | --- | --- |
| `devices/<device>/device.json` | `form`: `laptop` or `desktop`, from whether the computer has a battery, for its icon. | Keep the field (`json-record-file.ts`). |
| `devices/<device>/status.json` | Written once a second computer uses the folder, not only a phone ([`device-status.ts`](../../apps/studio/src/electron-main/lib/device-status.ts)); `takesTasks: true` while the flag is on. | A missing `takesTasks` reads as no. |
| the chat's own log, `<chat session>.<asking device>.jsonl` | `taskAsk` record: the task's session id, the device id it runs on, the brief, `at`. | Skip an unknown record type. |
| `drafts/<day>/DRAFT.md` | None: the composer's picker writes `send:` as the phone does. | Already send it. |

## What the code needs

Reused as they are: asked drafts (`send-asked-drafts.ts`) and their one-hour freshness (`SEND_FRESH_MS`), asks answered from another device (`answerableElsewhere` in [`asks.ts`](../../packages/workspace/src/lib/chat/asks.ts)), arrivals of another device's records (`records/arrivals.ts`), and the crash sweep, which already settles only this device's own cut-off turns, since "another device's are its own to settle" (`chat-records.ts`).

New:

1. **Running an asked task.** On the running computer, a `taskAsk` naming it, fresh and with the flag on, starts the task as a fork of the chat's session up to the ask, in its own work folder. It waits until the chat's log up to the ask has arrived.
2. **A task running elsewhere.** Today "running" means a turn in this process. The asker reads a remote task's state from its log as it arrives and from its computer's `status.json`, and wakes the chat when that log ends, as `onSessionDone` does for a local task. This is the one change to existing shapes, in `task-status.ts` and `wake.ts`.
3. **Two wakes** beside the stall wake (a9471f654), which stays as it is: not started after two minutes, once, naming the computer's state; and never started within the hour, which ends the task.
4. **The agent's surface.** `instrument task new --on <computer>`, refused for this computer or one not taking tasks; `instrument computers`; and the context message's list of computers, when to use one, and that a work folder stays put. Eval cases: asked for both computers, needs Windows, and an ordinary request that must stay local.
5. **Screens.** Settings › Computers; the task card naming its computer and its not-started and never-started states; a card from another computer naming it, and a macOS prompt saying where to click Allow; the composer's computer chip beside +, shown with the flag on and a second computer.

Watching a turn run on another computer shows its steps as they settle and sync, with no live line or streaming; that is accepted for v1.

## Getting there sooner

A computer re-reads the drafts folder every 15 seconds once a phone has used the folder (`PHONE_DRAFTS_RECHECK_MS`); the rest of the delay is the sync service's, and an asleep computer sees nothing until it wakes. First, re-read the chats folder on the same interval while a second computer is present. Then measure. A silent push (APNs through the API, or a CloudKit subscription) can nudge a running app at once, but reaches only a running app and does not wake a sleeping Mac. The Mac app is signed for CloudKit, which the [phone's notifications](../architecture/phone-notices.md) use and which needs no server or account of ours.

## Out of scope

- Pairing and signed requests: every write already comes through the person's own synced folder.
- Running the agent on the phone, or sending tasks to it.
- A live connection that drives another computer's shell mid-turn.

## Order

1. The flag, `status.json` with a second computer, `device.json` `form`, Settings › Computers.
2. `taskAsk`, running it, a task running elsewhere, the two wakes, the task card, `instrument computers`, the context text and its evals.
3. Card wording for asks from another computer.
4. The composer chip.
5. The chats folder re-read; then measure delivery before deciding on a push.
