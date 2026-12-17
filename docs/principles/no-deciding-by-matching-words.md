# Never decide something by matching words

Code doesn't find out what a person, a model or a program meant by looking for English words in what it wrote. People write in any language and any wording, models word an answer as they like, and programs translate their messages or reword them in the next version. Each such check works for whoever wrote it and fails for someone else with no error to notice.

**Applies when:** a branch, a filter or a state turns on what some text says.

- What a person means is the agent's to say, in a field of the tool it calls. `offer_feedback` takes `userAsked` from the agent instead of looking for "report" or "feedback" in the person's message.
- What a model means is asked for in a shape code can read: a required field ([ask with a required choice](ask-with-a-required-choice.md)), or a mark on the part that counts. A suggested next message is a line the model starts with `>`, so its remarks in any language are left out without a list of what a remark sounds like.
- What a program did is its exit status, error code or machine-readable output. Where it has only prose, run it in English when it can be told to, and say in a comment whose text it is.

`studio/no-word-matching` (`apps/studio/oxlint-rules.ts`) reports a phrase or a list of words matched in a text. The places from before it are counted per file in each package's `.oxlintrc.json`, and a count can only fall.

**Not:** a ban on reading text. A format with a grammar (a date, a path, a log line this app wrote) is parsed. An error that a provider sends with no code is matched by its words, as the fallback after the codes. A match that only changes how something looks, and leaves it readable when it misses, can stay.

**Sources:**
- Matching the person's words to allow a feedback card, dropped for a field the agent fills, 2026-12-16.
- Suggested next messages read by a mark the model puts on them, and printers unreadable on a Mac set to another language, 2026-12-17.
