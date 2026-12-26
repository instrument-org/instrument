import { expect, it } from "vitest";

import { byUse } from "./app-order";

it("puts the most used first and the rest by name", () => {
  const apps = ["Zed", "Bear", "Mail", "Asana"].map((name) => ({
    name,
    slug: name.toLowerCase(),
  }));
  const names = (use?: Record<string, number>) =>
    byUse(use, apps).map(({ name }) => name);
  expect(names({ mail: 2, zed: 5 })).toEqual(["Zed", "Mail", "Asana", "Bear"]);
  expect(names()).toEqual(["Asana", "Bear", "Mail", "Zed"]);
});
