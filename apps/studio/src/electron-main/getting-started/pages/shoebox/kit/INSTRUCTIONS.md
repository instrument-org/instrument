# The shoebox

The person wants their Shoebox folder sorted and a page showing where the month's money went. This kit makes the page: you read the files, sort them, and write one data file. Do not load a page skill or write HTML; `page.html` and `build.mjs` here do that.

`<Shoebox>` below is the folder this kit's `.shoebox` folder is in. Leave `.shoebox` where it is.

## 1. Read every file

Read each file at the top of `<Shoebox>` yourself, one by one: photos and screenshots as images, PDFs, the CSV. Each holds one or more purchases:

- A receipt or a booking: one purchase, its total paid (tax and any handwritten tip included).
- A bill or invoice: one purchase, the amount charged or due for this period. "Previous bill" is not a purchase.
- The card export (CSV): one purchase per charge. A payment to the card (`AUTOPAY PAYMENT`, `CR`) is not a purchase; leave it out.

Note for each: date (`YYYY-MM-DD`), merchant (as a person would say it: "Greenleaf Market", not "GREENLEAF MARKET #12"), amount in dollars, a few words of detail, and one category: Groceries, Eating out, Bills, Home, Transport, Health, Subscriptions, Shopping, Travel, Other. Bills is utilities, internet and phone; a gym or doctor is Health; rides, gas and parking are Transport, and Travel is only trips away (lodging, flights), whatever the bank's own column says; anything charged monthly or yearly for an app or service is Subscriptions.

While reading, look for the surprise: the one thing the person would most want to know and act on, such as something they pay for twice, a renewal they may have forgotten, or a bill far above the last one.

## 2. Sort the files

Move every file into a folder in `<Shoebox>`, renamed `YYYY-MM-DD Merchant 12.34.ext` (date, merchant, total, its own extension):

- `Receipts/`: receipts from stores and restaurants
- `Bills/`: bills, invoices, statements from a gym, doctor or utility
- `Travel/`: bookings
- `Statements/`: card or bank exports, named `YYYY-MM Card statement.csv`

One `mv` per file, quoting names with spaces. No file stays loose at the top.

## 3. Write the data

Write `shoebox.json` in your work folder:

```json
{
  "month": "November 2026",
  "files": [
    {
      "was": "IMG_0001.jpg",
      "now": "Receipts/2026-11-02 Greenleaf Market 66.25.jpg"
    }
  ],
  "purchases": [
    {
      "date": "2026-11-02",
      "merchant": "Greenleaf Market",
      "category": "Groceries",
      "amount": 66.25,
      "detail": "Weekly groceries",
      "file": "Receipts/2026-11-02 Greenleaf Market 66.25.jpg"
    }
  ],
  "surprise": {
    "title": "One short sentence, the finding itself",
    "detail": "One or two sentences with the dates and amounts that show it.",
    "amount": 12.5,
    "amountNote": "a month you could save",
    "file": "Statements/2026-11 Card statement.csv"
  },
  "nextSteps": [
    "Two to four things to do, each one sentence with its amount or date."
  ]
}
```

- `files`: every file, its old name and its path now, relative to `<Shoebox>`.
- `purchases`: every purchase from every file; `file` is the `now` path it came from. Totals, categories, the chart and the calendar are computed by the page, so never add them up yourself.
- `surprise.amount` and `amountNote` are optional; `file` is the file that shows it.

## 4. Build the page

```sh
node "<Shoebox>/.shoebox/build.mjs" shoebox.json
```

It checks the data against the folder and prints a `FIX:` line for each problem; fix them and run it again until it prints `Wrote …/Spending.html` with the totals. Do not open or check the page in a browser; the build has checked it.

## 5. Reply

Two or three sentences: the month's total and the biggest category from the build's output, and the surprise. Then a files fence with the page's full path, as the build printed it after `Wrote`. No table, no list of the files moved: the page shows them.
