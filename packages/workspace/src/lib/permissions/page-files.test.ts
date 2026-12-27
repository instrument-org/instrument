import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";

import { AbsolutePathSchema } from "../../schemas/paths";
import { openedHostPath } from "../host-path";
import { pageFiles } from "./page-files";
import { reachOf, rulesFor } from "./rules";

describe("pageFiles", () => {
  it("answers each file by its deepest folder, as the rules do", () => {
    const root = openedHostPath(mkdtempSync(path.join(os.tmpdir(), "page-")));
    const home = path.join(root, "home");
    const at = (name: string) => path.join(home, name);
    for (const folder of [
      ".settings",
      ".ssh",
      "Documents/open/closed/inner",
      "kept",
    ]) {
      mkdirSync(at(folder), { recursive: true });
    }
    writeFileSync(at("Documents/sent.pdf"), "");
    symlinkSync(at("kept"), at("Documents/open/link"), "junction");
    const allow = (folder: string) => ({
      grantedAt: new Date(),
      path: AbsolutePathSchema.parse(at(folder)),
      source: "card" as const,
    });
    const rules = rulesFor({
      denials: [at("kept"), at("Documents/open/closed")],
      grants: [
        allow("."),
        allow("Documents/open"),
        allow("Documents/open/closed/inner"),
        { ...allow("Documents/sent.pdf"), kind: "file" },
      ],
      home,
      settings: {
        dangerouslyAllowEveryFolder: false,
        folders: [],
        places: {},
      } as never,
    });

    const { mayNotRead, mayRead } = pageFiles(rules);

    const holds = (folders: readonly string[], file: string) =>
      Math.max(
        0,
        ...folders
          .filter(
            (folder) =>
              file === folder ||
              file.startsWith(
                folder.endsWith(path.sep) ? folder : `${folder}${path.sep}`,
              ),
          )
          .map((folder) => folder.length),
      );
    const files = [
      ".settings/key",
      ".ssh/id",
      "Documents/other.png",
      "Documents/sent.pdf",
      "Documents/open/a.png",
      "Documents/open/closed/a.png",
      "Documents/open/closed/inner/a.png",
      "Documents/open/link/a.png",
      "kept/a.png",
      "loose.png",
    ];
    const read = Object.fromEntries(
      files.map((name) => {
        const file = openedHostPath(at(name));
        return [name, holds(mayRead, file) > holds(mayNotRead, file)];
      }),
    );
    expect(read).toEqual(
      Object.fromEntries(
        files.map((name) => [
          name,
          reachOf(rules, openedHostPath(at(name)), "read").level === "allow",
        ]),
      ),
    );
    expect(read).toMatchInlineSnapshot(`
      {
        ".settings/key": true,
        ".ssh/id": false,
        "Documents/open/a.png": true,
        "Documents/open/closed/a.png": false,
        "Documents/open/closed/inner/a.png": true,
        "Documents/open/link/a.png": false,
        "Documents/other.png": false,
        "Documents/sent.pdf": true,
        "kept/a.png": false,
        "loose.png": true,
      }
    `);
  });
});
