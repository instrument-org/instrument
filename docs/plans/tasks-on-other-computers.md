# Tasks on your other computers

Status: open. Not started.

## Why

People who run Instrument on more than one computer ask for work that belongs on another one: "change this setting on both my computers", "check the installer on Windows". Today the agent can only say so. The phone already sends work to a named computer: its Send writes a draft with `send: <device id>`, and that computer sends it and runs the turn ([drafts.md](../architecture/drafts.md)). This plan lets the agent, and the person on a computer, do the same, without a live connection: everything goes through files each device already writes alone in the synced Instrument folder.

It ships behind a Developer flag, `other_computers` ([`features.ts`](../../apps/studio/src/shared/features.ts)), and shows nothing until a second computer uses the folder.

## Rules that hold throughout

- **One computer runs a session.** A task names the computer it runs on when it is asked, and only that computer writes its log. Other devices write messages and answers into a chat as they do today, never turns.
- **The agent sends work elsewhere only when the person asks, or when the work can't be done on this computer** (Windows-only checks, a file only there). Never for speed. A chat on a computer with two computers must never be worse than one on a computer alone.
- **Nothing waits in silence.** A task not started is reported, and one never started ends.
- **Results go where they sync.** A chat's work folder stays on its computer; anything the person should see goes in the Instrument folder.

## The data

What exists and what is new, all in the Instrument folder unless said:

| File | Writer | Change |
| --- | --- | --- |
| `.instrument/devices/<device>/device.json` | that device | New field `form`: `laptop` or `desktop`, from whether the computer has a battery (macOS power sources, Windows' battery flag, Linux `power_supply`). The phone already writes its own with platform `ios`. |
| `.instrument/devices/<device>/status.json` | that computer | Written once a second computer uses the folder, not only a phone ([`device-status.ts`](../../apps/studio/src/electron-main/lib/device-status.ts)). New field `takesTasks`, false when the person turned it off on that computer. |
| `<chat session>.<asking device>.jsonl` | the asking computer | New record type `taskAsk`: the task's session id, the device id it runs on, the brief, `at`. An older build skips it. |
| `<task session>.<running device>.jsonl` | the running computer | Unchanged; its header arriving is how the asker knows the task started. |
| `ask` and `answer` records | ask: its computer; answer: any device | Unchanged ([chat-records.md](../architecture/chat-records.md)). |
| `.instrument/drafts/<day>/DRAFT.md` `send:` | the device that wrote it | Unchanged; the composer's computer picker writes it as the phone does. |
| machine folder `preferences.json` | this computer | The flag, and whether other computers may start tasks here. |

## How a task runs elsewhere

1. `instrument task new --on <computer>` writes `taskAsk` in the chat's own log. The computer is named by a per-chat handle (`c2`), resolved to its device id when the command runs, as `t1` is to a session.
2. The running computer's main process notices the chat's arrivals (`RecordArrivals`) and finds a `taskAsk` naming it, fresh by `SEND_FRESH_MS` and with `takesTasks` on. It starts the task as a fork of the chat's session up to the ask, in its own work folder, and writes its log.
3. Cards the task raises are answered from any device unless `answerableElsewhere` says otherwise ([`asks.ts`](../../packages/workspace/src/lib/chat/asks.ts)); a macOS prompt stays on its computer, and the card says which computer and which button.
4. When the task ends, the asking computer wakes the chat as it does for a local task.

Wakes the asker adds (`wake.ts`), beside the stall wake, which stays as it is:

- **Not started after two minutes:** once, naming the computer's state from `status.json` (asleep since, closed, app too old).
- **Never started within the hour:** the task ends as not started, and the chat is told.

## What the agent reads

The context message lists the other computers by handle, platform, form and state, says when to start a task on one, and that a work folder stays on its computer. `instrument computer list` prints the same now. The rule about when to send work is a command-side check where it can be (a refused `--on` to a computer with `takesTasks` off or the same computer) and prompt text where it can't, with an eval case for each side of it: one asking for both computers, one that needs Windows, and one ordinary request that must stay local.

## Screens

- **Settings › Computers**: every computer and phone using the folder, with an icon by form and its state. With the flag on, one switch: Start tasks from other computers.
- **Composer**: a chip beside + names the computer the next message runs on, shown only with the flag on and a second computer. Picking another computer sends the message as a draft with `send:`; the bubble says it is waiting for that computer until it takes it. It folds to its icon when narrow.
- **Task card**: names its computer, and the not-started and never-started states.

## Getting there sooner

A computer notices a draft or a record through its folder watch, re-read every 15 seconds once a phone has used the folder (`PHONE_DRAFTS_RECHECK_MS`); the rest is the sync service's own delay, and an asleep computer sees nothing until it wakes. In order of cost:

1. Re-read the chats folder on the same 15-second interval when a `taskAsk` for this computer could be on its way (a second computer present), as the drafts folder is.
2. A nudge channel beside the folder: the writer sends a silent push (APNs through the API, or a CloudKit database subscription) and the target re-reads its folder at once. Apple allows CloudKit and push for Developer ID apps, but the entitlements must be on the main binary with an embedded provisioning profile, and a push reaches only a running app; it does not wake a sleeping Mac.

## Out of scope

- Pairing and signed requests. Every write already comes through the person's own synced folder.
- Running the agent on the phone, and sending tasks to the phone.
- A live connection that drives another computer's shell mid-turn.

## Order

1. The flag, `status.json` with a second computer, `device.json` `form`, Settings › Computers.
2. `taskAsk`, the running side, the two wakes, the task card's computer, `instrument computer list`, the context text and its evals.
3. Card wording for asks from another computer.
4. The composer picker.
5. The re-read interval for chats; then measure delivery before deciding on a nudge channel.
