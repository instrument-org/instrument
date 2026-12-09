# Whether a site guide shown whole keeps agents out of Amazon's search box

**Status:** open · **Check after:** 2026-12-23, or after five real Amazon chats on a build that shows the guide whole · **Last checked:** never

## What we're waiting to learn

An `agent-browser` result on a site the app ships a guide for ends with the guide itself when its text after the frontmatter is at most 2,048 characters, and with a line naming its `SKILL.md` otherwise (`siteGuideNoteFor` in `packages/workspace/src/lib/site-guides.ts`). Amazon's guide is the only one and is short, so it is shown whole.

Before this, every guide was a line naming its path. In five real Amazon sessions on gpt-6.2-sol (2026-12-06 and 2026-12-07), the line reached the agent in every one, and two typed into Amazon's search box before reading the guide, which says not to; both hit Amazon's checkpoint on the next page load. The one session that read it first ran about 35 page loads by address with no checkpoint. So the question is whether agents that are shown the guide follow it from their first command on the site.

## The signal

In a chat's records, the `agent-browser` calls on amazon.com:

- A result that starts `The guide to amazon.com (` is the guide shown whole.
- A `type`, `fill`, `keyboard` or `press Enter` aimed at Amazon's search box, or the order search box, after that result.
- The human-check line (`asks for a human-verification check`) on the page after.

## Where to look

The installed app's chat records, read-only: `<userData>/machine/<local id>/records/chats/*/ses_*.jsonl`, each `tool-bash` part's command and output.

## What each answer means

| What shows | What it means |
| --- | --- |
| No search-box typing after the guide was shown | It works; close |
| Typing in the box after the guide was shown | The agent ignores it even when shown it whole; a refusal in the wrapper for that site's search box is the next step |
| A checkpoint with no typing in the box | Something else trips it; read what the session did first, against internal's Amazon checkpoint finding |
