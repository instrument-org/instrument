# Whether iCloud's key-value store tells a Mac of a phone's request sooner than the folder does

**Status:** closed 2026-12-30: usually 2 to 3 seconds sooner, no help when iCloud is slow, so the measurement was removed · **Last checked:** 2026-12-30

## What we were waiting to learn

A phone asks a computer to run a turn by writing the request into the chat's records in the synced iCloud Drive folder. For a while the iPhone app also set one small value in iCloud's key-value store beside each request, and the Mac logged when each of the two arrived (f240ab4936). The question was whether the value came first by enough to be worth waking the app with. The rule set beforehand: build on it if it was ahead by 3 seconds or more in most pairs and rarely missing, and otherwise take the measurement out.

## Result

28 requests on one Mac over six days, 23 of which arrived both ways while the app ran.

- **Usual case:** the value arrived about 1 second after the phone asked and the folder's copy usually 3.5 to 4.5 seconds after. The value was ahead by a median of 2.4 seconds over all 23, and by 3 seconds or more in 6.
- **Slow case:** in 5 of the 23 the value came after the folder's copy, by 5 to 60 seconds. They fell in two stretches of a few minutes in which the folder was slower than usual too. In the first, a second Mac on the same account got the same values in about 1 second, so the phone had sent them at once and the delay was in iCloud on the first Mac. In the second, both Macs got them late.
- **One way only:** 5. Three were asked before the app was first run with the measurement, one arrived by the folder alone in a slow stretch, and one arrived by the value alone, nearly two hours late.

It failed the rule. The most it could save is 2 to 3 seconds, and it saved nothing when iCloud was slow, which is when a person notices the wait.

Never tested: whether asking iCloud for the chat's folder as the value arrives brings the request down any sooner. The value only names the request, which still comes through the folder. Anyone picking this up again should try that first. f240ab4936 has the native watch, the entitlement and the log lines; the committed provisioning profile still grants the store.
