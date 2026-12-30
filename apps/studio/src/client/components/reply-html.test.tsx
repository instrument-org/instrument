import { expect, test } from "vitest";

import { replyHtml } from "./reply-html";

/** The HTML a line per block, without the mark around it. */
const copied = async (markdown: string) =>
  (await replyHtml(markdown))
    .replace(/^<div data-plain-text-is-markdown="">([\s\S]*)<\/div>$/, "$1")
    .replaceAll(/(<\/(?:p|ul|ol|table|div|pre)>)(?=<)/g, "$1\n");

test("copies each of the app's own blocks as the words in it", async () => {
  const html = await copied(`\`\`\`message
kind: email
to: mira@example.com
subject: Picnic

Hi *Mira*,
come at <noon>.

Sam
\`\`\`

\`\`\`chart
title: Cost by stall
unit: $

| Stall | Cost |
| --- | --- |
| North | 1200 |
\`\`\`

\`\`\`numbers
Guests: 12 (up from 8)
\`\`\`

\`\`\`options
pick: Pond

| Spot | Walk |
| --- | --- |
| Pond | 5 min |
\`\`\`

\`\`\`timeline
# Sunday
11:00: Pack the **basket**
\`\`\`

\`\`\`palette
Sky: #3B82F6
\`\`\`

\`\`\`files
/Users/mac-user/Picnic/list.csv
work/photos/
\`\`\``);

  expect(html).toMatchInlineSnapshot(`
    "<p>Subject: Picnic</p>
    <p>Hi *Mira*,<br>come at &lt;noon&gt;.</p>
    <p>Sam</p>
    <p>Cost by stall</p>
    <table><tbody><tr><th>Stall</th><th>Cost</th></tr><tr><td>North</td><td>$1,200</td></tr></tbody></table>
    <ul><li>Guests: 12 (up from 8)</li></ul>
    <table><thead><tr><th>Spot</th><th>Walk</th></tr></thead><tbody><tr><td>Pond</td><td>5 min</td></tr></tbody></table>
    <p>Pick: Pond</p>
    <p><strong>Sunday</strong></p>
    <ul><li>11:00: Pack the <strong>basket</strong></li></ul>
    <ul><li>Sky: #3B82F6</li></ul>
    <ul><li>list.csv</li><li>photos</li></ul>"
  `);
});

test("keeps web addresses, and none of the app's own or of this computer", async () => {
  expect(
    await copied(
      "[site](https://a.com/x) [file](work/a.md) [local](file:///Users/mac-user/a.md) [settings](instrument://settings)\n\n![A pond](work/pond.png) ![Web](https://a.com/b.png)",
    ),
  ).toMatchInlineSnapshot(`
    "<p><a href="https://a.com/x">site</a> file local settings</p>
    <p>A pond <img alt="Web" src="https://a.com/b.png"></p>"
  `);
});

test("reads HTML, math, alerts and checklists as the chat does", async () => {
  expect(
    await copied(
      '<b onclick="x()" style="color:red">bold</b> and \\(x^2\\)\n\n> [!WARNING]\n> Check it.\n\n- [x] done\n- [ ] not yet',
    ),
  ).toMatchInlineSnapshot(`
    "<p><b>bold</b> and x^2</p>
    <div>Warning</div>
    <p>Check it.</p>
    <ul><li>☑ done</li><li>☐ not yet</li></ul>"
  `);
});

test("keeps a link in a message a link", async () => {
  const html = await copied(
    "```message\nmessage: email\n\nSee [the menu](https://example.com/menu).\n```",
  );
  expect(html).toContain('<a href="https://example.com/menu">the menu</a>');
});
