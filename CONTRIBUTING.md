# Contributing to Instrument

Feedback from people running Instrument on their own machines is the most useful thing we get. Thank you for taking the time.

## Where things go

Everything starts as a discussion. The issue tracker is not the front door.

| You want to                            | Go here                                                                                                                            |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Report something broken                | [Issue Triage discussion](https://github.com/instrument-org/instrument/discussions/new?category=issue-triage)                      |
| Ask for a feature, or float an idea    | [Feature Requests, Ideas discussion](https://github.com/instrument-org/instrument/discussions/new?category=feature-requests-ideas) |
| Ask a question, or get help with setup | [Q&A discussion](https://github.com/instrument-org/instrument/discussions/new?category=q-a)                                        |
| Report a security vulnerability        | Email `security@instrument.work`. Please do not file in public. See [SECURITY.md](.github/SECURITY.md).                            |

**Pay attention to the category.** Only Issue Triage asks for the version, platform, and model details a bug report needs. A bug filed under Q&A or Feature Requests means we have to come back and ask for all of it by hand, which is slower for you than filling the form was.

## Issues are the accepted backlog

The [issue tracker](https://github.com/instrument-org/instrument/issues) holds work we have decided to do. It is not where reports arrive.

A discussion that reaches a clear, well-understood, actionable conclusion gets promoted to an issue. Everything still being figured out stays a discussion, where it can gather replies and upvotes without cluttering the list of what is ready to be worked on. The point of the split is that every open issue is genuinely ready for someone to pick up.

Issue creation is restricted to the team, which is why the New Issue button offers you links rather than a form. The tracker itself stays public and readable, so you can always see what has been accepted and what is being worked on.

## Filing a good bug

The Issue Triage template asks for what we need, but two fields decide whether a report can be acted on the same day or sits waiting:

- **Your platform, precisely.** A surprising share of what we fix is specific to one operating system, and on Linux often to one desktop environment. Distribution, version, and desktop environment all matter.
- **Which model was running.** Instrument routes to different providers, and Auto may not pick what you assume. The model picker sits next to the send button, and its current selection is often the explanation for behavior that looks like an app bug.

Search before you open anything. If you find your problem already reported, add a reaction rather than a comment, so everyone subscribed to the thread is not emailed.

Paste error text rather than screenshotting it, so it turns up in search later. Strip API keys before you post.

## Pull requests

Instrument is built by a small team, and reviewing a pull request often takes us longer than writing the change would. The pull requests we want come from people who use Instrument regularly and are fixing a specific bug they ran into themselves.

- **Fix one bug per pull request.** Tell us how you ran into it, how you checked the fix, and what you saw. Passing tests are not enough on their own.
- **Please don't send features, redesigns, or refactors.** Start a discussion instead.
- **Please don't send bugs found by pointing an agent at the code.** If it never affected you, we would rather spend the time on something that did.

We may close a pull request that doesn't fit, even a good one.

Development setup is in the [README](README.md); prerequisites are in [.agents/setup.md](.agents/setup.md) and environment variables in [.agents/env.md](.agents/env.md).

Before you push:

```bash
pnpm check-and-test:ci
```

Commit messages in this repository are `scope: description`, where the scope is the package or feature touched (`studio`, `workspace`, `dx`, and so on), lowercase and imperative.

## Understanding your code

Use whatever tools you like, including AI, to write your contribution. What we ask is that you understand the change you are proposing well enough to explain what it does and how it interacts with the rest of the system. We cannot review work that its author cannot discuss.
