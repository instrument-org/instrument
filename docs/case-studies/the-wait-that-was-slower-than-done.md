# Cards learned to close themselves, and pressing Done was still faster

**Lesson:** Before automating a press, measure how soon people press it, and compare that with the least time the automatic way can take.

**Covers:** December 28 to 30, 2026.

## What we believed

When the agent needs someone to sign in or do something on a page, it puts up a card and waits for them to press Done. It seemed plain that the app could notice for itself. Each time the page changed and stayed still for 2 seconds, the chat's model was asked whether the person had finished, and the card closed if it said so.

The evals agreed. On Claude Haiku 5.5, 24 of 24 cards closed at the finish and none before. In the app, on test sites, cards closed about 4 seconds after the finish. We built it for page cards on December 28 and for website sign-in cards on December 29.

## What happened

The person who had asked for it used it for a day and noticed no card close. On three real cards the model was asked 12 times, and they pressed Done first on all three. We read that as being too quick for it, and extended the feature to sign-in cards.

A 17-second clip of the sign-in card then showed about 4 seconds of nothing between signing in and the card closing. Only after that did we compare the two times. Browsing history gave the time from the last page load to Done for 22 cards on that person's computer: the median was 3.3 seconds. The automatic way needed 2 seconds for the page to settle and then 1.2 to 5.1 seconds for the model on real pages, so 3.2 seconds at its best. We removed it on December 30.

The evals measured whether the card closed at the right moment. None measured whether anyone would still be waiting for it.

## What we would do next time

- Time the press first. The history that settled this was there before anything was built.
- Add up the fixed waits of an automatic way (settling, a model's answer) and compare the total with that time before testing whether the model is right.
- When someone says they never saw a feature work, take that as a result about the feature before explaining it by how they use it.
- Watch a recording at real speed early. A still wait is plain in a clip and invisible in a table of passes.

## What this does not show

The 22 times are one person's, who knew to look for Done, and the last page load is only near the moment they finished. Problem reports held four such cards from other people, with no page times to compare. In another report a page card did close itself at the right moment, for a job of one press on a page. Someone who forgets Done, or doesn't know about it, would have gained more: 2 of the 22 cards stayed up long after the last load.

## Sources

- `bda5380164`: page cards closing themselves, with the eval counts and the 4 seconds.
- `9fe92504ce`: the same for website sign-in cards.
- The commit that adds this file removes both.
- Recorded only in working notes, outside this repository: the 22 times, the model's times on real pages and the count from problem reports.
