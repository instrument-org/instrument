# Claude returns text written before a tool call as a summary

**Status:** contained for question cards; a longer message before any other call is still shown as a summary. Checked 2026-12-28.

On newer Claude models (seen on Sonnet 5.5, Opus 5.5 and Opus 5.6), the API returns text between tool calls that is longer than a sentence or two as a `thinking` block. Its readable text is Anthropic's summary, and the original is only in the encrypted signature, which goes back to Claude on the next request. So the agent believes the user read a table, draft or command they never saw. No request setting returns the original ([progress updates](https://platform.claude.com/docs/en/build-with-claude/thinking/progress-updates)). A call's input and a reply's last message arrive whole.

**What was seen.** In one computer's saved chats, the lead-in to a `choose` card was a summary on 5 of 6 cards from Opus 5.6, 4 of 7 from Sonnet 5.5 and 1 of 4 from Opus 5.5. One card asked the user to approve a command that only the lead-in had shown.

**What the app does.**

- `send_to_user` shows a message word for word. The request streaming the call saves its `message` as a text part of the reply whose `sentBy` names the call (`saveSentText` in `llm-request.ts`), so copying, search and older builds read it as the reply's words. The model is sent the call alone, and a folded turn keeps the message in view.
- `choose` refuses a card whose lead-in was a summary, once a turn, and asks for the message to be sent whole first (`unread-lead-in.ts`). The Claude account's provider marks a summary by the `narration` kind in its signature, which Anthropic does not document.

**What is left.**

- An Anthropic API key's requests don't ask for `thinking.display`, whose default leaves the block empty, so by the documentation a longer lead-in is not shown at all there. `choose` cannot tell either, since nothing marks the block. Not measured.
- A permission or sign-in card is not refused for a summarized lead-in.
