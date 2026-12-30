# Principles

The standing rules that keep producing decisions: what the product is for, how the agent should be steered, how the code should break and bend. A decision in [`../decisions/`](../decisions/README.md) records one choice on one date; a principle is the rule behind many of them, written down so an agent can apply it instead of asking again.

Before raising a product or design question, check here. If a principle answers it, cite it and go. If a case seems to break a principle, say so rather than quietly working around it; that is how a principle gets corrected.

## Shape

One Markdown file per principle, named for the rule (`short-slug.md`), no date.

- **Title:** the rule as a sentence.
- **Body:** what it asks for and why, in a few sentences. The why is what lets a reader apply it to a case nobody wrote down.
- **Applies when** and **Not:** where it reaches, and what it does not license. A principle without limits gets stretched.
- **Sources:** the decisions, architecture docs and commits it was drawn from, and the date each verdict was given.

Principles are edited in place, like architecture: when one is refined, fix the sentence and add the source that refined it. When one is dropped, delete it and say why in the commit. Leave out anything tied to one machine, person, or moment, as everywhere in `docs/`.

## Index

| Principle | In short |
| --- | --- |
| [One mechanism, not per-case fixes](one-mechanism-not-per-case-fixes.md) | Shared abstractions and shared controls over bespoke handling |
| [Give the agent the truth, not clever affordances](give-the-agent-the-truth.md) | Real paths, real records, raw formats over helpers |
| [Built for regular people](built-for-regular-people.md) | The person works above the technical details |
| [Permissions are folders and apps](permissions-are-folders-and-apps.md) | Two kinds of grant, nothing finer, and never Full Disk Access |
| [Describe the world, don't ban the behavior](describe-the-world-not-ban-the-behavior.md) | Steer the agent with what is true, not with prohibitions |
| [The agent words its own replies](the-agent-words-its-own-replies.md) | Give it the facts; never a length, a tone or a sentence to say, unless a place on screen sets the limit |
| [Give the agent a knob, not a proxy](give-the-agent-a-knob.md) | One plain default plus an agent-facing control |
| [Let the agent set what one click undoes](let-the-agent-set-what-one-click-undoes.md) | A tab's sound, zoom and ad blocking are the agent's to set, and the person's own choice wins |
| [Ask the agent with a required choice, not an optional flag](ask-with-a-required-choice.md) | Agents skip optional parameters; require the choice and name its outcomes |
| [Never decide something by matching words](no-deciding-by-matching-words.md) | Meaning comes from a field the model fills or a program's codes, not English phrases |
| [Load-bearing behavior lives in the harness](load-bearing-behavior-lives-in-the-harness.md) | Fix what the product depends on in code, not in the prompt |
| [Decision models are sugar, never the hinge](decision-models-are-sugar.md) | Judgment a feature needs comes from the chat's own model |
| [The agent's context only grows forward](context-only-grows-forward.md) | Append what changed, never rewrite what the agent was told |
| [Trust the person and their agent; defend real threats](trust-the-person-and-their-agent.md) | Protect what matters, not vectors that only exist in theory |
| [A shortened date shows the whole one on hover](a-shortened-date-shows-the-whole-one-on-hover.md) | Short dates in rows, the full date and time in a native `title` |
| [One tooltip at a time, and only when it adds something](one-tooltip-at-a-time.md) | Icon controls get the app's tooltip, rows a native `title` only for an unseen fact, marks none |
| [Tabs behave like a browser's](tabs-behave-like-a-browser.md) | Take Chromium's rule for tabs, groups and the address field before inventing one |
| [A scroller fades out at an edge with more past it](scroll-edges-fade.md) | `scroll-fade-y`/`-x` on every scroller, or `scroll-fade-none` for a hard edge |
| [A field's corner follows its height](fields-round-by-height.md) | Form fields 12px at 36px, 8px at 32px, 6px at 28px and under, through `Input`'s `size` |
| [Dialogs answer to keys, and show them](dialogs-answer-to-keys.md) | Return presses the default and Esc cancels from anywhere, each button showing its key |
| [Listings for state, asks for actions](listings-for-state-asks-for-actions.md) | Across devices, state is a file one device rewrites; an action is an ask the named device answers |
| [Undo what can come back, ask before what can't](undo-what-can-come-back.md) | Removing what the app can put back happens at once with Undo; what it can't asks first |
| [Text animates when it changes out from under the person](text-animates-when-changed-out-from-under.md) | Agent or outside changes may animate; text the person's own act changed just updates |
