import type * as FaviconUrl from "@/client/lib/favicon-url";

import { renderInBrowser } from "@/tests/render-browser";
import { itInEachTheme } from "@/tests/themes";
import { StoreId } from "@instrument-org/workspace/client";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { LinkedTabsContext } from "./transcript/linked-tabs-context";
import { Markdown } from "./markdown";
import { Prose } from "./prose";
import { UserMessage } from "./user-message";

// A site's icon comes over the app protocol, which only the main process
// answers, so here every site has a one-pixel icon.
vi.mock("@/client/lib/favicon-url", async (importOriginal) => ({
  ...(await importOriginal<typeof FaviconUrl>()),
  useFaviconUrl: () =>
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
}));

// An app's chip looks its icon up among the apps the workspace has, which
// only a running app answers; here Figma wears a square mark. Inline, since
// a directory mark comes over the app protocol too, and an image that never
// loads is laid out as its alt text rather than at the chip's size.
vi.mock("./window/apps-by-slug", async (load) => ({
  ...(await load<typeof import("./window/apps-by-slug")>()),
  useAppsBySlug: () =>
    new Map([
      [
        "figma",
        {
          icon: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><rect width="16" height="16" fill="black"/></svg>')}`,
          name: "Figma",
          site: "https://figma.com",
        },
      ],
      // No icon and no site, so it is drawn as its initial.
      ["keynote", { name: "Keynote" }],
    ]),
}));

// Both of these are questions about a stylesheet meeting a component, which is
// the one thing jsdom cannot answer: it applies no CSS, so a chip that doubles
// the height of its line and a link drawn as plain text both pass there.

const PROSE = "prose prose-custom font-sans text-sm/relaxed dark:prose-invert";

async function renderMessage(text: string) {
  await renderInBrowser(
    <div style={{ width: 600 }}>
      <UserMessage
        part={{
          metadata: {
            createdAt: new Date("2026-01-01T00:00:00Z"),
            id: StoreId.newPartId(),
            messageId: StoreId.newMessageId(),
            sessionId: StoreId.newSessionId(),
          },
          text,
          type: "text" as const,
        }}
      />
    </div>,
  );
}

async function renderReply(markdown: string) {
  await renderInBrowser(
    <div className={PROSE} style={{ width: 600 }}>
      <Markdown markdown={markdown} />
    </div>,
  );
}

// A site with no icon draws none, and which sites those are is remembered for
// the session. So each case below asks about a host of its own: sharing one
// would make what the second case sees depend on what the first one found.
//
// The element is there to be measured either way. It leaves only once the
// lookup has answered, which is a later task than the render these await.
const siteIcon = () => document.querySelector("a img, a svg");

/**
 * How much of a computed color is there at all: the alpha of an `rgba()`,
 * or the one after the slash of a `color()` or `oklab()` the browser resolved
 * a mix to, and one for a color with none written. Read off what the
 * stylesheet actually resolved rather than off a token.
 */
const alphaOf = (color: string) => {
  const slashed = /\/\s*([\d.]+)\s*\)$/.exec(color);
  if (slashed?.[1] !== undefined) {
    return Number(slashed[1]);
  }
  const channels = color.match(/[\d.]+/g)?.map(Number) ?? [];
  return channels.length >= 4 ? (channels[3] ?? 1) : 1;
};

/** The chips drawn: the ones framed piece by piece when they break across lines. */
const chips = () =>
  [...document.querySelectorAll("a, span")].filter((element) =>
    ["box-decoration-break", "-webkit-box-decoration-break"].some(
      (property) =>
        getComputedStyle(element).getPropertyValue(property) === "clone",
    ),
  );

/** The whole URL, once a hover has asked for it. */
const destination = () =>
  document.querySelector('[data-slot="link-destination"]');

/**
 * Hovering a link and waiting out the delay in front of a tooltip.
 *
 * Longer than the retry a matcher gets on its own, which is shorter than the
 * delay itself.
 */
async function hoverLink(assert: (element: Element) => void) {
  await userEvent.hover(page.getByRole("link"));

  await vi.waitFor(
    () => {
      const element = destination();
      if (!element) {
        throw new Error("the hover produced no destination");
      }
      assert(element);
    },
    { timeout: 3000 },
  );
}

