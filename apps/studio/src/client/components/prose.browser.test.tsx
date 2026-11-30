import { describe, expect, it } from "vitest";

import { renderInBrowser } from "@/tests/render-browser";

import { Prose } from "./prose";

// Typography colors a table's rules, an hr and list markers in its own cool
// gray. `prose-custom` points them at the app's tokens, which works only while
// its variables win over the ones `.prose` sets at the same specificity, so
// the cascade is measured here rather than read off the stylesheet.
describe("prose colors", () => {
  const colorOf = (element: Element, property: string, pseudo?: string) =>
    globalThis.getComputedStyle(element, pseudo).getPropertyValue(property);

  it.each(["light", "dark"])("takes the app's tokens in %s", async (theme) => {
    const { container } = await renderInBrowser(
      <div className={theme === "dark" ? "dark" : undefined}>
        <span data-reference="border" className="border border-border" />
        <span data-reference="muted" className="text-muted-foreground" />
        <Prose headings="session" size="md">
          <table>
            <thead>
              <tr>
                <th>Vest</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>Salomon ADV Skin 12</td>
              </tr>
              <tr>
                <td>Patagonia Slope Runner</td>
              </tr>
            </tbody>
          </table>
          <hr />
          <ul>
            <li>ADV Skin 12</li>
          </ul>
        </Prose>
      </div>,
    );
    const find = (selector: string) => {
      const element = container.querySelector(selector);
      if (!element) {
        throw new Error(`nothing matched ${selector}`);
      }
      return element;
    };
    const border = colorOf(
      find("[data-reference=border]"),
      "border-bottom-color",
    );
    const muted = colorOf(find("[data-reference=muted]"), "color");

    expect({
      bodyRow: colorOf(find("tbody tr"), "border-bottom-color"),
      headRow: colorOf(find("thead"), "border-bottom-color"),
      hr: colorOf(find("hr"), "border-top-color"),
      marker: colorOf(find("li"), "color", "::marker"),
    }).toEqual({ bodyRow: border, headRow: border, hr: border, marker: muted });
  });
});
