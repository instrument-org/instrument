import { afterEach, expect, it, vi } from "vitest";

import { publisher } from "../../../../rpc/publisher";
import { standInMain } from "../../../../test/helpers/stand-in-main";
import { getAppCatalog, setAppCatalogCountry } from "../../../apps/catalog";
import { mainStateOf } from "../../main-state";
import { mainStateInbox } from "./main-state";

afterEach(() => {
  setAppCatalogCountry(undefined);
});

it("lists the directory's services for the country main says, by the time a list of apps is read again", () => {
  const amazon = () =>
    getAppCatalog().find((entry) => entry.domain === "amazon.com")?.home;
  const state = mainStateOf(standInMain());
  mainStateInbox.mainState({
    state: { ...state, appLists: { country: "DE", use: {} } },
  });
  expect(amazon()).toContain("amazon.de");

  const seen: unknown[] = [];
  const stop = publisher.subscribe(
    "app.updated",
    vi.fn(() => {
      seen.push(amazon());
    }),
  );
  mainStateInbox.mainStateChanged({
    changed: { appLists: { country: "FR", use: {} } },
  });
  stop();

  expect(seen).toEqual([expect.stringContaining("amazon.fr")]);
});
