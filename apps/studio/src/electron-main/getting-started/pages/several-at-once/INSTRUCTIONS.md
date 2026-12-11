# Several at once: a side-by-side comparison page

For a request to compare a few options. Research each option in its own task, all at once, then fill this folder's template into one page. The template does the design; you write only data.

This folder is `$INSTRUMENT_PROJECT/several-at-once/`: `template.html` (the page) and `fill.mjs` (writes your data into it).

## 1. Start the tasks, all in one bash call

Pick 3 options yourself; ask nothing. Choose for them together:

- 5 score labels, each phrased so more is better ("Quiet", "Low shedding", never "Barking").
- 4 fact labels (short: "Weight", "Lifespan", "Price").

Then start one task per option in a single bash call, each brief the same but for the option and its file name (a slug of the option's name):

```bash
mkdir -p several-at-once
instrument task new --name 'Greyhound' <<'EOF'
Research Greyhound for this comparison. At most 3 web searches; no browsing.
Photo: curl -s 'https://en.wikipedia.org/api/rest_v1/page/summary/Greyhound' | jq -r .thumbnail.source (try one other title if it prints null; never make up an address).
Write several-at-once/greyhound.json in the shape of $INSTRUMENT_PROJECT/several-at-once/INSTRUCTIONS.md (section 2), with these labels exactly:
facts: Weight, Lifespan, Walks, Price
scores: Apartment fit, Quiet, Fine alone, Low shedding, Easy to train
Reply with one line: the file written.
EOF
instrument task new --name 'French Bulldog' <<'EOF'
...the same, for French Bulldog and several-at-once/french-bulldog.json
EOF
instrument task new --name '...' <<'EOF'
...
EOF
```

Before the call, tell the person in one short line which 3 you are looking into. Your turn ends once the tasks start.

While some are still running, a task finishing needs no reply. When the last one finishes, go on to step 3.

## 2. What each task writes

One JSON object, every string short and plain:

```json
{
  "name": "Greyhound",
  "tagline": "A retired racer who sleeps most of the day.",
  "image": "https://upload.wikimedia.org/...jpg",
  "facts": [
    { "label": "Weight", "value": "60–70 lb" },
    { "label": "Lifespan", "value": "10–14 years" },
    { "label": "Walks", "value": "Two of 20 min" },
    { "label": "Price", "value": "$200–400 to adopt" }
  ],
  "bestFor": "Someone who wants a big dog and a quiet home.",
  "pros": ["Very quiet", "Little shedding", "Adopt instead of buying"],
  "cons": ["Takes up the whole couch", "Must stay leashed outside"],
  "scores": [
    { "label": "Apartment fit", "value": 4 },
    { "label": "Quiet", "value": 5 },
    { "label": "Fine alone", "value": 4 },
    { "label": "Low shedding", "value": 4 },
    { "label": "Easy to train", "value": 3 }
  ],
  "source": "https://en.wikipedia.org/wiki/Greyhound"
}
```

Scores are whole numbers 1 to 5. Up to 3 pros and 2 cons, a few words each. `image` and `source` are addresses you actually got; leave `image` out when there is none (the page shows a stand-in).

## 3. Fill the page

When every task is done, write `several-at-once/page.json` and run the script:

```json
{
  "title": "Three dogs for a small apartment",
  "subtitle": "One sentence on what was compared and for whom.",
  "items": [
    "several-at-once/greyhound.json",
    "several-at-once/french-bulldog.json",
    "several-at-once/cavalier.json"
  ],
  "verdict": {
    "pick": "Greyhound",
    "headline": "Adopt a retired greyhound.",
    "why": "Two sentences: why it wins on the scores and facts.",
    "instead": [
      { "name": "French Bulldog", "when": "you want a small dog" },
      {
        "name": "Cavalier King Charles Spaniel",
        "when": "someone is home all day"
      }
    ]
  }
}
```

```bash
node "$INSTRUMENT_PROJECT/several-at-once/fill.mjs" several-at-once/page.json "$INSTRUMENT_PROJECT/Three dogs for a small apartment.html"
```

`verdict.pick` and each `instead` name are item names exactly. A task that failed or wrote no file: leave its item out (2 items still make a page). If the script prints `Not written`, fix what it names and run it again. Its `note:` lines are fine to leave.

Then reply in two sentences, the verdict and why, and hand over the page in a files fence. Edit nothing in this folder.
