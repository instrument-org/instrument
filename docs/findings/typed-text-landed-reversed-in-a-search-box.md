# Typed text landed reversed in a search box

**Status:** open, seen once (a chat on 2026-12-10), checked 2026-12-16 across every chat on one Mac.

## What happened

An agent searching Gmail ran, in one shell call:

```bash
agent-browser click @e657; agent-browser type @e657 '{"Garcia" "Lindqvist"} {"Harbor" "Lantern"}'; agent-browser press Enter
```

The click was refused (`Element '@e657' is covered by <::before> at its click point`). The `type` went ahead, and the snapshot after it showed the search box holding the text back to front:

```text
- textbox "Ask Gmail" [ref=e657]: }"nretnaL" "robraH"{ }"tsiqvdniL" "aicraG"{
```

Enter then searched for the reversed string. The next call replaced the box's text with `keyboard inserttext`, which inserts in one piece, and that search came out right.

Every character arriving in reverse order means each one was inserted at the start of the field: the caret went back to position 0 after every keystroke. `type <ref>` focuses the element itself and then sends one key event per character, so a field that resets its selection on each input (or a focus that left the caret before the text) reverses the text. The click being refused may matter: focus came only from `type`'s own `focus()`, not from a click into the field.

## How often

Searched the records of 609 chats on one Mac: 22 used Gmail's search box, and every other value the snapshots show in it reads forwards. This is the only reversed one.

## What might resolve it

- Reproduce on Gmail with the search box covered, to see whether the refused click is the trigger.
- If it reproduces, the wrapper could send single-line `type <ref>` text through `fill`'s or `keyboard inserttext`'s one-piece insertion, the way `agent-browser-typed-text.ts` already does for text with line breaks, or check the field's value after typing and report a mismatch.
