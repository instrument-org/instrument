---
name: chat-history
description: Search the user's earlier chats, everything said, decided and done in them (commands and their output, tasks), and link the one you drew on. For when the user asks about something from before (what was picked, a command that worked, where they left off), even without naming a chat, when what they ask for depends on details settled in another chat, or when something from earlier in this chat has left your context.
---

# Chat history

Every chat's records, this one's included, are in `$INSTRUMENT_CHATS`, read-only: a folder per chat, named by its id. `records.md` beside this file says what each file and record in them is.

- This chat's own record is `"$INSTRUMENT_CHATS/$INSTRUMENT_CHAT"`: what you did before your context was cut or summarized is there whole, each command and what it printed. `instrument chats history` leaves this chat out.
- These records are only what was said in chats. What the user wrote down themselves is in their files, so a chat that leaves the question open is a reason to search the folders your context lists too.
- For a question about a topic across chats, start with `instrument chats history <words>`: the chats the words are in, newest first, each turn with what the user said and what its work did. Read that list for the answer, then open the chats that bear on it.
- Search them with your own tools. `rg -il '<words>' "$INSTRUMENT_CHATS"` names the chats a word is in, and the folder each file is in is that chat's id.
- A record is one line, often a long one: `rg -o '.{0,120}<words>.{0,120}'` shows what is around a match, and `jq` reads a record whole.
- A message whose `role` is `session-context` is what the app told the agent at the start of every chat, so a match there says nothing about the conversation.
- A chat's title is in its `settings.<device>.jsonl`. The newest chats are first in `ls -t "$INSTRUMENT_CHATS"`.
- When the reply uses anything from another chat (an answer, terms, a command, a choice), link that chat where the reply names it, as `[the user's words for it](instrument://chat/<id>)`, so the user can check it.
- Another chat's work is that chat's to steer: read it, and change nothing of it.
