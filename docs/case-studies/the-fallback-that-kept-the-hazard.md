# A fallback kept for rare cases typed an agent's searches into a person's message

**Lesson:** When the harm is acting in the wrong place, a rare fallback still carries that harm and an outside update can send ordinary work through it, so remove it once its cases have another way or can be refused.

**Covers:** 2026-08-14 to 2026-12-17.

## What we believed

An AI agent can use the app's built-in browser while a person works in the same window. Keys sent to the agent's page by the usual debugging commands go to whatever has the window's keyboard. In August, an agent typing a twenty-line document queued about 45 messages in the app's own chat box.

The first fix refused to type unless the agent's page had the keyboard. That made ordinary form filling impossible unless the agent chained its click and typing in one command. The same day, we had the app move the keyboard to the page, confirm it had arrived, and then type.

In November we added a way to hand text straight to the page without moving the keyboard. It became the normal path. The older path stayed for what the new one could not carry, with each use logged. Our note said to keep it if such uses were a small share. That looked careful, since the old path checked before typing and refusing had proved costly.

## What happened

On November 28, two Macs' logs showed three commands using the older path. Two were select-all, and one of those had put a key in another tab. We judged that too little to act on yet.

By early December, select-all and other keyboard shortcuts used the new path too. On December 16 we updated the tool agents use to drive the browser. The new version attached the name of an editing command to select-all on a Mac. Keys carrying such a name still used the fallback, so select-all went back to it, and so did the text typed next.

The next day we were fixing a reported leak: an agent's five searches in one group of tabs had gone into a message a person was writing in another, and been sent.

The check had passed because it read the wrong thing. When one page has the keyboard and the app focuses another, the app's record of the focused element changes while the keyboard stays put. Nothing we measured in the app told the two states apart.

One Mac's logs from October 5 to December 17 show 19 of 2,046 typing commands taking the keyboard. The leak came through that small group.

Our first repair sent a harmless test key and used the fallback only if the agent's page received it. Thirty minutes later we removed the fallback, because a person's press between the test key and the typing could still move the keyboard. Several cases it had carried, such as accented letters, turned out to work without it. The rest are refused.

## What we would do next time

- Judge a fallback by the harm it can do, as well as how often it runs.
- When a check and the action after it are separate steps, ask what can change between them.
- Test where the typing landed, since the app's record of focus can be wrong.

## What this does not show

The larger count comes from one Mac, and the leak is one report. The removal was tested in the running app on macOS, but not on Windows or Linux, in a packaged build, or with real key presses. We did not yet know how often the new refusals get in the way.

## Sources

- `bbdae4082` refused typing, and `19f9dd72e` moved the keyboard to the page instead.
- `d38cf41e8` added typing that leaves the keyboard alone. `23c447912` and `ee88359a4` moved shortcuts to it.
- `aa45bb158` updated the browser tool.
- `3dc900779` added the test key, and `41247ec07` removed the fallback.
- [Where keyboard input goes](../findings/cdp-keyboard-input-follows-window-focus.md)
- [Focusing a page while another has the keyboard](../findings/focusing-a-page-while-another-has-the-keyboard.md)
- [The follow-up with the log counts](../follow-ups/agent-typing-without-focus.md), and `9a1f7568a`, which recorded the November ones
