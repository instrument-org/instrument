import { SessionMarkdown } from "@/client/components/session-markdown";
import { renderInBrowser } from "@/tests/render-browser";
import { afterEach, describe, expect, it } from "vitest";

import { copyTranscriptSelection } from "./clean-html";

afterEach(() => {
  document.documentElement.classList.remove("dark");
});

/** Selects from the first `from` on the page to the end of the next `to`. */
function select(from: string, to: string) {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  let start: { at: number; node: Text } | undefined;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!(node instanceof Text)) {
      continue;
    }
    if (!start && node.data.includes(from)) {
      start = { at: node.data.indexOf(from), node };
    }
    const end = start
      ? node.data.indexOf(to, node === start.node ? start.at : 0)
      : -1;
    if (start && end !== -1) {
      getSelection()?.setBaseAndExtent(
        start.node,
        start.at,
        node,
        end + to.length,
      );
      return;
    }
  }
  throw new Error(`no "${from}" to "${to}"`);
}

/** What a copy of the selection writes; undefined where it is left to Chromium. */
function copy(target = getSelection()?.anchorNode?.parentElement) {
  const event = new ClipboardEvent("copy", {
    bubbles: true,
    cancelable: true,
    clipboardData: new DataTransfer(),
  });
  target?.dispatchEvent(event);
  return event.defaultPrevented
    ? {
        html: event.clipboardData?.getData("text/html"),
        plain: event.clipboardData?.getData("text/plain"),
      }
    : undefined;
}

const show = (markdown: string) =>
  renderInBrowser(
    <div data-transcript onCopy={copyTranscriptSelection}>
      <SessionMarkdown markdown={markdown} />
      <input aria-label="Note" defaultValue="mine" />
    </div>,
  );

describe("copying part of a reply", () => {
  it("writes its formatting and none of the app's colors", async () => {
    document.documentElement.classList.add("dark");
    await show(
      "Bring the **blue blanket** to [the\u00A0park](https://a.com).\n\n3. Eggs\n4. Jam\n5. Tea\n\n| Item | Cost |\n| --- | --- |\n| Bread | $4 |\n| Tea | $2 |",
    );

    select("blanket", "park");
    expect(copy()).toMatchInlineSnapshot(`
      {
        "html": "<strong>blanket</strong> to <a href="https://a.com">the&nbsp;park</a>",
        "plain": "blanket to the park",
      }
    `);
    select("Jam", "Bread");
    expect(copy()).toMatchInlineSnapshot(`
      {
        "html": "<ol start="4"><li>Jam</li><li>Tea</li></ol><table><thead><tr><th>Item</th><th>Cost</th></tr></thead><tbody><tr><td>Bread</td><td></td></tr></tbody></table>",
        "plain": "Jam
      Tea
      Item	Cost
      Bread",
      }
    `);
    // Wholly inside a bold word.
    select("lank", "lank");
    expect(copy()).toMatchInlineSnapshot(`
      {
        "html": "<strong>lank</strong>",
        "plain": "lank",
      }
    `);
    // From the middle of a row, whose cells stay under their headings.
    select("$4", "$2");
    expect(copy()).toMatchInlineSnapshot(`
      {
        "html": "<table><tbody><tr><td></td><td>$4</td></tr><tr><td>Tea</td><td>$2</td></tr></tbody></table>",
        "plain": "$4
      Tea	$2",
      }
    `);
  });

  it("copies code as code, without the block's label or buttons", async () => {
    await show('```ts\nconst a = 1;\nconst b = "x";\n```\n\nAfter.');

    select("TypeScript", "After");
    expect(copy()?.html).toMatchInlineSnapshot(`
      "<pre><code>const a = 1;
      const b = "x";</code></pre><p>After</p>"
    `);
    select("const", '"x"');
    expect(copy()?.html).toMatchInlineSnapshot(`
      "<pre><code>const a = 1;
      const b = "x"</code></pre>"
    `);
  });

  it("copies a chart as its table", async () => {
    await show(
      "Before.\n\n```chart\ntitle: Cost\nunit: $\n\n| Stall | Cost |\n| --- | --- |\n| North | 12 |\n| South | 18 |\n```\n\nAfter.",
    );

    select("Before", "After");
    expect(copy()?.html).toMatchInlineSnapshot(
      `"<p>Before.</p><p>Cost</p><table><tbody><tr><th>Stall</th><th>Cost</th></tr><tr><td>North</td><td>$12</td></tr><tr><td>South</td><td>$18</td></tr></tbody></table><p>After</p>"`,
    );
  });

  it("copies a message card's words and address, and none of its buttons", async () => {
    await show(
      "Before.\n\n```message\nkind: email\nto: Mira <mira@example.com>\nsubject: Picnic\n\nHi Mira,\n\nSam\n```\n\nAfter.",
    );
    expect(document.body.textContent).toContain("Copy");

    select("Before", "After");
    expect(copy()).toMatchInlineSnapshot(`
      {
        "html": "<p>Before.</p><p>To Mira mira@example.com</p><p>Subject Picnic</p><p>Hi Mira,<br><br>Sam</p><p>After</p>",
        "plain": "Before.

      To Mira mira@example.com
      Subject Picnic
      Hi Mira,

      Sam


      Copy
      Share
      After",
      }
    `);
  });

  it("leaves out a picture that is not on the web", async () => {
    await show(
      "One ![pond](data:image/gif;base64,R0lGODlhAQABAAAAACwAAAAAAQABAAACAkQBADs=) two.",
    );
    expect(document.querySelector("img")).not.toBeNull();

    select("One", "two");
    expect(copy()?.html).toMatchInlineSnapshot(`"One  two"`);
  });

  it("copies nothing from closed details", async () => {
    await show(
      "<details><summary>More</summary>\n\nInside.\n\n</details>\n\nAfter.",
    );
    await expect
      .poll(() => document.querySelector("details"))
      .toBeInstanceOf(HTMLElement);

    select("More", "After");
    expect(copy()).toMatchInlineSnapshot(`
      {
        "html": "<div>More</div><p>After</p>",
        "plain": "More
      After",
      }
    `);

    // Chromium has their words in `toString()` in some layout states and not
    // others; with their box unlocked it always does.
    const unlocked = document.createElement("style");
    unlocked.textContent =
      "details::details-content { content-visibility: visible }";
    document.head.append(unlocked);
    try {
      expect(getSelection()?.toString()).toContain("Inside");
      expect(copy()?.plain).toBe("More\nAfter");
    } finally {
      unlocked.remove();
    }
  });

  it("leaves a field's copy to the field", async () => {
    await show("Words.");
    select("Words", "Words");
    expect(copy()).toBeDefined();

    expect(copy(document.querySelector("input"))).toBeUndefined();
  });
});
