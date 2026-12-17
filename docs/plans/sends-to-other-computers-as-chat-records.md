# Sends to other computers as chat records

Status: open. Approved direction, not started. Replaces the asked-draft path for messages one computer sends another to run; the phone keeps its draft path for now (open question 3).

## Why

A message one computer asks another to run is today a draft: a `DRAFT.md` in `.instrument/drafts/<day>/` with `send: <device id>`. The computer named notices the file, makes the chat when there is none, claims the draft, writes the message and runs the turn (`apps/studio/src/electron-main/drafts/send-asked-drafts.ts`, [drafts.md](../architecture/drafts.md#a-reply-another-device-asks-this-one-to-send)). The phone uses it, and the composer's computer picker reuses it. Using it from a computer shows what is wrong with the shape:

- **The box and the file disagree.** The asking computer's composer and the draft file are two copies of one message, and the other computer acts on the file. When another device claims a New Tab's draft, the same message is sent twice.
- **Nothing to show until the other computer acts.** The message is not in the chat until the other computer writes it, and a new chat does not exist here until then, so the asking computer draws a stand-in "Waiting for" bubble that is not the message.
- **The model is lost.** A new chat sent elsewhere runs on the receiving computer's default model, whatever the composer picked here.
- **A file arriving is the trigger.** Whether and when work starts depends on which copy of a file a sync engine delivers when, an edit made meanwhile, and two readers seeing it at once. That is non-deterministic in ways the chat records were built to avoid.

Tasks already work the other way ([tasks on your other computers](tasks-on-other-computers.md)): the asking computer writes a `taskAsk` record into the chat's own log naming the computer, that computer alone starts the task, and its log is the claim (`packages/workspace/src/lib/chat/tasks-elsewhere.ts`). This plan gives a message the same shape: the asking computer writes the person's message into the chat's records itself, at once, and the other computer only runs the turn.

## The rule

Cross-device state goes in a **listing**: a file with one writer, the device it describes, rewritten whole, read when needed, newest copy winning, and nothing happens when it arrives (`device.json`, `status.json`, `chat-list.json`, and each computer's `models.json` below). A cross-device **action** goes in an **append-only record** that names the one device allowed to carry it out, which records that it took it, so every device folding the same files agrees on whether it was taken and by whom (`taskAsk`, an `ask` and its `answer`s, and `turnAsk` below). A file appearing, changing or disappearing is never itself the instruction.

Step 1 writes this into `docs/principles/` once its wording is agreed, so later cross-device work starts from it.

## The records

Both live in the chat's own session's logs, in files each device already writes alone, written only through `ChatWrites` and read through `ChatReads`, as `taskAsk` is. Only the chat's own session takes them; a task on another computer stays a `taskAsk`.

### `turnAsk`, written by the asking computer

In `<chat session>.<asking device>.jsonl`, written right after the person's message, so it arrives in the same file after the message it names. The whole ask each time, the newest record of an `id` standing:

| Field | What |
| --- | --- |
| `id` | The ask, minted by the asking computer (a ULID), so a message asked again after a withdrawal is a new ask. |
| `message` | The person's message the turn answers, already in this log. |
| `device` | The computer that runs the turn. |
| `from` | The computer that asked, which shows it and settles its draft. |
| `at` | When it was asked, by the asking computer's clock. |
| `model`, `choice` | The model URI and model choice the send wrote as the chat's settings (below). |
| `withdrawn` | Taken back before it was taken: unclaimed past the hour, Undo send, or Run here. |

A new record type, not a field on the message: a message with a field an older build does not know still reads, but the ask has a life of its own (withdrawn, asked again of another computer) that a message's fields cannot carry without rewriting the message.

### `turnTaken`, written by the computer that runs it

In `<chat session>.<running device>.jsonl`: `{ ask, at }`. Written once, before the turn starts, and never rewritten. Readers count it only when its log's device is the one the ask names; a `turnTaken` from any other device is ignored. Because the running computer's log header lists every log it had read and how far, the claim is placed after the message and the ask in every fold.

What the claim gives that a task's implicit claim (its log existing) does not need: the chat's own session has many writers, so "a reply from that computer exists" is no proof the ask was taken, and the asking computer can show "Running on MacBook" before the first step settles.

### Taking it, and when it goes stale

The running computer, with the flag on, takes an ask when all hold: it names this device, is not withdrawn, has no `turnTaken` already (its own included, so an arrival seen twice or a relaunch runs nothing again), was asked within `TURN_TAKE_MS` by this computer's clock, and everything the message names has arrived in the local copy (the message itself, its blobs, and its `attachments/<message>/` copies). Until then it waits; an arrival or the minute look tries again. It is checked on `onChatArrival`, at launch and when the flag is turned on, over chats written to within the hour, as `startTasksAskedHere` and `startTasksLeftAskedHere` are.

The asking computer, reading the records on the clock that drives `newsOfAsks`:

- not taken after `UNSTARTED_WAKE_MS` (two minutes): the status line says so, with the computer's state from its `status.json`;
- not taken after `ASK_EXPIRES_MS` (one hour): it writes the ask again `withdrawn` and the message is left answered by nothing, with Run here (open question 1).

`TURN_TAKE_MS` is shorter than the asking computer's hour (50 minutes), so a skew of up to ten minutes between the two clocks never has one computer take an ask the other has just withdrawn. The same margin goes onto `taskAsk` in step 2, whose two sides both use the hour today.

Once taken, a turn is never moved to another computer. A computer that quits, sleeps or crashes mid-turn leaves the turn open in its records; its own next launch settles its cut-off turn as it does any (`chat-records.ts`: another device's are its own to settle), and the asking computer shows the age the chat list already uses for a turn open elsewhere (`ChatDigest.openTurn`: working while a part started in the last ten minutes, then "last heard from" up to an hour).

The one race left: a claim written in the minutes before a withdrawal that had not synced to the asking computer, or Run here pressed while the claim is on its way. Both turns then run and both replies are in the chat, folded in one order on every device. Rare, visible, and nothing is lost.

### What older builds do

An older build skips a record type it does not know, so it reads the person's message with no reply yet, then the reply once the running computer writes it. It never runs the ask: a computer is offered as a place to run a message only when its `status.json` says `takesTurns: true`, a field written only by builds that take `turnAsk`, under the flag, as `takesTasks` is today. An older build's missing field reads as no. Nothing bumps `format` or `formatVersion` ([changing the format](../architecture/chat-records.md#changing-the-format)).

## What the asking computer writes and shows

The send is the local send with the turn left out (`rpc/routes/message.ts`), under a new `runOn` input:

- **The draft.** Claimed, then `sent` with the message's id, through main's ops as any send from a box is, so the box, the file and the chat never disagree and no other device acts on the draft. The asking computer settles it by the rule `settleAfterTurn` applies, run when it reads the other computer's turn end from the records rather than on `session.done`; a withdrawn ask releases it.
- **The chat.** A new chat is made here, now: its own session's header (`startedAs` from the first words), the project setting, and the message. The tab becomes the chat at once, as a local send does.
- **The message.** Only what the person chose: words, attachments copied into `attachments/<message>/`, asks, the `viewContext` addresses, checklist ticks and edited cards. What `newMessage` adds about this computer (workspace instructions, background processes, browser state, disk space, the environment change, app, folder and skill changes, the date and gap notes) is left for the running computer, since the turn runs there.
- **The model.** Written as the chat's `model` and `choice` settings, as `newMessage` does for every send, from the other computer's listed models. The ask carries the same two values, because the settings file and the log are separate files that a sync engine delivers in either order, and the running computer must not run on an older setting that happened to arrive first. No `fetchModel` and no titling here, since this computer may have no connection that runs that model.
- **Refused here, not dropped there.** A message naming a place outside the workspace, or on this computer only, cannot be sent elsewhere: the composer says so before anything is written, rather than the running computer dropping the ask later. Places in the workspace go by their `workspace:/` addresses, named and granted nothing, as an asked draft's do today.

What the person sees:

- The message is an ordinary sent message in the chat from the moment Send is pressed. The outlined "Waiting for" bubble and the New Tab stand-in go.
- The chat's end line ([chat-end-running-line.md](chat-end-running-line.md)) says where the turn stands: "Waiting for MacBook" (with "asleep since 3:10 PM" from its `status.json` once two minutes pass), then "Running on MacBook" once it is taken, then nothing once the reply ends. Past the hour: "MacBook didn't start this" with Run here. Words to be settled against the UI copy rules with the screens.
- The computer picker stays on the computer the chat's open turn runs on. This computer is disabled in it while a turn runs elsewhere, as the picker already disables other computers while one runs here, so two computers never run turns in one session at once.
- Undo send before the ask is taken withdraws it, retracts the message and releases the draft, through the retract and release a take-back already uses (`lib/chat/take-back.ts`). After it is taken, Stop needs step 5.
- `ChatDigest.openTurn` and `instrument chats list` name the ask's computer, not the computer that wrote the newest message, which for an asked turn is this one.

## What the running computer does

1. Writes `turnTaken` in its own log of the chat's session.
2. Writes the notes about itself that the asking computer left out as a text-less user message in its own log, right after the claim, built by the part of `newMessage` that describes the computer. It is what the request is built from and what `last-told.ts` reads back, as a wake note is.
3. Grants the chat the folder copies under the message's `attachments/<message>/`, as a send from a draft does here.
4. Hands the message to the session as already saved (`addMessage` with `saved: true`): it runs at once, or queues behind a turn running in that chat here, as a message sent mid-turn does.
5. Runs it on the ask's `model` through `routeModel` (`packages/ai-gateway/src/lib/route-model.ts`), which already reaches another computer's connection through one of the same kind here that lists the model. When it finds none, the turn ends with an error naming the model, written as the reply, and the asking computer offers its model picker again.
6. Names the chat from its first exchange, as the asking computer could not.

Its messages must sort after the person's: messages are ordered by id (`fold.ts`), and a ULID carries the minting device's clock, so a running computer whose clock is behind would put its reply above the message it answers. Step 1 gives `ChatRecords` a floor: an id minted in a session never sorts before the newest message id the writer has read there. That also fixes the same misorder for a chat moved between computers with skewed clocks.

## The model listing

Each computer lists the models it can run in `devices/<device>/models.json`, written whole by that computer through `json-record-file.ts` only when its list changes, and read when the picker opens, as `status.json` is: `format`, `writtenAt`, and each model's `provider`, canonical `id`, `name` and `default`. Names and ids only: no keys, no account details, no `providerConfigId`. The composer's model picker lists the picked computer's models and keeps the person's pick when it is among them, otherwise that computer's default; with this computer picked nothing changes. A computer with no file (an older build) offers only its default. That listing is its own change, landed before step 3 needs it.

## The phone

The phone app (its own repository) writes a draft with `send:` and cannot run the agent. Two ways forward:

| | Keep the draft path for the phone | Move the phone onto `turnAsk` |
| --- | --- | --- |
| Work in this repo | `send-asked-drafts.ts` stays, for drafts the phone left; an optional `model:` key in `DRAFT.md` lets the phone's own picker carry a model (a key this build does not write is kept as it was found, and an older computer sends on its default). | The running side is the same code as a computer's ask; nothing new here once steps 1-3 land. |
| Work in the phone app | A model picker over `models.json`, writing `model:`. | Appending to a chat log of its own: the header listing what it read, `seq`, ULID ids under the floor, message and part shapes, the settings file, copying attachments into the chat folder, and making a new chat's folder and session. The whole record writer, in Swift, kept in step with every format change. |
| What the person gets | As today: the phone's own box is the draft, so the box and the file do not disagree there, and the phone already shows its pending draft. | The message in the chat at once on every device, and one path. |
| Risk | Two paths to keep. A file still triggers a turn, but with one writer (the phone) and one claimer (the computer it names, recorded in the file as `sending:` and `sender:`), which is the property the rule asks for. | A second implementation of the record format, where a slip writes lines every computer skips or a log no build can fold. |

Recommended: keep the draft path for the phone, add `model:`, and revisit moving it once the phone needs to show a sent message before a computer takes it.

## Other actions that follow the rule

Checked across the app; each named with what it does now:

- **Asks and answers.** Already the shape: an `answer` from any device, and the ask's own computer the one that acts on it (`drive-asks.ts`), with freshness. Nothing to change.
- **Tasks on another computer.** Already the shape (`taskAsk`); it takes the ten-minute claim margin in step 2.
- **The phone's asked drafts.** Kept, with one writer and one recorded claimer (above).
- **Stop for a turn or task running on another computer.** Missing today: Stop here stops nothing there, which is why the side panel does not mark such a chat working. Step 5 adds a `stopAsk` record naming the session and the running computer, which that computer takes by stopping the turn and writing the `stop` record itself; the asking computer never writes `stop` for a turn it does not run, since every reader takes a `stop` as the turn ended.
- **A chat deleted on another computer.** Today a chat folder gone from the workspace folder leaves the local copy (`takeGone`), so an absence is the instruction. [Chats delete by a mark](chats-delete-by-a-mark.md) replaces that with a mark and a purge, which is this rule; no work here.
- **Scheduled chats.** The schedule is a setting naming the computer that runs it (`runsOn`, [scheduled-chats.md](scheduled-chats.md)): state, read where needed, and each run is that computer's own. Run Now pressed on another device is a cross-device action and should be a `turnAsk` to `runsOn`, not a setting flip that the runner notices.
- **Drafts settled across devices.** The computer whose turn ended finishes the drafts `sent` into it, and a launch leaves a draft another computer is sending alone for a day (`OTHER_SENDER_WAIT_MS`). Both act only on what that device claimed, so they hold; the asking computer's draft no longer reaches another device at all.
- **Getting started, the memory clean-up mark, dismissals.** Synced-store keys each computer reads and acts on for itself only; listings, no remote action.

## Steps

Each lands behind `other_computers` on both computers: with it off, no `turnAsk` is written, none is taken, `takesTurns` is not written, and the build behaves as today.

1. **Records.** `turnAsk` and `turnTaken` (`records/record.ts`, a schema beside `schemas/task-ask.ts`), folded with the claim attached (`ChatReads.turnAsks`), `ChatWrites.turnAsk` and `ChatWrites.turnTaken`, the records guide entry the agent reads, and the message id floor. The principle doc. No behavior.
2. **Running an ask.** The take loop on arrival, launch and flag-on; the readiness check; the claim; the computer's note split out of `newMessage`; the grant; `addMessage` with `saved: true`; the model through `routeModel` with the error reply; naming the chat; `takesTurns` in `status.json`. The claim margin on `taskAsk`.
3. **Asking.** The message route's `runOn`; the draft claimed and settled here; the new chat made here; model and choice settings and the ask; refusal of places that cannot go; the composer picker sending through it; the end line's three states; `openTurn` and `chats list` naming the ask's computer. Needs the models listing.
4. **Undo send and withdrawal.** Undo before it is taken, the hour's withdrawal, Run here.
5. **Stop elsewhere.** `stopAsk`, taken by the running computer, for turns and tasks; then the side panel shows a chat working on another computer, with a Stop that works.
6. **Retire the computer side of asked drafts.** The picker's `ask` draft op, the stale release by the asking computer and the "Waiting for"/"Sent to" bubble go. `send-asked-drafts.ts` stays for the phone. The 15-second chats-folder look while a second computer is present stays, since it brings the asks sooner.
7. **The phone's `model:`** key, read by `send-asked-drafts.ts` for a new chat's model; the phone app's picker follows in its own repository.

Docs move with the steps: [chat-records.md](../architecture/chat-records.md) gains the two records (and its line that an arrival never starts a turn gains "except through a record naming this computer"); [drafts.md](../architecture/drafts.md) says an asked draft is the phone's; [tasks on your other computers](tasks-on-other-computers.md) points its composer step here.

## Tests and checks

Node tests, each watched failing against the product line it guards:

- **Fold.** Through `fake-sync.ts` (late, partial, duplicated, conflict copies), an asking and a running device converge on one ask, one claim, the message first and the reply after it. A `turnTaken` from a device the ask does not name is ignored. A log holding a `turnAsk` read by a fold that does not know the type gives the message and nothing else.
- **Two devices**, beside `records/task-on-another-device.test.ts`: the asking side writes the message and ask; the running side takes it once across two arrivals and a relaunch, and a crash between claim and turn leaves a cut-off turn its next launch settles, never a second run. Replies sort after the message with the running clock thirty seconds behind (the floor).
- **Taking.** Refused when withdrawn, past `TURN_TAKE_MS`, already taken, for another device, or while an attachment named has not arrived; taken once it arrives. With clocks skewed five minutes either way, a withdrawal and a take never both happen for the same ask. The same for `taskAsk`.
- **Asking.** The route with `runOn` writes the message, the settings and the ask in that order, runs no turn and calls no model; a message naming a place outside the workspace is refused with nothing written. The draft goes `sent` and settles on the other computer's turn end read from the records, and released on withdrawal.
- **Model.** The ask's model wins over an older setting that arrived first; `routeModel` finding none ends the turn with the error reply.
- **The computer's note.** The running computer's request carries its own disk, environment and folder notes and none of the asking computer's.

Then the app, one session across two real Macs sharing a synced workspace with the flag on both (the only setup: sign both into the same workspace folder), each case building on the last: send a reply to the other Mac and watch the message appear at once, then Waiting, then Running, then the reply below it; send a new chat with a model only the other Mac lists and check its reply names that model; Undo a send while the other Mac's app is quit; quit the other Mac's app, send, and wait past two minutes for the state line; last, leave one unclaimed past the hour (slow: set the hour shorter through a debug value) and use Run here.

## Risks

- **The computer's note split** is the largest change: `newMessage` builds one message today, and both the request and `last-told.ts` read what it said. A note missed on the running side is context the agent silently lacks; one left on the asking side tells the agent about the wrong computer.
- **Clock order.** Without the id floor a reply can sort above its message; with it, a running computer whose clock is far ahead still sorts correctly but stamps the future.
- **Readers that assume the writer of the newest message runs the turn**: `openTurn`, the line for a chat moved between computers (`writtenOnFor`), the environment change note, drafts settled at launch, `leftRunning`. Each has to read the ask first; one missed shows the wrong computer or acts on a turn this computer is not running.
- **The double run** in the race above, and from Run here.
- **A stale `models.json`** offers a model the other computer has since lost; the error reply covers it, a turn late.
- **Two paths** while the phone keeps drafts.

## Open questions

1. Past the hour with nothing taken, keep the message with Run here (recommended: it is already in the chat on every device), or take it back into the box as an asked draft does today?
2. Offer Run here before the hour (accepting the double-run race), or only once the hour passes or the other computer's `status.json` says closed?
3. The phone: keep its draft path and add `model:` (recommended), or plan its move onto `turnAsk` now?
4. Stop elsewhere (step 5) here, or as a plan of its own?
5. A message naming a file only on this computer: refuse the send to another computer (recommended), or send it without that file and say so?
6. The principle's wording, and whether it lives in `docs/principles/` or as a decision.
