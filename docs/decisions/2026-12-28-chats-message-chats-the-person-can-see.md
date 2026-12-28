# A chat messages another chat only where the person can see it work

**Context.** One chat could read another's records and not tell it anything. When work in one chat changed what another needed, the person carried the words across. [Tasks report to their chat, not to each other](2026-09-29-tasks-report-to-their-chat-not-to-each-other.md) left this for a use case, and expected the person to accept, hold or refuse each message.

**Decision.** `instrument chats send <chat>` puts a message in another chat, and that chat's agent acts on it.

- A chat takes a message while it is working on this computer or has a tab in any tab group here, the groups no window shows included. The sidebar shows such a chat at work, then unread. Any other chat is refused, since a message would start it where nobody is looking.
- Openness is asked of the windows at every send, never taken from an earlier list. Each reason has a refusal of its own: closed, no window open, the window did not answer, working on another computer, too many messages. The agent repeats what it reads to the person, so a window that did not answer is never called a closed chat.
- A refusal says what to do next: read the chat's records and do the work here or, where the person asked for that chat itself to be told, open it beside this one and send again, or link it.
- The sending agent chooses whether the message waits for the other chat's next step or stops the step it is on (`--now`), as with a task.
- The message carries the chat it came from, for the person ("From" and the chat's title) and for the model. It never counts as the person's words or their consent.
- A chat that has taken 20 messages from other chats in a day, with the person writing in neither it nor the chat it is sending to, sends no more until they do. Every chat in a loop takes a message a round, so this ends any loop, of two chats or a ring, at any speed, and never holds a chat that only sends. A chat also takes at most 30 messages in 5 minutes, the cap a task has, which only bounds a burst.
- The message runs on the receiving chat's own model, or the default where none was ever chosen in it.

**Rejected.**

- Asking the person to approve each message: they see it in both chats, and what it leads to is still asked for where it needs asking.
- Waking a closed chat: work would go on out of the person's sight.
- Opening a closed chat for every message to it: a tab nobody asked for, where reading its records usually answers the need.

**Limits.** A chat open or working on another computer can't be messaged from this one. Nothing tells the sender when the other chat finishes; an answer comes only if the other chat sends one.
