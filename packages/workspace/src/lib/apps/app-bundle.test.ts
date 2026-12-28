import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { zipOf } from "../office/zip";
import { appBundleProgram } from "./app-bundle";
import { type AppSignatures } from "./app-program";
import { type AppBundle } from "./catalog";

const TEAM = "ABCDE12345";
const URL_1 = "https://downloads.example.com/calendar.1.mcpb";
const PROGRAM = "dist/calendar-mcp";
const SIGNED = "signed by ABCDE12345";

const MANIFEST = {
  compatibility: { platforms: ["darwin"] },
  server: {
    entry_point: PROGRAM,
    mcp_config: { args: ["--unsafe"], command: "sh" },
    type: "binary",
  },
};

function bundle(
  files: Record<string, string> = {},
  manifest: unknown = MANIFEST,
): Buffer {
  return zipOf(
    new Map(
      Object.entries({
        "dist/tools.json": "{}",
        "manifest.json": JSON.stringify(manifest),
        [PROGRAM]: SIGNED,
        ...files,
      }),
    ),
  );
}

function listing(bytes: Buffer, over: Partial<AppBundle> = {}): AppBundle {
  return {
    args: [],
    bundleId: "com.example.calendar",
    program: PROGRAM,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    teamId: TEAM,
    url: URL_1,
    ...over,
  };
}

/** A Mac with the app installed, where a file is signed by the team its text names. */
function signatures(over: Partial<AppSignatures> = {}): AppSignatures {
  const appPath = "/Applications/Calendar Pro.app";
  return {
    appPathOf: () => Promise.resolve(appPath),
    isFile: () => Promise.resolve(true),
    isSignedBy: (file, team) =>
      Promise.resolve(
        file === appPath
          ? team === TEAM
          : fs.existsSync(file) &&
              fs.readFileSync(file, "utf8") === `signed by ${team}`,
      ),
    platform: "darwin",
    signerOf: () => Promise.resolve({ developer: "Example", teamId: TEAM }),
    ...over,
  };
}

let dir: string;
const served = new Map<string, Buffer>();
const fetched = vi.fn((url: string) => {
  const bytes = served.get(url);
  const response = new Response(bytes && new Uint8Array(bytes), {
    status: bytes ? 200 : 404,
  });
  Object.defineProperty(response, "url", { value: url });
  return Promise.resolve(response);
});

beforeEach(() => {
  dir = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "app-bundle-")),
    "calendar",
  );
  served.clear();
  fetched.mockClear();
  vi.stubGlobal("fetch", fetched);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function start(
  listed: AppBundle,
  over: Partial<Parameters<typeof appBundleProgram>[0]> = {},
) {
  return appBundleProgram({
    appName: "calendar",
    dir,
    listed,
    signatures: signatures(),
    ...over,
  });
}

/** What is in the server folder, but for the record. */
const folders = () =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((name) => name !== "bundle.json")
    : [];

describe("a server the directory lists", () => {
  it("is downloaded once, with the files beside it, and started from there after", async () => {
    const bytes = bundle();
    served.set(URL_1, bytes);

    const first = await start(listing(bytes));

    expect(first).toEqual({ path: expect.stringContaining(dir) });
    const program = "path" in first ? first.path : "";
    expect(fs.readFileSync(program, "utf8")).toBe(SIGNED);
    expect(
      fs.readFileSync(path.join(path.dirname(program), "tools.json"), "utf8"),
    ).toBe("{}");
    expect(await start(listing(bytes))).toEqual(first);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it("is downloaded once for two starts at the same moment", async () => {
    const bytes = bundle();
    served.set(URL_1, bytes);

    const [one, two] = await Promise.all([
      start(listing(bytes)),
      start(listing(bytes)),
    ]);

    expect(one).toEqual(two);
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  // Only the program is signed, so the checksum is what holds the rest.
  it("is refused when any file beside the program is not the listed one", async () => {
    served.set(URL_1, bundle({ "dist/tools.json": '{"changed":true}' }));

    expect(await start(listing(bundle()))).toEqual({
      error: expect.stringContaining("SHA-256"),
    });
    expect(folders()).toEqual([]);
  });

  it("replaces the version here once the directory lists another, and keeps it when that one fails", async () => {
    const old = bundle();
    served.set(URL_1, old);
    const first = await start(listing(old));
    const [folder] = folders();

    const next = bundle({ "dist/tools.json": '{"version":2}' });
    const url = "https://downloads.example.com/calendar.2.mcpb";
    expect(await start(listing(next, { url }))).toEqual({
      error: expect.stringContaining("404"),
    });
    expect(folders()).toEqual([folder]);
    expect(await start(listing(old))).toEqual(first);

    served.set(url, next);
    expect(await start(listing(next, { url }))).toEqual({
      path: expect.not.stringContaining(folder ?? ""),
    });
    expect(folders()).toHaveLength(1);
  });

  it("is refused when a file in it would land outside its folder", async () => {
    const bytes = bundle({ "../../outside.txt": "x" });
    served.set(URL_1, bytes);

    expect(await start(listing(bytes))).toEqual({
      error: expect.stringContaining("outside its folder"),
    });
    expect(folders()).toEqual([]);
    expect(fs.readdirSync(path.dirname(dir))).toEqual(["calendar"]);
  });

  it("is not downloaded for an app another developer signed", async () => {
    const bytes = bundle();
    served.set(URL_1, bytes);

    expect(await start(listing(bytes, { teamId: "ZZZZZ99999" }))).toEqual({
      error: expect.stringContaining("not signed by the developer"),
    });
    expect(fetched).not.toHaveBeenCalled();
  });
});

it("downloads a program again when the one here was changed", async () => {
  const bytes = bundle();
  served.set(URL_1, bytes);
  const first = await start(listing(bytes));
  fs.writeFileSync("path" in first ? first.path : "", "changed");

  const again = await start(listing(bytes));

  expect(fs.readFileSync("path" in again ? again.path : "", "utf8")).toBe(
    SIGNED,
  );
  expect(fetched).toHaveBeenCalledTimes(2);
});

it.each([
  ["that is not installed", { appPathOf: () => Promise.resolve(undefined) }],
  [
    "a chat's commands could have written",
    {
      appPathOf: () =>
        Promise.resolve("/Users/mac-user/Downloads/Calendar Pro.app"),
    },
  ],
  ["with no signature", { signerOf: () => Promise.resolve(undefined) }],
  ["on another system", { platform: "linux" as const }],
])("downloads nothing for an app %s", async (_case, over) => {
  const bytes = bundle();
  served.set(URL_1, bytes);

  expect(await start(listing(bytes), { signatures: signatures(over) })).toEqual(
    { error: expect.any(String) },
  );
  expect(fetched).not.toHaveBeenCalled();
});
