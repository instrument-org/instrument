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

it("counts as before connecting the steps an app on this computer takes to answer", () => {
  const figma = AppManifestSchema.parse({
    auth: { kind: "none" },
    type: "mcp",
    url: "http://127.0.0.1:3845/mcp",
  });
  expect(wayOfApp("figma", figma, "Figma")).toMatchObject({
    before: 2,
    steps: [
      { check: { app: "com.figma.Desktop" } },
      { check: { answers: "http://127.0.0.1:3845/mcp" } },
    ],
  });
  const github = AppManifestSchema.parse({
    auth: { kind: "oauth" },
    type: "mcp",
    url: "https://api.githubcopilot.com/mcp/",
  });
  expect(wayOfApp("github", github, "GitHub")?.before).toBe(0);
});

it("gives a server inside an app its steps only where the directory lists that program", () => {
  const inApp = (program: string) =>
    AppManifestSchema.parse({
      auth: { kind: "none" },
      macApp: "com.flexibits.fantastical2.mac",
      package: program,
      runtime: "app",
      type: "mcp-local",
    });
  expect(
    wayOfApp(
      "fantastical",
      inApp(
        "Contents/Helpers/FantasticalMCP.app/Contents/MacOS/FantasticalMCP",
      ),
      "Fantastical",
    ),
  ).toMatchObject({ before: 1 });
  expect(
    wayOfApp("fantastical", inApp("Contents/MacOS/Fantastical"), "Fantastical"),
  ).toBeUndefined();
});
