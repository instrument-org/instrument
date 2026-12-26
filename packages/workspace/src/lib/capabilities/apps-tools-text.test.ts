import { expect, it } from "vitest";

import { appsTools } from "./apps";

const tools = [
  { description: "Search pages", name: "search" },
  { description: "Read a page", name: "fetch" },
];
const others =
  "What these tools do not cover:\n- https://www.notion.so in a tab.\n";

it("keeps what else reaches the service off the list, so a filter over the list leaves it to be read", () => {
  const listing = { app: "notion", other_ways: others, tools };
  expect(appsTools.render?.(listing, { app: "notion" })).toMatchInlineSnapshot(`
    {
      "stderr": "What these tools do not cover:
    - https://www.notion.so in a tab.
    ",
      "stdout": "2 tools on notion. \`instrument app tool notion <name>\` shows one with the JSON it takes; \`instrument app call notion <name> '<json>'\` runs it, and in a script \`await instrument.apps["notion"].<name>({...})\` (Node) or \`instrument.app("notion").<name>(...)\` (Python) returns it as a value.
    - search: Search pages
    - fetch: Read a page
    ",
    }
  `);
  // A script has the one text.
  expect(appsTools.text?.(listing)).toMatchInlineSnapshot(`
    "2 tools on notion. \`instrument app tool notion <name>\` shows one with the JSON it takes; \`instrument app call notion <name> '<json>'\` runs it, and in a script \`await instrument.apps["notion"].<name>({...})\` (Node) or \`instrument.app("notion").<name>(...)\` (Python) returns it as a value.
    - search: Search pages
    - fetch: Read a page
    What these tools do not cover:
    - https://www.notion.so in a tab.
    "
  `);
});
