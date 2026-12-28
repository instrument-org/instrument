# An agent starts and schedules other chats when the person asks

**Context.** A chat could schedule only itself, and it has one schedule. A person who asked for several jobs at different times got one of them, and the agent had no command to make a chat for the others. Work the person wanted as its own chat was a card whose Send they had to press.

**Decision.**

- `instrument chats new` starts a chat with a title, a brief and optionally a schedule, and `instrument chats schedule <chat>` reads and changes any chat's schedule. Both are the chat's alone: a task reports what should be started.
- The number of chats is not limited, only their rate: 30 in 5 minutes across the app.
- A chat another chat started starts none of its own until the person sends something in it. The rate alone would let chats that start chats go on all night, each on the person's own plan.
- The new chat runs on the starting chat's model, in its project unless told otherwise. It gets none of the folders allowed in the starting chat, since a grant is an answer the person gave for one chat.
- Its opening message is marked as Instrument's, for the person ("Started from") and for the model, so nobody reads it as the person's own words or as their consent.
- Undo archives the chat, which stops its runs and loses nothing said in it since.
- What each run does is stored with the schedule and given to every run.

**Rejected.**

- Several schedules on one chat: a chat is its run history, and jobs that share one mix their history and collide at the same run time.
- Only a card for each new chat, sent by the person: three jobs are three cards to press after the person has already asked.

**Limits.** A scheduled run that needs a folder outside what every chat reaches stops at a permission card until the person answers. What one chat may tell another is in [a chat messages another chat only where the person can see it work](2026-12-28-chats-message-chats-the-person-can-see.md).
