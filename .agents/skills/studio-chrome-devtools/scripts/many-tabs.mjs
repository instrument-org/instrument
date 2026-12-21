// Opens many tab groups of app pages, so what a window costs with dozens of
// tabs can be timed: run it on a fresh fixture, then app-feel.mjs on the same
// instance. It opens no Files tabs, since a hidden one can crash the window
// (docs/follow-ups/electron-container-recalc-crash.md).
//
//   scripts/studio-drive run .agents/skills/studio-chrome-devtools/scripts/many-tabs.mjs --quiet --workspace documents
//
// Args: `groups` (20) and `size`, the tabs in each (3).
import { readdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { appHref } from "../../../../apps/studio/scripts/drive-routes.ts";
import { sleep } from "./studio-app.mjs";

const SERVICES = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../../../packages/directory/services",
);

export default async (app, args = {}) => {
  const slugs = readdirSync(SERVICES).sort();
  const look = () => app.eval("window.__studioDrive.look()");
  let opened = 0;
  for (let group = 0; group < (args.groups ?? 20); group += 1) {
    const had = (await look()).groups.length;
    await app.words.press("Meta+n");
    // A window whose group up is still blank keeps it for the new one.
    await app
      .waitFor(`window.__studioDrive.look().groups.length > ${had}`, {
        timeout: 3000,
      })
      .catch(() => undefined);
    for (let tab = 0; tab < (args.size ?? 3); tab += 1) {
      await app.words.goto(appHref(slugs[opened]), { newTab: tab > 0 });
      opened += 1;
      await sleep(150);
    }
  }
  const { groups } = await look();
  return {
    groups: groups.length,
    tabs: groups.flatMap((group) => group.sides.flatMap((side) => side.tabs))
      .length,
  };
};
