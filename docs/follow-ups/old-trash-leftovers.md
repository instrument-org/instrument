# When the code that settles the old Trash's leftovers can go

**Status:** open · **Check after:** 2027-02-15 · **Last checked:** never

## What we're waiting to learn

3.1.18, 3.2.0-alpha.4 and every build before them deleted a chat by moving its records to the system Trash, and could leave work half done in the machine folder: `trashed/`, `trashed-from-folder/` and put-back asides. Later builds write none of them, and still settle them at every start ([`chats-delete-by-a-mark.md`](../plans/chats-delete-by-a-mark.md#migration)). That code can go once nobody updates from a build that wrote them.

## The signal

The app version in the daily check-ins. No check-in from 3.1.18, 3.2.0-alpha.4 or anything earlier for 30 days in a row means the leftovers are gone too, since the copier drops what it kept of a trashed chat after 30 days.

## Where to look

The daily check-ins by app version, counted per version per day. A copy with check-ins turned off is not in them, so a few such copies can be left whatever they say.

## What each answer means

- **None from those builds for 30 days:** remove what "Removed with it" in the plan lists as still here, `TRASHED_KEPT_MS` and `TRASHING_MS` in `copier.ts`, `dropUnfinishedTrashNotes`, the simulation's `chat-trash.ts` and `known-trash-races.ts`, and mark the plan done. `removed/` stays: it is also where a chat goes that a person takes out of the folder by hand.
- **Some still:** look again a month later.

## Result

Not checked yet.
