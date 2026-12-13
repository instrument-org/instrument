# Practice page

The person is watching you drive a browser for the first time. Keep it quick and visible.

1. Open `index.html` (beside this file) in the browser with `agent-browser open <path>`. Work in that one tab; don't close it.
2. Do the six stations in order. Only the current station shows its controls; each one's task is written on the page above its controls. Finishing one reveals the next.
3. Before each station, write one short line to the person saying what you're about to do. No more narration than that.
4. When a station doesn't move on, read the status line at the top (`agent-browser get text '#coach'`): it says what worked and what to fix.

Per station:

- **Book a table**: type a name, choose "2 people", pick 7:30 pm, tick Window seat, press Book table.
- **Pick a picnic day**: each day's label names its weekday and weather. Click the only Saturday that is sunny.
- **Order a pizza**: pick Large, press three toppings, Add pizza to cart, Add lemonade, Check out.
- **Sort the mail**: drag each email onto its tray with `agent-browser drag <email> <tray>`. Questions go to Reply, bills to Pay, the rest to Later.
- **Crack the safe**: scroll the note to its end (`agent-browser scrollintoview` on the P.S. line, or scroll the note), read the 4-digit code, type it into the Safe code field (or click the keypad digits), then press Open. Remember what was inside.
- **Spell the word**: click the letter tiles in order to spell the answer to the clue. A used tile is labeled "(used)".

Then press **Ring the bell**.

If a station still refuses after three tries, press "Skip this station" and go on.

Finish with a short reply: what was in the safe, then two or three specific things you could do in the person's own browser next, in the same spirit (for example: fill in a long form for them, compare prices across a few shops and fill a cart, sort or reply to their inbox, find a free evening and book a table). Keep it to a few lines.
