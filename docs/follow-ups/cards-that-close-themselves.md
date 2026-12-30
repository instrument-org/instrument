# Whether page cards close themselves at the right moment

**Status:** open · **Check after:** 2027-01-25, once a release that closes page cards by itself has been out for about three weeks · **Last checked:** never

## What we're waiting to learn

A card that hands the person a page (`instrument window wait`), and a website's sign-in card, closes by itself once the chat's model reads the page as finished ([in-app browser](../architecture/in-app-browser.md)). The eval cases (`window-wait-finished-*`) are small invented sites. Real ones are longer and change by themselves, so what we don't know is how often a card closes early, how often it stays up after the person has finished, and how many requests a card takes.

## How to check

- Requests a card: rows with the purpose `page-check` in a workspace's `activity` table, by chat, with their input tokens.
- Closed by itself: an answer to a `page` ask with `pageFinished`, against those answered with Done.
- Website sign-in cards: a `connected` event with `looksSignedIn`, against those without it.
- Connected wrongly: `instrument app site <slug> signed-out` in the turn such an event woke.
- Closed early: a second `instrument window wait` on the same tab right after a card closed by itself.

## What each answer means

- Cards close early more than once in twenty: ask for the same answer from two looks before closing.
- Most cards are still answered with Done: read which pages those were, and whether the looks had run out.
- Cards often use all ten looks: raise the gap between looks, or lower the number.
