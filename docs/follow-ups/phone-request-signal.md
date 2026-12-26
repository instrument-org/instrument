# Whether iCloud's key-value store tells a Mac of a phone's request sooner than the folder does

**Status:** open · **Check after:** 2027-01-14, or once a release with the log lines has taken 20 requests from a phone · **Last checked:** never

## What we're waiting to learn

A phone asks a computer to run a turn by writing the request into the chat's records in the synced iCloud Drive folder. By the six requests that could be matched before this, the folder takes 4 to 21 seconds. Beside each request the iPhone app also sets one small value in iCloud's key-value store, `timing.<phone's device id>`, with the message's id and when it was asked. The question is whether that value reaches the Mac first, and by enough to be worth waking the app with.

Nothing acts on the value. `apps/studio/src/electron-main/lib/phone-request-timing.ts` logs its arrival and `packages/workspace/src/lib/chat/log-phone-request.ts` logs the same request as it is first read from the folder.

## The signal

Two lines in the main log for one request, the first of them the way that won:

- `Phone request <message id> by key-value store: asked <time>, arrived <time>, <n> ms`
- `Phone request <message id> by folder: asked <time>, arrived <time>, <n> ms`

`asked` is the phone's clock and `arrived` the Mac's, so each line's own `<n>` is off by how far the two clocks differ. The gap between the two arrivals is not.

This puts each request's lines together, in the order they were logged:

```bash
grep -ho "Phone request msg_.*" main.old.log main.log | sort -s -k3,3
```

And this prints one row per request that arrived both ways, with how many ms the store was ahead of the folder (negative where the folder won):

```bash
grep -h "Phone request msg_" main.old.log main.log | node -e '
const seen = new Map();
for (const line of require("node:fs").readFileSync(0, "utf8").split("\n")) {
  const [, id, way, at] = /request (\S+) by (folder|key-value store): .* arrived (\S+),/.exec(line) ?? [];
  if (id) seen.set(id, { [way]: Date.parse(at), ...seen.get(id) });
}
for (const [id, { folder, "key-value store": store }] of seen)
  if (folder && store) console.log(id, folder - store);
'
```

`Phone requests by key-value store: listening, <n> already there` is logged once per launch, as the store is opened. What can be missing:

- **No `listening` line:** no phone has used the workspace, or the build is not signed for the store (a development run, a preview, anything before the release that carries this).
- **`listening` and only folder lines:** the store reached the Mac not at all, or a later request replaced the value before it did, since a phone has one key. The Mac may also not be signed in to iCloud, or to another account than the phone.
- **Only key-value store lines:** the request was for another of the person's computers, or it was read from the folder too late to be answered.

Leave out a pair asked before the launch it was logged in, or while the Mac slept: both lines then time the launch or the wake.

## Where to look

`main.log` and `main.old.log` on a Mac that runs a signed release, is signed in to the same iCloud account as the phone, and is the computer the phone sends to.

## What each answer means

- **The store is ahead by 3 seconds or more in most pairs, and rarely missing:** worth building on. The value would name the chat to look for, and the app would ask iCloud to bring that chat's folder down at once.
- **About the same, behind, or often missing:** take the measurement out: both log lines, `watchKeyValueStore` with its native half, the entitlement, and the iPhone app's `KeyValueTiming`.

## Result

None yet.
