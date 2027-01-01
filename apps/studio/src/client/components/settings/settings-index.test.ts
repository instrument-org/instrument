// land: every landing. It reads source as text, which `vitest related` cannot
// trace to the change that breaks it, so `land-checks.sh tests` always runs it.
// turn end: apps/studio/src/client/components/settings/**, apps/studio/src/shared/agent-settings.ts, packages/workspace/src/lib/settings/workspace-settings.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { SETTINGS_FOR_CHATS } from "./settings-for-chats";
import {
  matchSettings,
  SETTINGS_INDEX,
  SETTINGS_PAGES,
  settingsPathOf,
  settingsTargetOf,
} from "./settings-index";

const COMPONENTS_DIR = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return sourceFiles(full);
    }
    return entry.name.endsWith(".tsx") && !entry.name.includes(".test.")
      ? [full]
      : [];
  });
}

describe("SETTINGS_INDEX", () => {
  it("leaves the pages to search, which lists each one by its tab", () => {
    expect(
      SETTINGS_INDEX.filter((entry) =>
        Object.keys(SETTINGS_PAGES).includes(entry.title),
      ).map((entry) => entry.title),
    ).toEqual([]);
  });

  it("names only rows some page marks, so a jump has somewhere to land", () => {
    const marked = new Set(
      sourceFiles(COMPONENTS_DIR).flatMap((file) =>
        [
          ...fs
            .readFileSync(file, "utf8")
            .matchAll(/settingAnchor\(\s*"([^"]+)"\s*\)/g),
        ].map((match) => match[1]),
      ),
    );
    expect(
      SETTINGS_INDEX.map((entry) =>
        "mark" in entry ? entry.mark : entry.id,
      ).filter((id) => !marked.has(id)),
    ).toEqual([]);
  });
});

describe("matchSettings", () => {
  const titles = (query: string) =>
    matchSettings([...SETTINGS_INDEX], query).map((match) => match.entry.title);

  it.each([
    ["theme", "Theme"],
    ["diag log", "Diagnostic log"],
    ["claude", "Claude account"],
    ["grok", "Grok account"],
  ])("finds %s", (query, title) => {
    expect(titles(query)[0]).toBe(title);
  });

  it("finds a button by its label", () => {
    expect(titles("what’s new")).toEqual(["What’s new"]);
  });

  it("finds History's switch and rows by the words on them", () => {
    expect({
      chats: titles("chats"),
      clear: titles("clear history"),
      history: titles("history"),
    }).toMatchInlineSnapshot(`
      {
        "chats": [
          "Chats that can’t be opened",
          "Share your region with chats",
          "Share recent activity with chats",
        ],
        "clear": [
          "Clear history",
        ],
        "history": [
          "Save history",
          "Show history",
          "Clear history",
          "Share recent activity with chats",
        ],
      }
    `);
  });

  it("finds the rows on a page by the page name under them, after title matches", () => {
    expect(titles("memory")).toEqual([
      "Memory folder",
      "Import from another AI",
      "Update memories every week",
    ]);
  });

  it("matches only words the result shows or is also searched by, as written", () => {
    expect({
      preferred: titles("preferred"),
      pro: titles("pro"),
    }).toMatchInlineSnapshot(`
      {
        "preferred": [],
        "pro": [
          "Add an AI provider",
          "Image model",
          "Video model",
          "Grok account",
          "Default model",
          "Claude account",
          "ChatGPT account",
        ],
      }
    `);
  });

  it("finds nothing for an empty search", () => {
    expect(titles("  ")).toEqual([]);
  });

  it("highlights the letters it matched", () => {
    expect(matchSettings([...SETTINGS_INDEX], "zoom")[0])
      .toMatchInlineSnapshot(`
        {
          "entry": {
            "detail": "Make everything in the app larger or smaller.",
            "id": "zoom",
            "otherWords": "zoom font size bigger smaller",
            "tab": "General",
            "title": "Text size",
          },
          "pageRanges": null,
          "titleRanges": null,
        }
      `);
  });
});

describe("settingsTargetOf", () => {
  it("lands a row, a page in any case or by a name it had, a label at its row, a data row, and searches for the rest", () => {
    expect(
      Object.fromEntries(
        [
          "zoom",
          "Memory",
          "memory",
          "release-notes",
          "provider:openai-1",
          "support",
          "dictation",
          "text-size",
        ].map((name) => [
          name,
          { path: settingsPathOf(name), ...settingsTargetOf(name) },
        ]),
      ),
    ).toMatchInlineSnapshot(`
      {
        "Memory": {
          "kind": "page",
          "path": "Settings › Memory",
          "tab": "Memory",
        },
        "dictation": {
          "kind": "row",
          "mark": "dictation-microphone",
          "path": "Settings › General",
          "tab": "General",
        },
        "memory": {
          "kind": "page",
          "path": "Settings › Memory",
          "tab": "Memory",
        },
        "provider:openai-1": {
          "kind": "row",
          "mark": "provider:openai-1",
          "path": "Settings › AI providers",
          "tab": "Providers",
        },
        "release-notes": {
          "kind": "row",
          "mark": "version",
          "path": "Settings › About › What’s new",
          "tab": "About",
        },
        "support": {
          "kind": "page",
          "path": "Settings › About",
          "tab": "About",
        },
        "text-size": {
          "kind": "search",
          "path": "Settings",
          "search": "text size",
        },
        "zoom": {
          "kind": "row",
          "mark": "zoom",
          "path": "Settings › General › Text size",
          "tab": "General",
        },
      }
    `);
  });
});

describe("the settings a chat can read", () => {
  it.each(Object.entries(SETTINGS_FOR_CHATS))(
    "%s links to a row",
    (id, setting) => {
      const { title } = setting;
      const row = "row" in setting ? setting.row : undefined;
      if (row === false) {
        return;
      }
      const entry = SETTINGS_INDEX.find((each) => each.id === (row ?? id));
      expect(entry).toBeDefined();
      if (row === undefined) {
        expect(entry?.title).toBe(title);
      }
    },
  );
});
