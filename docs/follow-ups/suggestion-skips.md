# Why finished replies show no suggestions

**Status:** open · **Check after:** 2026-12-30 · **Last checked:** never

## What we're waiting to learn

About a third of the chat replies that finish normally get no suggested next messages, at the same rate on every account. On the computer this was first noticed on, the activity store showed suggestion requests for 28 of 44 finished ChatGPT replies in a day and 4 of 9 Claude account ones. Once asked, models answer with lines most of the time (about 4 in 5 requests). So most of the missing suggestions are requests never sent, not ones the model declined, and nothing said which rule skipped them. `next-message.ts` now logs one `[next-message] <chat> shows no suggestions: <reason>` line for each.

## The signal

Count the reasons over a week of ordinary use: `rg -o '\[next-message\] \S+ shows no suggestions: .*' main.log | sed 's/.*: //' | sort | uniq -c`, next to the count of finished replies in the same days.

Separately, suggestions on a Claude model served through Anthropic's API (Instrument's own included) now ask at the turn's effort, since a changed effort drops the cached messages. Check that they read the turn's cache: `select count(*), sum(cache_read_tokens < 0.5 * input_tokens) from activity where purpose = 'next-message' and connection_type = 'instrument' and model_served like 'anthropic/%'`, on requests since that change. Before it, 11 of 27 read only the 31.6K-token system prompt and tools.

## Where to look

The app's `main.log` on a computer used daily, and the `activity` table in the machine folder's `workspace.db` (`purpose = 'next-message'`) for the requests that were sent.

## What each answer means

- **Mostly "no window shows the chat, and no phone does":** working as meant; the person was elsewhere when the reply finished, and no phone has used the workspace. Consider asking when the chat is next shown instead of at the settle, if that is often right after.
- **Mostly "a card or question waits on the person":** check that those cards really are open; a card left open in the records would block suggestions for good.
- **Mostly "the model answered NONE":** the instruction declines too often; loosen it with an eval case beside it.
- **Mostly "every line the model wrote was left out":** the filters in `next-message.ts` reject lines people would want.
- **Mostly "a later turn overtook them":** the request is too slow for how quickly people reply.
