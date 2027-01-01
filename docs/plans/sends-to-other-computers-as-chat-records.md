# Sends to other computers as chat records

Status: open. Steps 1 to 6 are built, and the phone sends through the records (its half of step 7), leaving a `send:` draft only for a computer whose status has no `takesTurns` (3.1.9 and older). What is left is a removal that waits until nobody uses such a computer with a phone, or a phone build from before 2026-12-25, which could still leave one for a current computer: the phone's draft route, then `send-asked-drafts.ts`, `asked-draft-carries.ts` and the asked-draft section of `drafts.md`. Also not built: Run Now for a schedule another computer runs, and the opt-in per computer owed before this leaves developer mode.

## Why

A message one computer asks another to run is today a draft: a `DRAFT.md` in `.instrument/drafts/<day>/` with `send: <device id>`. The computer named notices the file, makes the chat when there is none, claims the draft, writes the message and runs the turn (`apps/studio/src/electron-main/drafts/send-asked-drafts.ts`, [drafts.md](../architecture/drafts.md#a-reply-another-device-asks-this-one-to-send)). The phone uses it, and the composer's computer picker reuses it. Using it from a computer shows what is wrong with the shape:

- **The box and the file disagree.** The asking computer's composer and the draft file are two copies of one message, and the other computer acts on the file. When another device claims a New Tab's draft, the same message is sent twice.
- **Nothing to show until the other computer acts.** The message is not in the chat until the other computer writes it, and a new chat does not exist here until then, so the asking computer draws a stand-in "Waiting for" bubble that is not the message.
- **The model is lost.** A new chat sent elsewhere runs on the receiving computer's default model, whatever the composer picked here.
- **A file arriving is the trigger.** Whether and when work starts depends on which copy of a file a sync engine delivers when, an edit made meanwhile, and two readers seeing it at once. That is non-deterministic in ways the chat records were built to avoid.

Tasks already work the other way ([tasks on your other computers](tasks-on-other-computers.md)): the asking computer writes a `taskAsk` record into the chat's own log naming the computer, that computer alone starts the task, and its log is the claim (`packages/workspace/src/lib/chat/tasks-elsewhere.ts`). This plan gives a message the same shape: the asking computer writes the person's message into the chat's records itself, at once, and the other computer only runs the turn.

## The rule

[Listings for state, asks for actions](../principles/listings-for-state-asks-for-actions.md). State goes in a listing (`device.json`, `status.json`, each computer's `models.json`); an action goes in an ask naming the one device that carries it out, which answers taken or refused before acting.

## The records

One ask record and one answer record for every action one device asks of another, written by one module (`lib/chat/device-asks.ts`) for each kind. Both live in the chat's own session's logs, in files each device already writes alone, written only through `ChatWrites` and read through `ChatReads`. The names `ask` and `answer` are taken by permission cards and questions, so these are `deviceAsk` and `deviceAnswer`.

### `deviceAsk`, written by the asking device

In `<chat session>.<asking device>.jsonl`. The whole ask each time, the newest record of an `id` standing:

| Field | What |
| --- | --- |
| `id` | The ask, a ULID minted by the asking device, so a message asked again after a withdrawal is a new ask. |
| `kind` | `turn` (run the chat's turn for a message), `task` (start a task), or `stop` (stop a turn or task this device runs). |
| `device` | The device that carries it out. |
| `from` | The device that asked. |
| `at` | When it was asked, by the asking device's clock. |
| `waitsUntil` | For `turn`, when the asking device gives up, where that is later than `GIVE_UP_MS` ([Timing](#timing)). |
| `withdrawn` | Taken back before an answer: Undo send, Run here, or the give-up time passing. |
| `turn` | For `turn`: the message, the `model` and `choice` the send wrote as the chat's settings, and `after`, the stop asked of the computer the message moves from. |
| `task` | For `task`: what `taskAsk` carries today. |
| `stop` | For `stop`: the session to stop and the `turn` or `task` ask that started it there, and `tasks` to stop the tasks the chat started there too. |

A kind an older build does not know is refused by a build that knows the record (`unknown-kind`), so adding a kind never leaves an ask silently pending.

### `deviceAnswer`, written by the device the ask names

In `<chat session>.<answering device>.jsonl`: `{ ask, result, reason?, at }`, `result` being `taken` or `refused`. Written once, before acting, and never rewritten. Readers count it only when its log's device is the one the ask names. An ask withdrawn, or past the time its asker gives up, gets no answer: the asker has stopped listening, and an answer would only wake an old chat. A stop taken for a task taken and not started carries the reason `unstarted`, and that task never starts. Reasons for a refusal: `expired`, `future` (stamped more than the take window ahead of this clock), `not-taking` (flag off), `no-model` (the ask's model isn't on this computer), `missing-file` (an attachment that never arrived within the take window), `ended` (a stop for a turn already over), `finished` (a message moved here whose reply the first computer finished), `answered` (the chat had a reply by the time a computer that was asleep read the ask), `unknown-kind`.

The chat's own session has many writers, so "a reply from that computer exists" is no proof the ask was taken; the answer is what lets the asking device show "Running on MacBook" before the first step, and say why when it wasn't.

### `deviceDone`, written by the device that took a `turn` ask

In the same log: `{ ask, how, at }`, once that device is done with the message, however it went. What `how` says and when it is written are in [chat-records.md](../architecture/chat-records.md#turns).

### Taking, and the give-up time

One process per computer (main's workspace actor) checks and answers asks, so two windows or a relaunch never both take one. It answers an ask that names this device and has no answer from it yet, when everything the ask names has arrived (the message, its blobs, its `attachments/<message>/` copies): `refused` with the first reason that holds, otherwise `taken`, then acts. It checks on `onChatArrival` and at launch, over chats written to within a day (`HOLD_MS`).

### Who may ask

Every computer in the Instrument folder answers asks from the devices in it, flag or not, as every computer takes the phone's asked drafts today: being in the folder is being the person's own device. A folder shared with another person is out of scope. Before sending to another computer ships outside developer mode, it becomes an opt-in per computer, and its Labs entry says that chats can then be started on this computer from any device using the Instrument folder.

### Timing

- `TAKE_MS`, 8 minutes: an ask older than this by the answering device's clock is refused `expired`. A stop that names the ask or the message whose run it stops has no such limit: it can stop nothing else, and the computer it names may have been asleep, so it is carried out however late it is read.
- `GIVE_UP_MS`, 10 minutes: past this with no answer the asking device writes the ask again `withdrawn` and shows the message as not run, with Run here.
- `waitsUntil`, a day after sending from a phone: an ask with one is taken until two minutes before it and given up on then, in place of the two times above, so a message sent to a sleeping computer is answered once it wakes. A phone writes it only for a computer whose `status.json` says `holdsTurns`, and it counts for a day at most (`HOLD_MS`). A computer that reads such an ask past `TAKE_MS` first waits `WAKE_HOLD_MS`, so that a withdrawal written while it slept can arrive, and refuses it as `answered` where the chat has a reply since. Its files still have only `TAKE_MS` to arrive, counted from when the ask was first read, since it holds back every later message. A computer asking another writes none: it offers only computers that are awake.

The two-minute margin covers clock skew between the computers, so by their clocks one never takes an ask the other has given up on. A take can still sync to the asker after it gave up, a delay no margin covers: the asker's give-up note says the work may still start there, and it tells the chat when that take arrives, the same rare double run Run here accepts. Run here before then follows [Run here accepts a rare double reply](../decisions/2026-12-19-run-here-accepts-a-rare-double-reply.md): offered at once after a refusal, from two minutes when the other computer's `status.json` says asleep or closed, never while its `taken` is already read here; pressing it withdraws the ask first.

Once taken, a turn moves only when the person moves it ([a message moved to another computer](../architecture/chat-records.md#a-message-moved-to-another-computer)). A computer that quits, sleeps or crashes mid-turn leaves the turn open in its records; its own next launch settles it as it does any cut-off turn, and the asking device shows the age the chat list already uses for a turn open elsewhere (`ChatDigest.openTurn`).

### Tasks move onto it

`taskAsk` becomes `deviceAsk` with `kind: "task"`, answered like any other; its log existing stops being the claim. The feature has only run behind `other_computers` in developer builds, so the old record is dropped rather than read: a `taskAsk` left in a log is skipped.

### What older builds do

An older build skips record types it does not know, so it reads the person's message with no reply yet, then the reply once the running computer writes it. It never answers an ask: a computer is offered as a place to run a message only when its `status.json` says `takesTurns: true`, written by every build that answers `deviceAsk`. Nothing bumps `format` or `formatVersion` ([changing the format](../architecture/chat-records.md#changing-the-format)).

## What the asking computer writes and shows

The send is the local send with the turn left out (`rpc/routes/message.ts`), under a new `runOn` input:

- **The draft.** Claimed, then `sent` with the message's id, through main's ops as any send from a box is, so the box, the file and the chat never disagree and no other device acts on the draft. The asking computer settles it by the rule `settleAfterTurn` applies, run when it reads the other computer's turn end from the records rather than on `session.done`; a withdrawn ask releases it.
- **The chat.** A new chat is made here, now: its own session's header (`startedAs` from the first words), the project setting, and the message. The tab becomes the chat at once, as a local send does.
- **The message.** Only what the person chose: words, attachments copied into `attachments/<message>/`, asks, the `viewContext` addresses, checklist ticks and edited cards. What `newMessage` adds about this computer (workspace instructions, background processes, browser state, disk space, the environment change, app, folder and skill changes, the date and gap notes) is left for the running computer, since the turn runs there.
- **The model.** Carried on the ask as the other computer lists it (provider kind, canonical id, name) with the `choice`, and written as the chat's `model` and `choice` settings by the running computer when it takes the turn: the asking computer names a connection there only where the person picked one (`connection`), and cannot write a model address that computer resolves. No `fetchModel` and no titling here, since this computer may have no connection that runs that model.
- **Refused here, not dropped there.** A message naming a place outside the workspace, or on this computer only, cannot be sent elsewhere: the composer says so before anything is written, rather than the running computer dropping the ask later. Places in the workspace go by their `workspace:/` addresses, named and granted nothing, as an asked draft's do today.

What the person sees:

- The message is an ordinary sent message in the chat from the moment Send is pressed. The outlined "Waiting for" bubble and the New Tab stand-in go.
- The chat's end line ([chat-end-running-line.md](chat-end-running-line.md)) says where the turn stands: "Waiting for MacBook" (with "asleep since 3:10 PM" from its `status.json` once two minutes pass), then "Running on MacBook" once it is taken, then nothing once the reply ends. After a refusal or the give-up time: "MacBook didn't start this" with the reason and Run here. Words to be settled against the UI copy rules with the screens.
- The computer picker stays on the computer the chat's open turn runs on. Picking another one while a turn waits or runs moves the message there.
- Undo send before the ask is taken withdraws it, retracts the message and releases the draft, through the retract and release a take-back already uses (`lib/chat/take-back.ts`). After it is taken, Stop needs step 5.
- `ChatDigest.openTurn` and `instrument chats list` name the ask's computer, not the computer that wrote the newest message, which for an asked turn is this one.

## What the running computer does

1. Writes `deviceAnswer` `taken` in its own log of the chat's session, or `refused` with its reason and stops there.
2. Writes the notes about itself that the asking computer left out as a text-less user message in its own log, right after the claim, built by the part of `newMessage` that describes the computer. It is what the request is built from and what `last-told.ts` reads back, as a wake note is.
3. Grants the chat the folder copies under the message's `attachments/<message>/`, as a send from a draft does here.
4. Hands the message to the session as already saved (`addMessage` with `saved: true`): it runs at once, or queues behind a turn running in that chat here, as a message sent mid-turn does.
5. Runs it on the ask's `model` through `routeModel` (`packages/ai-gateway/src/lib/route-model.ts`), which already reaches another computer's connection through one of the same kind here that lists the model. Whether it finds one is checked before answering, so a missing model is a `no-model` refusal and the asking computer offers its model picker again.
6. Names the chat from its first exchange, as the asking computer could not.

Its messages must sort after the person's: messages are ordered by id (`fold.ts`), and a ULID carries the minting device's clock, so a running computer whose clock is behind would put its reply above the message it answers. Step 1 gives `ChatRecords` a floor: an id minted in a session never sorts before the newest message id the writer has read there. That also fixes the same misorder for a chat moved between computers with skewed clocks.

## The model listing

Each computer lists the models it can run in `devices/<device>/models.json`, written whole by that computer through `json-record-file.ts` only when its list changes, and read when the picker opens, as `status.json` is: `format`, `writtenAt`, and each model's `provider`, canonical `id`, `name`, `default` and the fields the model picker shows. No keys; each names the connections that list it, which `connections.json` beside it describes. The composer's model picker, the same one as for this computer's models, lists the picked computer's models and keeps the person's pick when it is among them, otherwise that computer's default; with this computer picked nothing changes. A computer with no file (an older build) offers only its default. That listing is its own change, landed before step 3 needs it.

## The phone

The phone app (its own repository) moves onto the same records: it appends its own log of the chat's session, `<chat session>.<phone device>.jsonl`, with the person's message and a `deviceAsk` of kind `turn` (or `stop`) naming a computer, and reads the answer and reply like any device. One path everywhere, the message in the chat on every device at once, and Stop from the phone.

What the phone has to write correctly: the log header listing what it read and how far, `seq`, ULID ids under the id floor, the message and its parts, attachments copied into `attachments/<message>/`, the chat's settings file for a model, and for a new chat its folder and session header. That is a second writer of the record format, in Swift, so this repo keeps fixture logs a phone build must produce and fold (`records/fixtures/phone/`), checked by tests on both sides, and every format change updates them.

Until a phone build writes records, `send-asked-drafts.ts` stays for drafts the phone leaves, with the optional `model:` key it already reads. It goes once no phone build in use writes `send:`.

## Other actions that follow the rule

Checked across the app; each named with what it does now:

- **Asks and answers.** Already the shape: an `answer` from any device, and the ask's own computer the one that acts on it (`drive-asks.ts`), with freshness. Nothing to change.
- **Tasks on another computer.** Already an ask (`taskAsk`); it moves onto `deviceAsk` in step 2.
- **The phone's asked drafts.** Replaced by the phone writing records (above).
- **Stop for a turn or task running on another computer.** Missing today: Stop here stops nothing there, which is why the side panel does not mark such a chat working. Step 5 adds the `stop` kind of `deviceAsk`, naming the session and the running computer, which that computer answers by stopping the turn and writing the `stop` record itself; the asking computer never writes `stop` for a turn it does not run, since every reader takes a `stop` as the turn ended.
- **A chat deleted on another computer.** Today a chat folder gone from the workspace folder leaves the local copy (`takeGone`), so an absence is the instruction. [Chats delete by a mark](chats-delete-by-a-mark.md) replaces that with a mark and a purge, which is this rule; no work here.
- **Scheduled chats.** The schedule is a setting naming the computer that runs it (`runsOn`, [scheduled-chats.md](scheduled-chats.md)): state, read where needed, and each run is that computer's own. Run Now pressed on another device is a cross-device action and should be a `deviceAsk` of kind `turn` to `runsOn`, not a setting flip that the runner notices.
- **Drafts settled across devices.** The computer whose turn ended finishes the drafts `sent` into it, and a launch leaves a draft another computer is sending alone for a day (`OTHER_SENDER_WAIT_MS`). Both act only on what that device claimed, so they hold; the asking computer's draft no longer reaches another device at all.
- **Getting started, the memory clean-up mark, dismissals.** Synced-store keys each computer reads and acts on for itself only; listings, no remote action.

## Steps

The records, answering them and Stop are not flagged: nothing reaches a computer unless one of the person's devices asks. `other_computers` hides only what offers to send work elsewhere, the composer's computer picker and the agent's `task new --on`, so a person never meets another computer they didn't choose.

1. **Records.** `deviceAsk` and `deviceAnswer` in `records/record.ts`, folded into one state per ask (pending, taken, refused with its reason, withdrawn) by `ChatReads.deviceAsks`, `ChatWrites.deviceAsk` and `ChatWrites.deviceAnswer`, and the records guide entry the agent reads. No behavior.
2. **Answering, and tasks onto it.** The one taker per computer, on arrival and launch; the refusal reasons; `TAKE_MS` and `GIVE_UP_MS`. `taskAsk` moves to `kind: "task"`.
3. **Running a turn.** The message id floor; the readiness check; the computer's note split out of `newMessage`; the grant; `addMessage` with `saved: true`; the model check and `routeModel`; naming the chat; `takesTurns` in `status.json`.
4. **Asking from the composer.** Wireframed and approved before it is built. The message route's `runOn`; the draft claimed and settled here; the new chat made here; the model and choice settings; refusal of places that cannot go; the computer picker and the per-computer model lists; the end line's states; Undo send, the give-up time and Run here; `openTurn` and `chats list` naming the ask's computer.
5. **Stop elsewhere.** The `stop` kind, for turns and tasks; then the side panel shows a chat working on another computer, with a Stop that works.
6. **Retire asked drafts for computers.** The picker's `ask` draft op and the "Waiting for"/"Sent to" bubble go.
7. **The phone onto records**, in the phone app's repository, with the fixture logs here; then `send-asked-drafts.ts` goes once no phone build in use writes `send:`.

Docs move with the steps: [chat-records.md](../architecture/chat-records.md) gains the two records (and its line that an arrival never starts a turn gains "except through an ask naming this computer"); [drafts.md](../architecture/drafts.md) loses asked drafts in step 7; [tasks on your other computers](tasks-on-other-computers.md) points its composer step here.

## Tests and checks

Node tests, each watched failing against the product line it guards:

- **Fold.** Through `fake-sync.ts` (late, partial, duplicated, conflict copies), an asking and a running device converge on one ask, one answer, the message first and the reply after it. A `deviceAnswer` from a device the ask does not name is ignored. A log holding a `deviceAsk` read by a fold that does not know the type gives the message and nothing else.
- **Two devices**, beside `records/task-on-another-device.test.ts`: the asking side writes the message and ask; the running side takes it once across two arrivals and a relaunch, and a crash between claim and turn leaves a cut-off turn its next launch settles, never a second run. Replies sort after the message with the running clock thirty seconds behind (the floor).
- **Answering.** Each refusal reason, from its own case; an ask for another device or already answered gets nothing; an attachment not yet arrived waits, then is taken once it arrives. With clocks skewed a minute and a half either way, a give-up and a take never both happen for the same ask. The same for each kind.
- **Asking.** The route with `runOn` writes the message, the settings and the ask in that order, runs no turn and calls no model; a message naming a place outside the workspace is refused with nothing written. The draft goes `sent` and settles on the other computer's turn end read from the records, and released on withdrawal.
- **Model.** The ask's model wins over an older setting that arrived first; a model this computer lacks is refused `no-model` before anything runs.
- **The computer's note.** The running computer's request carries its own disk, environment and folder notes and none of the asking computer's.

Then the app, one session across two real Macs sharing a synced workspace with the flag on both (the only setup: sign both into the same workspace folder), each case building on the last: send a reply to the other Mac and watch the message appear at once, then Waiting, then Running, then the reply below it; send a new chat with a model only the other Mac lists and check its reply names that model; Undo a send while the other Mac's app is quit; quit the other Mac's app, send, and wait past two minutes for the state line; last, quit the other Mac's app and use Run here before the give-up time, then stop a reply running on the other Mac from this one.

## Risks

- **The computer's note split** is the largest change: `newMessage` builds one message today, and both the request and `last-told.ts` read what it said. A note missed on the running side is context the agent silently lacks; one left on the asking side tells the agent about the wrong computer.
- **Clock order.** Without the id floor a reply can sort above its message; with it, a running computer whose clock is far ahead still sorts correctly but stamps the future.
- **Readers that assume the writer of the newest message runs the turn**: `openTurn`, the line for a chat moved between computers (`writtenOnFor`), the environment change note, drafts settled at launch, `leftRunning`. Each has to read the ask first; one missed shows the wrong computer or acts on a turn this computer is not running.
- **The double run** in the race above, and from Run here.
- **A stale `models.json`** offers a model the other computer has since lost; the `no-model` refusal covers it.
- **A second record writer** in the phone app, kept honest only by the shared fixture logs.

## Settled

- Not run by the give-up time: the message stays in the chat with Run here.
- Run here before then: at once after a refusal, from two minutes when the other computer is asleep or closed ([decision](../decisions/2026-12-19-run-here-accepts-a-rare-double-reply.md)).
- The phone moves onto the records.
- Stop on another computer is in this plan, as a kind of ask.
- The flag hides only the choices that send work elsewhere; every computer answers its own devices' asks, with no setting, until the feature ships outside developer mode as an opt-in.
- Built in two phases: steps 1, 2 and 5, then 3, 4, 6 and 7 after the composer wireframe is approved.
- A message naming a file only on this computer is refused before it is sent elsewhere.
- The rule lives in [`docs/principles/`](../principles/listings-for-state-asks-for-actions.md).
