import { expect, test } from "vitest";

import { spokenPieces } from "./spoken-words";

const spoken = async (markdown: string) =>
  (await spokenPieces(markdown)).map(({ text }) => text);

test("says the words of a reply and leaves out what only reads on a screen", async () => {
  expect(
    await spoken(`## Your **trip**

Leave at *nine*, see [the map](https://example.com/map) or https://www.example.com/a/b?c=1.
Pack light¹ and bring \`socks\`.

![A pond](pond.png)

\`\`\`ts
const a = 1;
\`\`\`

$$x^2$$

---

> Better late
> than never.

> [!WARNING]
> The bridge is closed.

> [!TIP] Go early
> It fills up.

<details><summary>Why the ferry</summary>

It is cheaper.

</details>

It runs daily.[^1]

[^1]: The timetable.
`),
  ).toMatchInlineSnapshot(`
    [
      "Your trip",
      "Leave at nine, see the map or example.com. Pack light and bring socks.",
      "Better late than never.",
      "Warning",
      "The bridge is closed.",
      "Go early",
      "It fills up.",
      "Why the ferry",
      "It runs daily.",
    ]
  `);
});

test("says lists, tables and the app's own blocks so the ear can follow them", async () => {
  expect(
    await spoken(`- Bread
  - Rye
- [x] Milk

3. Mix
4. Bake

   Until golden.

| Stall | Cost | Open |
| --- | --- | --- |
| North | $12 | Daily |
| South | | Weekends |

\`\`\`numbers
Guests: 12 (up from 8)
\`\`\`

\`\`\`timeline
# Sunday
11:00: Pack the **basket**
\`\`\`

\`\`\`decide
title: What to keep
button: Keep these
- [ ] The **red** chair
- [x] The lamp
\`\`\`

\`\`\`message
kind: email
to: mira@example.com
subject: Picnic

Hi Mira,
see [the menu](https://example.com/menu).

Sam
\`\`\`

\`\`\`options
pick: Pond

| Spot | Walk |
| --- | --- |
| Pond | 5 min |
\`\`\`

\`\`\`chart
| Stall | Cost |
| --- | --- |
| North | 1200 |
\`\`\`

\`\`\`palette
Sky: #3B82F6
\`\`\`

\`\`\`files
work/list.csv
\`\`\``),
  ).toMatchInlineSnapshot(`
    [
      "Bread",
      "Rye",
      "Milk",
      "3. Mix",
      "4. Bake",
      "Until golden.",
      "North, Cost: $12, Open: Daily",
      "South, Open: Weekends",
      "Guests: 12, up from 8",
      "Sunday",
      "11:00: Pack the basket",
      "What to keep",
      "The red chair",
      "The lamp",
      "Picnic",
      "Hi Mira, see the menu.",
      "Sam",
      "Pond, Walk: 5 min",
    ]
  `);
});
