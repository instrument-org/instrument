# Phone notices

How a computer tells the person's iPhone that a chat is done or waits on them, with the phone's app closed: through the person's own iCloud, with no server and no Instrument account in between.

## The path

1. A chat comes to rest, or one of its tasks puts up a card, and [`agent-completion-notifications.ts`](../../apps/studio/src/electron-main/lib/agent-completion-notifications.ts) works out what the computer's own notification says. `phoneNotice` picks what the phone is told: the line of a card the chat waits on, or its reply.
2. [`phone-notices.ts`](../../apps/studio/src/electron-main/lib/phone-notices.ts) decides whether to tell the phone, and saves a `Notice` record through the Mac bridge's `saveNotice` ([`cloudkit/notice.m`](../../apps/studio/native/mac-helper/cloudkit/notice.m)) to the person's private CloudKit database, in the container `iCloud.com.oldhabit.instrument`.
3. The iPhone app has a CloudKit subscription to `Notice` with a visible alert, so Apple's servers push it and iOS shows it. A tap opens the chat.

A notice is only a notification. The chat's records reach the phone through the Instrument folder as ever, and nothing reads a notice back, so one lost or late costs nothing but the alert.

## When the phone is told

Only once a phone uses the workspace, and then when the person sent the turn from another device, or is away from this computer: no key or pointer for two minutes, or the screen locked. At the computer, its own notification is enough. Its notification setting has no say over the phone, which has its own in iOS.

## What is kept

Each computer writes over its oldest of 50 records, so replies don't pile up in iCloud and nothing has to be deleted. The words are as readable as the chats in the person's iCloud Drive, and never reach Instrument.

## Signing and the record type

- **Production only.** An app signed with Developer ID reaches CloudKit's Production environment alone, so the iPhone app's development build is set to it too.
- **A build not signed for the container** (a development run, a preview) answers `unavailable` before CloudKit is loaded, since CloudKit ends a process that asks for a container it has no entitlement for.
- **The record type** is [`cloudkit/schema.ckdb`](../../apps/studio/native/mac-helper/cloudkit/schema.ckdb). `xcrun cktool import-schema` puts it in Development; Production takes it only from Deploy Schema Changes in the CloudKit Console, where a type or field can be added and never removed.
- **The subscription deploys the same way.** Production refuses a kind of subscription it has not been given ("attempting to create a subscription in a production container"). A change to what the iPhone app subscribes to, its alert included, is saved once in Development, then deployed.
