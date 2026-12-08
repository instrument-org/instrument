import { describe, expect, it } from "vitest";

import { ACTION_SCHEME, page, turnScript } from "./steps-window-page";

const OPTIONS = { icon: "", isDraggable: false };

describe("page", () => {
  it("draws a step's words as text, whatever markup the directory sends", () => {
    const html = page(
      {
        steps: [
          {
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
