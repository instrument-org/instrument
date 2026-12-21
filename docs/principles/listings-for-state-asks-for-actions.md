# Listings for state, asks for actions

Devices share a workspace only through a synced folder, which delivers files late, out of order, twice, or as conflict copies, and offers no lock. So what one device tells the others comes in two shapes and no third:

- **State is a listing.** A file with one writer, the device it describes, rewritten whole, newest copy winning, read when someone needs it. Nothing happens because it arrived. `device.json`, `status.json` and a computer's model list are listings.
- **An action is an ask.** A line in an append-only record naming the one device allowed to carry it out. Only that device answers, taken or refused, in a file only it writes, before it acts, and every device that folds the same files agrees on the answer. A permission card's `ask` and `answer` and a request to another computer are asks.

A file appearing, changing or disappearing is never itself the instruction, since when and in what order a sync engine delivers it decides nothing anyone chose. Silence is never a refusal: an ask with no answer yet may still be taken, so a device waiting on one says the other device hasn't answered, and gives the person a way to act anyway when that is worth the chance of it happening twice.

Locks and leases over the synced folder are no substitute: no tool found that races claims through a plain synced folder works, and Joplin, which tried, turned its sync-folder locks off. What works is naming the one device that acts, or making the action harmless to repeat.

**Applies when:** one device's choice should make another device do something (run a turn or a task, stop one, delete or move something), or a device publishes facts about itself for others to read.

**Not:** a licence to move an action to another device on its own: which computer runs something is the person's choice, made visible. Not a reason to route state through asks either: a listing nobody acts on needs no answer.

**Sources:**
- [Acting on another device through file sync](../findings/acting-on-another-device-through-file-sync.md) (prior art, 2026-12-17).
- [Sends to other computers as chat records](../plans/sends-to-other-computers-as-chat-records.md), approved 2026-12-19.
- [Run here accepts a rare double reply](../decisions/2026-12-19-run-here-accepts-a-rare-double-reply.md) (2026-12-19).
