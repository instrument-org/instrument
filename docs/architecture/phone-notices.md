# Phone notices

How a computer tells the person that a chat is done or waits on them when they are not at it: on the computer they are using, or on their iPhone with its app closed, through the person's own iCloud, with no server and no Instrument account in between.

## The path

1. A chat comes to rest (a task it asked another computer to run counts as its work while that computer is awake), or one of its tasks puts up a card, and [`agent-completion-notifications.ts`](../../apps/studio/src/electron-main/lib/agent-completion-notifications.ts) picks what the phone is told (`phoneNotice`): the line of a card the chat waits on, or its reply, under the question the reply asks where it waits on an answer. A card is told of once. A turn the phone started or asked for that a crash of the workspace's host process cut off is told of too, in the words this computer's own notification of one uses (`tellPhoneCutOff`). A task run for a chat on another computer says nothing of the chat here: that computer wakes the chat with what the task found, and tells the phone once the chat is done.
2. [`phone-notices.ts`](../../apps/studio/src/electron-main/lib/phone-notices.ts) decides when, and saves a `Notice` record through the Mac bridge's `saveNotice` ([`cloudkit/notice.m`](../../apps/studio/native/mac-helper/cloudkit/notice.m)) to the person's private CloudKit database, in the container `iCloud.com.oldhabit.instrument`.
3. The iPhone app has a CloudKit subscription to `Notice` with a visible alert, so Apple's servers push it and iOS shows it. A tap opens the chat. The person chooses in the phone's Settings between every notice, only those that need them (by the record's `kind`), and none; the choice is which subscription exists, so it covers every device on their iCloud account.

A notice is only a notification. The chat's records reach the phone through the Instrument folder as ever, and nothing reads a notice back, so one lost costs nothing but the alert.

## On another computer

A computer whose `status.json` says `showsNotices` shows what the others' chats tell the person. The computer a chat ran on adds the notice to its own `.instrument/devices/<device>/notices.json` ([`device-notices-file.ts`](../../packages/workspace/src/lib/records/device-notices-file.ts)), and the one in use hears the file change (`devices.notices`) and shows the notice as it would a chat of its own, under its own notification setting (`isNoticeForHere`). iCloud carries the file, so it can come up to about a minute later. A notice is shown for ten minutes after it is written and then taken out of the file, since it repeats a chat's words outside the chat's records. A build that doesn't say `showsNotices` shows nothing, so the phone is told as if that computer were not in use.

## When the phone is told

Only once another device uses the workspace; until then nothing is held or saved. `phoneNoticeStep` then answers send, elsewhere, hold or drop, from what is known at that moment, and is asked again every 15 seconds while anything is held:

- **Sent from the phone:** told at once, wherever they are at a computer, unless a phone or iPad is open (below).
- **At this computer:** held, since its own notification told them. It counts as in use while it is unlocked with a key or the pointer moved in the last two minutes.
- **At another:** shown there, once, and held from the phone. A computer says it is in use in `inUse` in its `status.json`, which can be a minute behind.
- **On a phone or an iPad:** held while the app is open in front of them on one and another of theirs could be told, since Apple sends a notice to all of them. Each says so in its own `in-use.json` ([`in-use-file.ts`](../../packages/workspace/src/lib/records/in-use-file.ts)): as the app comes to the front, every minute it stays there, and as it leaves. That took 4 to 21 seconds to reach a computer in six measured requests, so a notice can still get through just after the app is opened. A file that says so and is over three minutes old no longer counts. With only one phone nothing is held, since the app shows no notification while it is open.
- **Away from all of them:** sent, or held where the workspace has no phone.
- **Seen:** dropped. The chat stayed unread and no longer is, on whichever device, or it lost its mark within a second, since it was on screen, and the computer was used after it finished.
- **Cut off by a crash:** told as a chat that needs them (`needs-you`), since its reply waits on the person sending again. Nothing marks such a chat unread, so the notice stands until the chat goes on.
- **Can't be read:** held, and a sent notice left up, until a look can read the chat, as when the workspace's host process ends in the middle of one ([workspace-host.md](workspace-host.md#restart)).
- **Old:** a finished chat is news to the phone for twelve minutes, ten in which they may leave the computer that told them and the two it takes to count as away, and is dropped after that: its unread mark says it from then on, and a notification an hour late reads as something that just happened. A question waits until it is answered or read.

A scheduled run says whether it has news (`hasNews`, [scheduled-chats.md](scheduled-chats.md#what-the-person-sees)). News goes to the phone under the kind of a chat that needs them, so it comes through where the phone is told only of those, and is not gathered with others. A run with none never goes to the phone, and takes the place of nothing held; another computer is given it, for its own setting to say.

Finished chats within a minute of one another become one more notice ("3 more chats finished"); a question never waits for others. What is held is in memory alone, so a quit lets it go.

Once a sent notice's chat is read or its question answered, the computer deletes the record, and a second, silent subscription has the phone take the notification down. iOS limits how often it wakes an app for one, and never does after the person force-quits it, so the phone also clears what it can as it comes to the front.

## What is kept

Each computer writes over its oldest of 50 records, so replies don't pile up in iCloud. The words are as readable as the chats in the person's iCloud Drive, and never reach Instrument.

## Signing and the record type

- **Production only.** An app signed with Developer ID reaches CloudKit's Production environment alone, so the iPhone app's development build is set to it too.
- **A build not signed for the container** (a development run, a preview) answers `unavailable` before CloudKit is loaded, since CloudKit ends a process that asks for a container it has no entitlement for.
- **The record type** is [`cloudkit/schema.ckdb`](../../apps/studio/native/mac-helper/cloudkit/schema.ckdb). `xcrun cktool import-schema` puts it in Development; Production takes it only from Deploy Schema Changes in the CloudKit Console, where a type or field can be added and never removed.
- **The subscription deploys the same way.** Production refuses a kind of subscription it has not been given ("attempting to create a subscription in a production container"). A change to what the iPhone app subscribes to, its alert included, is saved once in Development, then deployed.
