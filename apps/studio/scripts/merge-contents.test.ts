import { expect, it } from "vitest";

import { mergeContents } from "./merge-contents";

it("joins a package's places and platforms, keeping its versions apart", () => {
  const item = (version: string, place: string) => ({
    ecosystem: "npm" as const,
    in: [place],
    name: "semver",
    version,
  });
  expect(
    mergeContents(
      [
        {
          items: [item("7.8.5", "app"), item("6.3.1", "app")],
          platform: "win32",
        },
        { items: [item("7.8.5", "docx")], platform: "darwin" },
        { items: [item("7.8.5", "app")], platform: "darwin" },
      ],
      "3.2.0",
    ),
  ).toEqual({
    items: [
      { ...item("6.3.1", "app"), platforms: ["win32"] },
      {
        ...item("7.8.5", "app"),
        in: ["app", "docx"],
        platforms: ["darwin", "win32"],
      },
    ],
    version: "3.2.0",
  });
});
