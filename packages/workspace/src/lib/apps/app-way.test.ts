import { expect, it } from "vitest";

import { wayOfApp } from "./app-way";
import { AppManifestSchema } from "./manifest";

it("gives an app at the directory's address what its entry says may still be done once connected", () => {
  const github = AppManifestSchema.parse({
    auth: { kind: "oauth" },
    type: "mcp",
    // Without the directory's trailing slash, as a person types it.
    url: "https://api.githubcopilot.com/mcp",
  });
  expect(wayOfApp("github", github, "GitHub")?.steps).toMatchObject([
    {
      action: {
        open: "https://github.com/apps/instrument-app/installations/new",
      },
      label: "Choose repositories",
    },
  ]);
});

it("gives an app at any other address none", () => {
  const linear = AppManifestSchema.parse({
    auth: { kind: "oauth" },
    type: "mcp",
    url: "https://mcp.linear.app/mcp",
  });
  expect(wayOfApp("linear", linear, "Linear")).toBeUndefined();
});

it("gives a command the directory does not list the one step of installing it", () => {
  const tool = AppManifestSchema.parse({ command: "notes", type: "cli" });
  expect(wayOfApp("notes-tool", tool, "Notes Tool")?.steps).toMatchObject([
    { check: { command: "notes" } },
  ]);
});
