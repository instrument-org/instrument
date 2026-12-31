// land: every landing. It reads the routers and the scripts that drive the app
// as text, which `vitest related` can't trace.
// turn end: apps/studio/src/electron-main/rpc/routes/*.ts, packages/workspace/src/rpc/**/*.ts, .agents/**/*.mjs, .agents/**/*.js, .agents/**/*.md, apps/studio/scripts/*.ts
import { globSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

import { routesOf } from "../../../.agents/skills/studio-chrome-devtools/scripts/drive/routes.mjs";

const REPO_ROOT = path.join(import.meta.dirname, "../../..");

/** A route named in a call (`rpc("a.b")`, `callRpc(cdp, "a.b")`) or in a command (`studio-drive rpc a.b`). */
const NAMED =
  /\b(?:rpc|callRpc)\(\s*(?:cdp,\s*)?["'`]([\w.]+)["'`]|studio-drive rpc ([\w.]+)/g;

it("names only routes the app has in the scripts and docs that drive it", () => {
  const routes = new Set<string>(routesOf(REPO_ROOT));
  const named = globSync(
    [".agents/**/*.{js,md,mjs}", "apps/studio/scripts/*.ts"],
    { cwd: REPO_ROOT },
  )
    // These ask for a wrong route on purpose, to check what it is answered with.
    .filter((file) => !/\.test\.\w+$|drive[\\/]suite\.mjs$/.test(file))
    .flatMap((file) =>
      [...readFileSync(path.join(REPO_ROOT, file), "utf8").matchAll(NAMED)].map(
        ([, called, typed]) => ({ file, route: called ?? typed ?? "" }),
      ),
    );

  expect(named.length).toBeGreaterThan(100);
  expect(named.filter(({ route }) => !routes.has(route))).toEqual([]);
});
