import { describe, expect, it } from "vitest";

import { ACTION_SCHEME, page, turnScript } from "./steps-window-page";

const OPTIONS = { icon: "", isDraggable: false };

describe("page", () => {
  it("draws a step's words as text, whatever markup the directory sends", () => {
    const html = page(
      {
        steps: [
          {
            after: "<i>",
            detail: '<img src=x onerror="alert(1)">',
            keys: ["<b>"],
            text: "<script>alert(1)</script>",
          },
        ],
        title: "</title><script>alert(2)</script>",
      },
      OPTIONS,
    );
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>");
    expect(html).not.toContain("<i>");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("turns into a view with its words as text too", () => {
    const script = turnScript(
      { done: "<script>alert(1)</script>", title: "Connect" },
      { icon: "" },
    );
    expect(script).not.toContain("<script>");
    expect(script).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("says what is done in the head of a card with both apps' icons, and leaves the sentence out under it", () => {
    const view = { done: "Notes is connected.", title: "Connect Notes" };
    const paired = page(view, {
      ...OPTIONS,
      beside: "data:,b",
      icon: "data:,a",
    });
    expect(paired).toContain('<p class="title">Notes is connected</p>');
    expect(paired).not.toContain("Notes is connected.");
    expect(page(view, OPTIONS)).toContain("Notes is connected.");
    expect(page(view, OPTIONS)).toContain('<p class="title">Connect Notes</p>');
  });

  it("keeps the two icons apart, under the card's title, for a done view with more setup to do", () => {
    const view = { done: "Done. One more step.", title: "Connect Notes" };
    const options = { ...OPTIONS, beside: "data:,b", icon: "data:,a" };
    const partway = page({ ...view, isPartway: true }, options);
    expect(partway).toContain('<p class="title">Connect Notes</p>');
    expect(partway).toContain("Done. One more step.");
    expect(partway).not.toContain("data-done>");
    expect(page(view, options)).toContain("data-done>");
    expect(turnScript({ ...view, isPartway: true }, options)).toContain(
      'toggleAttribute("data-done", false)',
    );
  });

  it("writes a button's action so the window reads back the same action", () => {
    const action = 'back "to" the app?&100%';
    const html = page(
      { button: { action, label: "Back" }, done: "Done.", title: "Connect" },
      OPTIONS,
    );
    const href = /class="button" href="([^"]*)"/.exec(html)?.[1];
    expect(href?.startsWith(ACTION_SCHEME)).toBe(true);
    expect(decodeURIComponent(href?.slice(ACTION_SCHEME.length) ?? "")).toBe(
      action,
    );
  });
});
