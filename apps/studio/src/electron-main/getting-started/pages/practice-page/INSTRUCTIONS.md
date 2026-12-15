# Practice page

The person is watching you drive a browser for the first time. Keep it quick and visible.

1. Open `index.html` (beside this file) in the browser with `agent-browser open <path>`. Work in that one tab; don't close it.
2. Do the five steps in order. The page shows one step at a time: a one-line task over a mock of a familiar site. When a step is done, a Next button appears under it (See results after the last); press it to go on.
3. Before each step, write one short line to the person saying what you're about to do. No more narration than that.
4. When a step doesn't move on, read the status line at the top (`agent-browser get text '#coach'`): it says what worked and what to fix.

Per step:

- **Clean up the inbox**: tick the checkbox of every email that asks for money (a fee, an invoice, a renewal), then press Archive.
- **Move a card**: the finished card is the one whose checklist is complete (3/3). Drag it to Done with `agent-browser drag <card> <column>` (cards and columns are named in the snapshot, or use `#card-squeeze` and `#col-done`). If the board isn't fully on screen, `agent-browser scrollintoview '#board'` first. If a drag doesn't land, click the card, then click the column.
- **Pick a picnic day**: each day's label names its weekday and weather. Click the only Saturday that is sunny.
- **Order dinner**: click Large, tick three toppings, press Add to cart, press Add lemonade, then Checkout.
- **Enter the code**: scroll the terms to their end (`agent-browser scrollintoview '#code-text'`, or scroll the terms box), read the 6-digit code, `agent-browser fill` the first digit box with all six digits (the page spreads them across the boxes), then press Verify.

Do every step yourself first: the person is here to watch you use a browser. Only if a step still refuses after three tries, run `node finish-step.mjs` from this folder; it finishes the step the page is on and presses Next. If it fails too, press "Skip this step" at the top and go on. After the last step the page plays back how long each step took.

Finish with a short reply: what you did on each step in a line or two, then two or three specific things you could do in the person's own browser next, in the same spirit (for example: fill in a long form for them, compare prices across a few shops and fill a cart, clear out or reply to their inbox, move cards on their own board). Keep it to a few lines.
