import { existsSync } from "node:fs";

import { type PageFiles } from "../../types";
import { openedHostPath } from "../host-path";
import { dotEntriesIn } from "../native-sandbox/disk";
import { reachOf, type Rules } from "./rules";

/**
 * What the rules let a chat read, as the folders that open and close it, for
 * main to hold a page to while it loads: main has no rules to ask, and a page
 * asks for its files one at a time. Every path a rule names and that is on
 * disk is here, by what the rules make of it, so the deepest one holding a
 * file answers as `reachOf` does. Where no rule holds a path, reading is
 * allowed but on Windows, which has no one root (`outsideFolderRefusal`).
 */
export function pageFiles(rules: Rules): PageFiles {
  const named = [
    ...(process.platform === "win32" ? [] : ["/"]),
    ...rules.rules.flatMap((rule) =>
      rule.dotEntries ? dotEntriesIn(rule.path) : [rule.path],
    ),
  ].filter((hostPath) => existsSync(hostPath));
  const mayNotRead: string[] = [];
  const mayRead: string[] = [];
  for (const hostPath of new Set(named.map(openedHostPath))) {
    (reachOf(rules, hostPath, "read").level === "allow"
      ? mayRead
      : mayNotRead
    ).push(hostPath);
  }
  return { mayNotRead, mayRead };
}
