# Whether agents use the list to answer where it helps, and only there

**Status:** open · **Check after:** 2027-01-27, or once a build with it has been in use for two weeks · **Last checked:** never

## What we're waiting to learn

A reply can end with a `decide` fence: a list the person unticks, writes notes on and answers with one button ([reply-language.md](../architecture/reply-language.md)). It shipped to be tried in real chats, and to be taken out if it is used in odd ways. In evals (`line-by-line.ts`) Haiku 5.5 never wrote one where a `choose` card, a plain list or just doing the work was right, wrote it every time for subscriptions to cancel, and mostly asked in prose in the other three cases where it belongs. Real chats have longer lists, larger models and messier asks.

## The signal

In a workspace's chat records:

- **How often it is written:** assistant text parts with a line opening a `decide` fence, against the number of chats with replies in the same weeks.
- **How it is answered:** user messages with a `data-listAnswer` part, against lists whose next message has none (typed instead) and lists with no message after them.
- **What people changed:** lines whose `checked` differs from the fence, and lines with a `note`. A list always sent as suggested was a yes or no.
- **Where it is wrong:** a list asking leave for what the person had already told the agent to do, one of steps the person does, one with fewer than five lines, or one where only one line can be picked.

## Where to look

A primary Mac's workspace records under `.instrument/chats/`, read-only. Problem reports that name a list, a checklist or a button in a reply. Eval results for the `errand-` cases.

## What each answer means

- **Answered with its button, with lines changed or notes written, and rarely wrong:** close it; the list stays.
- **Wrong or asking for leave already given in more than one in ten:** tighten its guide in `reply-block-guides.ts` and score the `errand-` cases again.
- **Mostly typed past, or always sent as suggested:** take its guide out of `system-prompt.ts` and the sentence out of `choose`'s description, by reverting the commit that tells the agent about it. The renderer and the `listAnswer` part stay, since chats on disk have both.
- **Hardly written at all:** the guide costs every request more than it returns, so take it out the same way.

## Result

Not checked yet.
