import { expect, it } from "vitest";

import { appsTools } from "./apps";

const tools = [
  { description: "Search pages", name: "search" },
  { description: "Read a page", name: "fetch" },
];

it("ends the tool list with the service's site, for what the tools do not cover", () => {
  expect(
    appsTools.text?.({ app: "notion", site: "https://www.notion.so", tools }),
  ).toMatch(
    /- fetch: Read a page\nWhat these tools do not cover is done on https:\/\/www\.notion\.so in a tab, where the user may be signed in: open it and do it there before saying it cannot be done\. Once it loads, before anything else there, a sign-in included, record what you saw with `instrument app site notion signed-in` or `signed-out`\.\n$/,
  );
});

it("says nothing of a site for a service that has none", () => {
  expect(appsTools.text?.({ app: "tracker", tools })).toMatch(
    /- fetch: Read a page\n$/,
  );
});
