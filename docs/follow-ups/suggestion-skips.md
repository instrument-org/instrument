# Why finished replies show no suggestions

**Status:** open · **Check after:** a week of daily use on a build that suggests for every chat once a phone uses the workspace · **Last checked:** 2026-12-23

## What we're waiting to learn

About a third of the chat replies that finish normally get no suggested next messages, at the same rate on every account. On the computer this was first noticed on, the activity store showed suggestion requests for 28 of 44 finished ChatGPT replies in a day and 4 of 9 Claude account ones. Once asked, models answer with lines most of the time (about 4 in 5 requests). So most of the missing suggestions are requests never sent, not ones the model declined, and nothing said which rule skipped them. `next-message.ts` now logs one `[next-message] <chat> shows no suggestions: <reason>` line for each.

A first count, of a week on one computer used daily, answered which rule: of 68 finished turns with no suggestions, 45 were chats no window showed, 9 had a card or question waiting, 6 were answered NONE, 4 had failed, 3 were stopped and 1 was overtaken, beside 42 requests sent. Chats no window shows are now asked for once a phone uses the workspace, so what is left to learn is whether that reason goes away there, and whether the cards behind the 9 were really open.

## The signal

Count the reasons over a week of ordinary use: `rg -o '\[next-message\] \S+ shows no suggestions: .*' main.log | sed 's/.*: //' | sort | uniq -c`, next to the count of finished replies in the same days.

Separately, suggestions on a Claude model served through Anthropic's API (Instrument's own included) now ask at the turn's effort, since a changed effort drops the cached messages. Check that they read the turn's cache: `select count(*), sum(cache_read_tokens < 0.5 * input_tokens) from activity where purpose = 'next-message' and connection_type = 'instrument' and model_served like 'anthropic/%'`, on requests since that change. Before it, 11 of 27 read only the 31.6K-token system prompt and tools. In the first count none of 53 requests on any connection read less than half its input from the cache, but only 2 of them went to a Claude model through Anthropic's API.

## Where to look

The app's `main.log` on a computer used daily, and the `activity` table in the machine folder's `workspace.db` (`purpose = 'next-message'`) for the requests that were sent.

## What each answer means

- **Mostly "no window shows the chat, and no phone does":** working as meant where no phone uses the workspace, and a bug where one does; the person was elsewhere when the reply finished. Consider asking when the chat is next shown instead of at the settle, if that is often right after.
- **Mostly "a card or question waits on the person":** check that those cards really are open; a card left open in the records would block suggestions for good.
- **Mostly "the model answered NONE":** the instruction declines too often; loosen it with an eval case beside it.
- **Mostly "the model's answer had no suggestion to keep":** the model leaves the `>` mark off its lines, or the filters in `next-message.ts` reject lines people would want.
- **Mostly "a later turn overtook them":** the request is too slow for how quickly people reply.
