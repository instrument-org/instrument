import { renderInBrowser } from "@/tests/render-browser";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { BrowserImportRow } from "./browser-import-row";

const profile = (dir: string, name: string, more: object = {}) => ({
  bookmarks: 3,
  dir,
  imported: false,
  name,
  ...more,
});

// What main answers, set by each test before it renders, and what it was asked.
const main = vi.hoisted(() => ({
  /** What the offer is once an import is done, where it changes. */
  afterImport: undefined as unknown,
  asked: [] as [string, unknown][],
  offer: undefined as unknown,
  opened: undefined as unknown,
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: (route, input) => {
        main.asked.push([route, input]);
        if (route === "browserImport.open") {
          return main.opened;
        }
        if (route === "browserImport.import") {
          main.offer = main.afterImport ?? main.offer;
          return { added: 3 };
        }
        return {};
      },
      query: (route) =>
        route === "browserImport.offer"
          ? main.offer
          : route === "workspace.dismissals.live.list"
            ? {}
            : undefined,
    },
  ),
}));

beforeEach(() => {
  main.afterImport = undefined;
  main.asked = [];
});

const offerOf = (profiles: unknown) => ({
  browser: { iconUrl: null, id: "chrome", name: "Chrome" },
  profiles,
});

describe("the Import row", () => {
  it("imports the browser's one profile with bookmarks on Import", async () => {
    main.offer = offerOf([
      profile("Default", "Personal"),
      profile("Profile 2", "Empty", { bookmarks: 0 }),
    ]);
    await renderInBrowser(<BrowserImportRow />);
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect
      .poll(() => main.asked)
      .toEqual([
        ["browserImport.import", { browser: "chrome", profile: "Default" }],
      ]);
    expect(page.getByRole("menu").query()).toBeNull();
  });

  it("lists the profiles on Import where there are several, and imports the one picked", async () => {
    main.offer = offerOf([
      profile("Default", "Personal", {
        email: "sam@example.com",
        imported: true,
      }),
      profile("Profile 2", "Work"),
    ]);
    await renderInBrowser(<BrowserImportRow />);
    await expect
      .element(page.getByText("Import bookmarks from Chrome"))
      .toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect
      .element(page.getByRole("menuitem", { name: /Personal/ }))
      .toHaveTextContent("Personalsam@example.com");
    await expect
      .element(
        page
          .getByRole("menuitem", { name: /Personal/ })
          .getByLabelText("Imported"),
      )
      .toBeInTheDocument();
    expect(
      page
        .getByRole("menuitem", { name: "Work" })
        .getByLabelText("Imported")
        .query(),
    ).toBeNull();
    expect(main.asked).toEqual([]);
    await userEvent.click(page.getByRole("menuitem", { name: "Work" }));
    await expect
      .poll(() => main.asked)
      .toEqual([
        ["browserImport.import", { browser: "chrome", profile: "Profile 2" }],
      ]);
  });

  it("opens the folder first where it can't be read yet, then lists the profiles", async () => {
    main.offer = offerOf(null);
    main.opened = {
      profiles: [profile("Default", "Personal"), profile("Profile 2", "Work")],
    };
    await renderInBrowser(<BrowserImportRow />);
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect
      .element(page.getByRole("menuitem", { name: "Work" }))
      .toBeVisible();
    expect(main.asked).toEqual([["browserImport.open", { browser: "chrome" }]]);
  });

  it("goes for good on ×", async () => {
    main.offer = offerOf([profile("Default", "Personal")]);
    await renderInBrowser(<BrowserImportRow />);
    await userEvent.click(page.getByRole("button", { name: "Close" }));
    await expect
      .poll(() => page.getByText("Import bookmarks from Chrome").query())
      .toBeNull();
    expect(main.asked).toEqual([
      [
        "workspace.dismissals.set",
        { dismissals: { "browser-import": { at: expect.any(Number) } } },
      ],
    ]);
  });

  it("goes once every profile with bookmarks is imported", async () => {
    main.offer = offerOf([
      profile("Default", "Personal"),
      profile("Profile 2", "Empty", { bookmarks: 0 }),
    ]);
    main.afterImport = offerOf([
      profile("Default", "Personal", { imported: true }),
      profile("Profile 2", "Empty", { bookmarks: 0 }),
    ]);
    await renderInBrowser(<BrowserImportRow />);
    await userEvent.click(page.getByRole("button", { name: "Import" }));
    await expect
      .poll(() => page.getByText("Import bookmarks from Chrome").query())
      .toBeNull();
  });
});
