import { type WorkspaceAppsConfig } from "../../types";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";

import { macAppNamed } from "../../lib/mac-apps/bundled-apps";
import { recordConnection } from "../../lib/apps/connection";
import { AppManifestSchema, AppSlugSchema } from "../../lib/apps/manifest";
import { guideSkeleton, loadApp, writeApp } from "../../lib/apps/store";
import { type WorkspacePlaces } from "../../lib/workspace-places";

const require = createRequire(import.meta.url);

const STAND_IN = path.join(import.meta.dirname, "mac-apps-stand-in.ts");

const CallSchema = z.object({
  helper: z.array(z.string()).optional(),
  script: z.literal(true).optional(),
  server: z.string(),
  values: z.array(z.string()).optional(),
});

/**
 * The stand-in Mac apps' server (`mac-apps-stand-in.ts`) as a workspace's
 * `macAppsServer`, keeping its state in `dir`: what it is started with, the
 * calls it has had, which servers answer as macOS refusing them, and what
 * the calls added. `messages` and `recordings` are where it reads Messages'
 * history and Voice Memos' library, none until a test writes one there. `scripted` is the Mac apps the directory has scripts for
 * that it answers as, since it reads no directory a test made.
 */
export function macAppsStandIn(
  dir: string,
  scripted: {
    bundleId: string;
    description: string;
    name: string;
    scripts: unknown;
    slug: string;
  }[] = [],
) {
  mkdirSync(dir, { recursive: true });
  const stateFile = path.join(dir, "state.json");
  const log = path.join(dir, "calls.jsonl");
  const store = path.join(dir, "store.json");
  writeFileSync(log, "");
  const refuse = (servers: string[]) => {
    writeFileSync(
      stateFile,
      JSON.stringify({ log, refuse: servers, scripted, store }),
    );
  };
  refuse([]);
  return {
    calls: () =>
      readFileSync(log, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => CallSchema.parse(JSON.parse(line))),
    launch: {
      args: [
        "--import",
        pathToFileURL(require.resolve("tsx/esm")).href,
        STAND_IN,
        stateFile,
      ],
      command: process.execPath,
    } satisfies NonNullable<WorkspacePlaces["macAppsServer"]>,
    messages: path.join(dir, "Library/Messages"),
    recordings: path.join(dir, "Recordings"),
    refuse,
    /** What the calls added, for a test to change as the person would. */
    store,
  };
}

/**
 * One of the Mac's own apps set up and connected, as Connect on its card
 * leaves it: under the Mac app's name, with the
 * go-ahead and the test on record for the manifest as written.
 */
export async function connectMacApp(
  apps: Pick<WorkspaceAppsConfig, "connections">,
  server: string,
) {
  const app = macAppNamed(server);
  if (app === undefined) {
    throw new Error(`no Mac app server is called ${server}`);
  }
  const slug = AppSlugSchema.parse(server);
  const manifest = AppManifestSchema.parse({
    auth: { kind: "none" },
    macApp: app.bundleId,
    package: server,
    runtime: "bundled",
    type: "mcp-local",
  });
  await writeApp({
    guide: guideSkeleton(manifest, undefined, slug),
    manifest,
    name: app.name,
    slug,
  });
  const { manifestHash } = (await loadApp(slug))._unsafeUnwrap();
  await recordConnection(apps, slug, {
    approvedManifestHash: manifestHash,
    manifestHash,
    status: "connected",
  });
  return slug;
}