describe("An inline link in a browser", () => {
  // The line a chip sits in has to be the height it would have been without
  // one, or a paragraph mentioning a file is visibly looser than the paragraph
  // under it.
  it.each([
    ["a file", "Wrote [notes.md](output/notes.md) to the folder."],
    ["an address", "Send it to [sam@example.com](mailto:sam@example.com)."],
  ])(
    "keeps a line holding a chip for %s the height of one line",
    async (_case, markdown) => {
      await renderReply(markdown);

      const paragraph = document.querySelector("p");
      if (!paragraph) {
        throw new Error("the reply rendered without a paragraph");
      }
      const lineHeight = Number.parseFloat(
        getComputedStyle(paragraph).lineHeight,
      );

      expect(chips()).toHaveLength(1);
      expect(paragraph.getBoundingClientRect().height).toBe(lineHeight);
    },
  );

  // A chip too long for what is left of its line starts there and carries on
  // to the next, the way the words around it do, rather than jumping down
  // whole and leaving a gap where it would have started.
  it("breaks a chip too long for its line across lines, starting where the sentence is", async () => {
    await renderReply(
      "When you want the whole app a little larger, turn up [the zoom level for everything in the window](instrument://task/zoom-level) in Settings.",
    );

    const paragraph = document.querySelector("p");
    const [chip] = chips();
    if (!paragraph || !chip) {
      throw new Error("the reply rendered without its chip");
    }
    const lineHeight = Number.parseFloat(
      getComputedStyle(paragraph).lineHeight,
    );
    const pieces = [...chip.getClientRects()];
    const paragraphTop = paragraph.getBoundingClientRect().top;

    expect(pieces.length).toBeGreaterThan(1);
    // The first piece is on the sentence's first line.
    expect(pieces[0]?.top ?? 0).toBeLessThan(paragraphTop + lineHeight);
  });

  // A chip's frame is as tall as its font's ascent and descent plus whatever
  // padding and border it has, whatever the line's height is, so a pixel of
  // padding is enough for its frames on two lines of a reply to touch.
  it("keeps the frames of a chip on neighboring lines of a reply apart", async () => {
    await renderInBrowser(
      <Prose headings="session" size="md" style={{ width: 280 }}>
        <Markdown markdown="Turn up [the zoom level for everything in the window](instrument://task/zoom-level) in Settings." />
      </Prose>,
    );

    const [first, second] = chips()[0]?.getClientRects() ?? [];
    if (!first || !second) {
      throw new Error("the chip did not break across lines");
    }

    // A whole pixel at least, in whichever face the browser set it in.
    expect(second.top - first.bottom).toBeGreaterThanOrEqual(1);
  });

  itInEachTheme("draws the site icon on nothing", async () => {
    await renderReply("Rotation is on [the docs](https://github.com/x).");
    const icon = siteIcon();
    if (!icon) {
      throw new Error("the link rendered without a site icon");
    }
    expect(alphaOf(getComputedStyle(icon).backgroundColor)).toBe(0);
  });

  // The typography styles give every image a margin of over an em, which is
  // right for a picture between two paragraphs and doubles the height of an
  // icon inside a sentence.
  it("keeps the site icon clear of the margin prose gives an image", async () => {
    await renderReply("Filed under [linear.app](https://linear.app).");

    const icon = document.querySelector("a img");
    if (!icon) {
      throw new Error("the link rendered without a favicon");
    }
    const { marginBottom, marginTop } = getComputedStyle(icon);

    expect([marginTop, marginBottom]).toEqual(["0px", "0px"]);
  });

  // The same margin pushed an app's mark out of the chip's clipped slot, so a
  // reply naming an app drew its chip blank where the person's message, which
  // is no prose, showed the mark.
  it("keeps an app's icon inside its chip in a reply", async () => {
    await renderReply("I'll retest the [Figma](instrument://app/figma) link.");

    const icon = document.querySelector<HTMLImageElement>("img[alt=Figma]");
    if (!icon) {
      throw new Error("the app chip rendered without its icon");
    }
    await expect.poll(() => icon.complete && icon.naturalWidth > 0).toBe(true);
    const { marginBottom, marginTop } = getComputedStyle(icon);

    expect([marginTop, marginBottom]).toEqual(["0px", "0px"]);
    // Its laid-out box: the drawn one is scaled to the mark's ink.
    expect(icon.offsetHeight).toBe(12);
  });

  // An app drawn as its initial carries a line of text in its slot, which a
  // slot on its content's baseline lowered below an image's.
  it("sits an app's initial where an app's icon sits in its chip", async () => {
    await renderMessage(
      "Use [Figma](instrument://app/figma) and [Keynote](instrument://app/keynote) here.",
    );

    const image = document.querySelector("img[alt=Figma]");
    const initial = document.querySelector("[role=img][aria-label=Keynote]");
    if (!image || !initial) {
      throw new Error("an app chip rendered without its mark");
    }
    // The slot's own box, since the drawn image is moved to its ink.
    const slotTop = (mark: Element) => {
      const slot = mark.closest(".inline-flex");
      const chip = chips().find((each) => each.contains(mark));
      if (!slot || !chip) {
        throw new Error("a mark sat outside a chip's slot");
      }
      return (
        slot.getBoundingClientRect().top - chip.getBoundingClientRect().top
      );
    };

    expect(slotTop(initial)).toBe(slotTop(image));
  });

  // A page is a page whether its label is a sentence or the URL itself, and
  // the rule that used to box one of those and not the other was invisible to
  // anyone reading the result.
  it.each([
    ["a label that says nothing about it", "[the docs](https://linear.app)"],
    ["a label that is the origin", "[linear.app](https://linear.app)"],
    ["the URL written out", "https://linear.app"],
  ])(
    "draws a link with %s as text in the sentence",
    async (_case, markdown) => {
      await renderReply(`Filed under ${markdown} this morning.`);

      expect(chips()).toHaveLength(0);
      expect(document.querySelector("a")).not.toBeNull();
    },
  );

  // The underline is the whole of what sets a link apart. The typography
  // styles give one a heavier weight on top of that, which made a paragraph
  // carrying several of them read as a paragraph with several emphasized
  // phrases in it, none of which the writer had emphasized.
  it.each([
    ["a reply", renderReply],
    ["a sent message", renderMessage],
  ])(
    "gives a link in %s the weight of the words around it",
    async (_case, render) => {
      await render(
        "Rotation is on [the docs](https://notion.so/x) and nowhere else.",
      );

      const link = document.querySelector("a");
      const prose = link?.parentElement;
      if (!link || !prose) {
        throw new Error("nothing rendered a link inside anything");
      }

      expect(getComputedStyle(link).fontWeight).toBe(
        getComputedStyle(prose).fontWeight,
      );
    },
  );

  // The typography styles underline every anchor and carry the same
  // specificity as the utility turning that off, so this is where the two of
  // them meet. The anchor has to lose: a rule declared out there runs through
  // the icon.
  it.each([
    ["a reply", renderReply],
    ["a sent message", renderMessage],
  ])("draws no rule on the anchor itself in %s", async (_case, render) => {
    await render(
      "Rotation is on [the channels doc](https://channels.example.org/x).",
    );

    const link = document.querySelector("a");
    if (!link) {
      throw new Error("nothing rendered a link");
    }

    expect(getComputedStyle(link).textDecorationLine).toBe("none");
  });

  // With the anchor drawing no rule, the label's own underline is the only
  // thing setting a link apart from the sentence around it.
  it("underlines a link's label", async () => {
    await renderReply(
      "Rotation is on [the channels doc](https://channels.example.org/x).",
    );

    const label = document.querySelector("a bdi");
    if (!label) {
      throw new Error("the link rendered without a label");
    }

    expect(getComputedStyle(label).textDecorationLine).toBe("underline");
  });

  // The icon leads the link rather than sitting inside the run of text the
  // rule is drawn under, which is the other half of keeping the decoration off
  // the anchor.
  it("leaves the icon in front of a link unruled", async () => {
    await renderReply("Rotation is on [the docs](https://notion.so/x).");

    const icon = siteIcon();
    if (!icon) {
      throw new Error("the link rendered without a site icon");
    }

    expect(getComputedStyle(icon).textDecorationLine).toBe("none");
  });

  // The window has no status bar, so the whole URL is on screen only while a
  // link is hovered. Whether it arrives is a question about a real pointer.
  it("gives up the whole URL when a link is hovered", async () => {
    await renderReply(
      "Rotation is on [the docs](https://example.com/handbook/rotation?team=core).",
    );

    await hoverLink((element) => {
      expect(element.textContent).toBe(
        "https://example.com/handbook/rotation?team=core",
      );
    });
  });

  // A username shaped like a host is the whole of how a link lies about where
  // it goes, and the tooltip is the surface a suspicious reader opens. The host
  // is the only run said at full strength, so a glance lands on `evil.test`
  // however trustworthy the name in front of the `@` is.
  it("says a host at full strength and the credentials in front of it muted", async () => {
    await renderReply(
      "Sign in on [the dashboard](https://github.com@evil.test/x).",
    );

    await hoverLink((element) => {
      const atFullStrength = [...element.childNodes]
        .filter((node) => node.nodeType === Node.TEXT_NODE)
        .map((node) => node.textContent)
        .join("");

      expect(element.textContent).toBe("https://github.com@evil.test/x");
      expect(atFullStrength).toBe("evil.test");
    });
  });

  // A URL is one unbreakable token, so a tooltip allowed to break only between
  // words is one that a long URL runs straight out the side of.
  it("keeps a URL longer than the tooltip inside it", async () => {
    await renderReply(
      `Rotation is on [the docs](https://example.com/${"handbook".repeat(12)}).`,
    );

    await hoverLink((element) => {
      expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth);
    });
  });

  // The icon a plain link carries is the same size as a chip's and sits in the
  // same line box, so neither kind of link may push its line open.
  it("keeps a line holding a link and its icon the height of one line", async () => {
    await renderReply("Rotation is on [the docs](https://github.com/x).");

    const paragraph = document.querySelector("p");
    if (!paragraph) {
      throw new Error("the reply rendered without a paragraph");
    }
    const lineHeight = Number.parseFloat(
      getComputedStyle(paragraph).lineHeight,
    );

    expect(siteIcon()).not.toBeNull();
    expect(paragraph.getBoundingClientRect().height).toBe(lineHeight);
  });

  // A bare address is drawn short, with the whole of it a hover away.
  it("keeps an option's linked name and its mark on one line in a table squeezed by its other columns", async () => {
    // 600px: still a table, with two columns of sentences that take all the
    // room the name's column would give up.
    await renderReply(
      [
        "```options",
        "pick: Ciccio Mio",
        "| Restaurant | Where | Feel | Monday |",
        "|---|---|---|---|",
        "| [Ciccio Mio](https://dinner.test/ciccio-mio) | 226 W Kinzie, River North, on the way there | Cozy, intimate Italian with a long list of wines | Opens 4pm |",
        "| [Lula Cafe](https://dinner.test/lula) | 2537 N Kedzie, Logan Square, a longer drive | The neighborhood classic, seasonal and unhurried | Opens 4:30pm |",
        "```",
      ].join("\n"),
    );

    const label = page.getByText("Ciccio Mio").element();
    const mark = document.querySelector("[data-slot='pick-tag']");
    expect(getComputedStyle(label.closest("table") ?? label).display).toBe(
      "table",
    );
    expect(label.getClientRects()).toHaveLength(1);
    expect(mark?.getBoundingClientRect().top).toBeLessThan(
      label.getBoundingClientRect().bottom,
    );
  });

  it("draws a bare address short", async () => {
    const href =
      "https://www.giro.com/product/fixture-mips-ii-youth-helmet/100000001400000351.html";
    await renderReply(`Does ${href} fit?`);

    await hoverLink((element) => {
      expect(element.textContent).toBe(href);
    });
    expect(document.querySelector("a")?.textContent).toBe(
      "giro.com/product/…/100000001400000351.html",
    );
  });
});

it("draws a tab that is gone as a link to the page it was on", async () => {
  await renderInBrowser(
    <LinkedTabsContext
      value={
        new Map([
          ["tab_gone", { title: "Returns", url: "https://shop.test/returns" }],
        ])
      }
    >
      <Markdown markdown="[Your return](instrument://tab/tab_gone)" />
    </LinkedTabsContext>,
  );
  const link = page.getByRole("link", { name: "Your return" });
  await expect
    .element(link)
    .toHaveAttribute("href", "https://shop.test/returns");
  expect(link.element().querySelector("img")).not.toBeNull();
});
