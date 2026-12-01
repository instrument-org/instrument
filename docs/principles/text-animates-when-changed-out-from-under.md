# Text animates when it changes out from under the person

Words on screen move only when something other than the person changed them: an agent naming a chat, a step line reporting progress, a setting changed in System Settings or another app. The motion says "this just changed" about a change they didn't make. Text that changes because of what the person just did (switching tabs, navigating, picking a chat, typing a rename) shows its new words at once. They already know it changed, and motion there reads as the app fidgeting, worst in a corner they aren't looking at.

**Applies when:** adding an animation, roll, sweep or fade to text that changes in place: a title, a label, a status line. Ask what changes it. If the person's own act can change it, it doesn't animate on that change; where the same text also changes out from under them, animate only that case (`useTitleArrival` sweeps a title the app gave, never one the person typed or a header switching chats) or not at all.

**Not:**

- A rule for motion other than changing text. A row making way, a pin pressing in, a side growing in are judged on what they show, and many follow the person's own act.
- A reason to drop reduced-motion handling on what does animate.

**Sources:**

- A tab group row's title rolled up on every tab switch, since the title follows the group's current tab; the roll was removed and this rule written, 2026-12-01. `RollingText` (agent steps), `useTitleArrival` (app-given chat titles) and `StateArrival` (settings changed elsewhere) are the shapes it keeps.
