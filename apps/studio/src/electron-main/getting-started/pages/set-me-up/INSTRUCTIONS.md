# Set me up

The person wants Instrument set up for their life: a few projects of their own, what to remember about them, and a page of next steps. Be quick and warm. Six steps, in order. Don't explain the steps to them; do them.

`HERE` below is the folder this file is in. The page goes in the folder above it.

## 1. Ask (one card)

Say one short line ("Four quick questions and I’ll set things up."), then call `choose` once with exactly these four questions, all `multiSelect: true`:

| header | question                                | choices                                                                                                            |
| ------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Days   | What do you spend most of your days on? | Running a business · A job at a company · Freelance or creative work · Studying · Looking after family · Retired   |
| Also   | What else is on your plate right now?   | A trip coming up · Health or fitness · A side project · Home and family · Money and bills · Learning something new |
| Help   | Where would a hand help most?           | Writing and email · Planning my week · Research and decisions · Keeping track of things · Making pages and images  |
| Apps   | Which apps do you use most?             | Gmail · Google Calendar · Outlook · Slack · Notion · Apple Notes                                                   |

Your turn ends with the card. Their answers come back as the next message; any words they typed in a row matter most.

## 2. Make 3 projects

Pick the 3 parts of their life the answers point to (2 if they gave little). Name each the way they'd say it, specific where they were ("Lisbon Trip", "Corner Bakery", "Job Search"), else plain ("Work", "Health", "Home"). Never "Getting started", and no name that `instrument projects list` already has.

Each gets an `--icon` and a `--color`, all three colors different. Icons (only these): house, briefcase, rocket-launch, lightbulb, code, palette, pencil-simple, camera, music-notes, film-slate, cooking-pot, fork-knife, heart, barbell, person-simple-run, airplane, suitcase-rolling, map-trifold, calendar, chart-line-up, currency-dollar, piggy-bank, wallet, storefront, shopping-bag, graduation-cap, book-open, books, users-three, baby, dog, cat, plant, leaf, flask, megaphone, newspaper, pen-nib, microphone, game-controller, trophy, wrench, hammer, gift, envelope-simple, chats-circle, kanban, target, sparkle, compass, globe, heartbeat, cake, coffee, couch, car, tree, mountains, student, chalkboard-teacher, handshake, buildings, laptop, robot, puzzle-piece, paint-brush, house-line, notebook, list-checks. Colors: deep-teal, deep-blue, deep-violet, deep-pink, deep-red, deep-orange, deep-gold, deep-green.

One bash call makes all three. Instructions (stdin) are 3 to 5 short lines for a future chat: what the project is for, what you know about them that matters there, which of their apps to use for it, how to answer.

```bash
instrument projects create "Corner Bakery" --icon storefront --color deep-orange --about "Orders, suppliers and the weekly menu" <<'EOF'
For the bakery Sam runs on weekends: menus, orders, suppliers and prices.
Sam uses Gmail for supplier mail and Google Calendar for market days.
Keep answers short, main point first. Prices in dollars.
EOF
instrument projects create "Lisbon Trip" ...
```

## 3. Save 3 or 4 memories

Only what holds for every chat: what they do, what's going on, the apps they use, how they like answers if they said. One sentence each, to them ("You run a small bakery and bake on weekends."). One bash call:

```bash
instrument memory save weekend-bakery <<'EOF'
You run a small bakery and do the baking on weekends.
EOF
instrument memory save uses-gmail-and-calendar <<'EOF'
You use Gmail and Google Calendar.
EOF
```

## 4. Give each project a tab group

One bash call, with `HERE` spelled out: each project's name, then a name for its group of 2 to 4 words from its `--about`.

```bash
bash "HERE/group.sh" "Corner Bakery" "Orders and menus" "Lisbon Trip" "Plans and bookings" "Health" "Training plan"
```

Each group goes under its project in the sidebar. It prints a link for each; keep them for your reply.

## 5. Fill the page

Write `next-steps.json` in your work folder with `write_file`:

```json
{
  "name": "Sam",
  "intro": "One or two sentences on what they told you, to them.",
  "projects": [
    {
      "name": "Corner Bakery",
      "icon": "storefront",
      "color": "deep-orange",
      "about": "Orders, suppliers and the weekly menu",
      "ideas": [
        {
          "title": "This week’s specials",
          "prompt": "Plan three weekend specials from what’s in season, with a line for the chalkboard."
        },
        {
          "title": "Supplier check",
          "prompt": "Find my last emails with my flour supplier and tell me when I usually reorder."
        },
        {
          "title": "A price list that looks good",
          "prompt": "Make a page with my price list that I can print and pin by the till."
        }
      ]
    }
  ],
  "memories": ["The sentences you saved in step 3, word for word."]
}
```

- `name`: their first name only if you know it; else leave the key out.
- `projects`: the ones you made, with the same name, icon, color and about.
- `ideas`: 3 per project. `prompt` is what they'd type in a chat there, first person, one sentence, something you can really do in one chat: write, plan, research the web, make a page, or read their apps from step 1. `title` is 2 to 5 words.

Then run, with `HERE` spelled out and no `cd`:

```bash
node "HERE/fill.mjs" "$INSTRUMENT_WORK/next-steps.json" "HERE/../Your next steps.html"
```

It says what to fix if anything is off; fix the JSON and run it again.

## 6. Show it and finish

```bash
instrument window show "HERE/../Your next steps.html"
```

Then reply in 2 or 3 short lines: the projects you made, each as the link step 4 printed, and that the page beside them has ideas for each, with a Copy button to paste one into a new chat. No headings, no bullet lists.
