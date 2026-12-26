# What the sidebar's question tells us

**Status:** open · **Check after:** 2027-01-25, once a release with the question has been out for a few weeks · **Last checked:** never

## What we're waiting to learn

The app asks how someone would feel if they could no longer use it, on their third day of use ([the feedback question](../architecture/feedback-question.md)). We want the share who answer "Very disappointed", what they would miss, and whether the third day is late enough for an opinion and early enough to reach most people who stay.

## The signal

`reports.report.received` events with `surface` = `sidebar-question`, counted by `answer`:

- `very-disappointed`, `somewhat-disappointed`, `not-disappointed`: the question itself.
- `chats`, `browser`, `files`, `apps`, `something-else`: what someone very disappointed would miss.
- `better`: a note from someone who answered otherwise.

## Where to look

PostHog, leaving out the team's own accounts, and the notes themselves in the reports viewer. The app doesn't report that the card was shown, so there is no rate of people who answered; compare the count with the copies in use that are past their third day.

## What each answer means

- **Fewer than about 40 answers:** too few for a share. Read the notes and check again later.
- **40% or more very disappointed:** the usual sign that a product has found the people it is for. What they would miss is what to protect.
- **Well under that:** the notes from the other two answers are the list to work from.
- **Hardly any answers against the copies in use:** the card is being closed or comes too late. Look at the day it is asked on before the wording.
