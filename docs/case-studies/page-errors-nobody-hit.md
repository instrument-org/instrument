# We showed the agent page errors it never needed

**Lesson:** Before building a fix for a failure you imagined, count how often its trigger occurs in recorded use and what it contains, because a test built around that failure can only show that the fix works when it happens.

**Covers:** December 1 to 9, 2026.

## What we believed

When a web page's own code fails during a click, the page may show nothing, and the click looks as if it worked. The browser records the error in its console, a log meant for developers, but nothing prompted Instrument's agent to look there. We believed that ending each page-changing command, such as a click, with a note of the errors the page had just logged would help the agent notice and recover.

We built a test order form that refused a phone number and gave the reason only in the console. Haiku 5.5 passed in 1 of 5 runs without the note and 5 of 5 with it. We also tested the obvious risk, a shop whose advertising and tracking scripts log errors on every click. With the version we shipped, which quoted one error and counted the rest, the agent did not go off to read the console there, and the median run used about as much text as without the note (121.5K tokens against 121.4K).

## What happened

On December 9 we reviewed the browser commands run in real chats since the note shipped. It had appeared on 62 of 748 commands. We judged all 62 to be noise from other people's websites, and none came from a page the agent had made. Only 8 of the 748 commands were on the agent's own pages, and those had no errors to report. The agent never followed a note by running either command that lists a page's errors.

The test gain had also appeared only on Haiku. Sonnet 5.5 passed all 3 of its runs on the form without the note, because it already checked the console by itself, and the model used most in real chats had not been tested. We removed the note that day.

## What we would do next time

- Look through recorded use first: count the commands where a page logged an error, and read what those errors said.
- Make how often the problem occurs part of the decision to ship. We had asked only for a gain in the tests, or at least no harm on the noisy shop, and the note passed.
- Test on the model people use most, or say plainly that it was not tested.

## What this does not show

- The count covers nine days, and the commit does not say how many chats or people it came from. Silent failures like the test form's may be more common elsewhere.
- The 748 commands include ones that could never carry a note, so 62 of 748 is not the rate at which page changes log errors.
- The note already quoted an error, so the agent could have used it without running another command. The stronger evidence is what the 62 notes contained.
- We did not count before building, so it is our inference that an earlier count would have shown the same noise.

## Sources

- `892d06714e`: added the note, with the test results on Haiku.
- `5627ab52ed`: changed how the errors were collected the next day.
- `3e64d9df9f`: removed the note, with the count from real use.

Three things are recorded only in working notes: the Sonnet result, the 8 commands on the agent's own pages, and what we asked of the tests before shipping.
