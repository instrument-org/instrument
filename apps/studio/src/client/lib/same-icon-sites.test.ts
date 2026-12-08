import { describe, expect, it, vi } from "vitest";

import { groupSites, iconRow } from "./same-icon-sites";

// The window's RPC client, which the store under the hooks reads, needs a
// window; these cases take identities as given.
vi.mock("@/client/lib/icon-looks", () => ({}));

describe("groupSites", () => {
  it("draws one icon for sites whose icons are the same image", () => {
    expect(
      groupSites(
        [
          "https://teapawt.net/mutewinter",
          "https://mutewinter.com",
          "https://teapawt.org/mutewinter",
          "https://xitter.cf/mutewinter",
        ],
        ["icon:cup", "icon:m", "icon:cup", "icon:cup"],
      ),
    ).toMatchInlineSnapshot(`
      [
        {
          "hosts": [
            "teapawt.net",
            "teapawt.org",
            "xitter.cf",
          ],
          "url": "https://teapawt.net/mutewinter",
        },
        {
          "hosts": [
            "mutewinter.com",
          ],
          "url": "https://mutewinter.com",
        },
      ]
    `);
  });

  it("leaves out a site whose icon is not known yet", () => {
    expect(
      groupSites(
        ["https://a.example", "https://b.example"],
        ["", "icon:b"],
      ).map(({ url }) => url),
    ).toEqual(["https://b.example"]);
  });

  it("names a host once however many of its pages are in the row", () => {
    expect(
      groupSites(
        ["https://www.geekwire.com/a", "https://www.geekwire.com/b"],
        ["site:geekwire.com", "site:geekwire.com"],
      ),
    ).toEqual([
      { hosts: ["www.geekwire.com"], url: "https://www.geekwire.com/a" },
    ]);
  });
});

describe("iconRow", () => {
  const urls = ["a", "b", "c", "d"].map((name) => `https://${name}.example`);

  it("counts no sites past the icons while one of them is still being read", () => {
    expect(iconRow(urls, ["icon:a", "icon:b", "icon:c", ""], 1).more).toBe(0);
  });

  it("counts every host past the icons once each icon is known", () => {
    expect(
      iconRow(urls, ["icon:a", "icon:b", "icon:b", "icon:d"], 1),
    ).toMatchObject({ icons: [{ url: "https://a.example" }], more: 3 });
  });
});
