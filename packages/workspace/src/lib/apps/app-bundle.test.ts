import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { zipOf } from "../office/zip";
import { appBundleProgram, bundleUpdateSettled } from "./app-bundle";
import { type AppSignatures } from "./app-program";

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
  files: Record<string, Buffer | string> = {},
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
/** What each address has, `bytes` with the tag that tells its version. */
const served = new Map<string, { bytes: Buffer | string; etag?: string }>();
const fetched = vi.fn((url: string, init?: RequestInit) => {
  const found = served.get(url);
  const response = new Response(
    found && init?.method !== "HEAD"
      ? new Uint8Array(Buffer.from(found.bytes))
      : null,
    {
      headers: found?.etag === undefined ? {} : { etag: found.etag },
      status: found ? 200 : 404,
    },
  );
  Object.defineProperty(response, "url", { value: url });
  return Promise.resolve(response);
});

/** The addresses a bundle was downloaded from, in order. */
const downloads = () =>
  fetched.mock.calls.flatMap(([url, init]) =>
    init?.method !== "HEAD" && url.endsWith(".mcpb") ? [url] : [],
  );

beforeEach(() => {
  dir = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "app-bundle-")),
    "calendar",
  );
  served.clear();
  fetched.mockClear();
  vi.stubGlobal("fetch", fetched);
  vi.useFakeTimers({ toFake: ["Date"] });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** Starts the server and waits out any look for a newer one that began. */
async function start(
  over: Partial<Parameters<typeof appBundleProgram>[0]> = {},
) {
  const started = await appBundleProgram({
    appName: "calendar",
    bundleId: "com.example.calendar",
    dir,
    isListed: true,
    signatures: signatures(),
    url: URL_1,
    ...over,
  });
  // The path is good when it is given, whatever an update does meanwhile.
  await bundleUpdateSettled(dir);
  return started;
}

/** What the program at a started server's path is beside. */
function toolsOf(started: Awaited<ReturnType<typeof start>>): string {
  return "path" in started
    ? fs.readFileSync(
        path.join(path.dirname(started.path), "tools.json"),
        "utf8",
      )
    : started.error;
}

/** What is in the server folder, but for the record. */
const folders = () =>
  fs.existsSync(dir)
    ? fs.readdirSync(dir).filter((name) => name !== "bundle.json")
    : [];

const DAY_MS = 24 * 60 * 60 * 1000;
const aDayPasses = () => vi.setSystemTime(Date.now() + DAY_MS);

it("is downloaded once, with the files beside it, and started from there after", async () => {
  served.set(URL_1, { bytes: bundle({ "assets/guide.txt": "guide" }) });

  const [first, second] = await Promise.all([start(), start()]);

  expect(second).toEqual(first);
  const program = "path" in first ? first.path : "";
  expect(fs.readFileSync(program, "utf8")).toBe(SIGNED);
  expect(toolsOf(first)).toBe("{}");
  expect(fs.existsSync(path.join(program, "../../assets/guide.txt"))).toBe(
    true,
  );
  expect(await start()).toEqual(first);
  expect(downloads()).toEqual([URL_1]);
});

describe("a newer version", () => {
  const next = (version: number) => ({
    bytes: bundle({ "dist/tools.json": `{"version":${version}}` }),
    etag: `v${version}`,
  });

  it("is looked for once a day and used from the start after", async () => {
    served.set(URL_1, next(1));
    await start();
    served.set(URL_1, next(2));

    expect(toolsOf(await start())).toBe('{"version":1}');
    expect(downloads()).toHaveLength(1);

    aDayPasses();
    // A start that was given the version here can still run it.
    expect(toolsOf(await start())).toBe('{"version":1}');
    expect(toolsOf(await start())).toBe('{"version":2}');

    aDayPasses();
    await start();
    expect(downloads()).toHaveLength(2);
  });

  it.each([
    ["the download fails", { bytes: "not a bundle", etag: "v2" }],
    [
      "another developer signed it",
      { bytes: bundle({ [PROGRAM]: "signed by ZZZZZ99999" }), etag: "v2" },
    ],
    [
      "it needs an interpreter",
      {
        bytes: bundle({}, { server: { entry_point: "a.js", type: "node" } }),
        etag: "v2",
      },
    ],
    ["the address is gone", undefined],
  ])("leaves the one here in use when %s", async (_case, broken) => {
    served.set(URL_1, next(1));
    const first = await start();
    if (broken) {
      served.set(URL_1, broken);
    } else {
      served.delete(URL_1);
    }
    aDayPasses();

    await start();
    const tries = downloads().length;

    expect(await start()).toEqual(first);
    expect(toolsOf(first)).toBe('{"version":1}');
    expect(folders()).toHaveLength(1);
    // Refused once, it is not downloaded again until the next look.
    expect(downloads()).toHaveLength(tries);
  });

  it("is found from a new address once the directory gives one", async () => {
    served.set(URL_1, next(1));
    await start();
    const url = "https://example.org/calendar.mcpb";
    served.set(url, next(2));

    await start({ url });

    expect(toolsOf(await start({ url }))).toBe('{"version":2}');
  });

  it("is not looked for at every start when a new address has the version here", async () => {
    served.set(URL_1, next(1));
    await start();
    const url = "https://example.org/calendar.mcpb";
    served.set(url, next(1));
    await start({ url });
    fetched.mockClear();

    await start({ url });

    expect(fetched).not.toHaveBeenCalled();
  });
});

describe("a file of a GitHub release", () => {
  const release = (version: string, name = `cal2.${version}.mcpb`) =>
    `https://github.com/example/cal/releases/download/v${version}/${name}`;
  const LATEST = "https://api.github.com/repos/example/cal/releases/latest";
  const publish = (...urls: string[]) => {
    for (const url of urls) {
      served.set(url, {
        bytes: bundle({ "dist/tools.json": JSON.stringify(url) }),
      });
    }
    served.set(LATEST, {
      bytes: JSON.stringify({
        assets: urls.map((url) => ({
          browser_download_url: url,
          digest: `sha256:${url}`,
          name: path.basename(url),
        })),
      }),
    });
  };

  it("is the same file of the latest release", async () => {
    publish(
      release("1.10.0", "cal2-windows.1.10.0.mcpb"),
      release("1.10.0"),
      release("1.10.0", "SHA256SUMS"),
    );

    const url = release("1.2.0");
    expect(toolsOf(await start({ url }))).toBe(
      JSON.stringify(release("1.10.0")),
    );

    publish(release("2.0"));
    aDayPasses();
    await start({ url });
    expect(toolsOf(await start({ url }))).toBe(JSON.stringify(release("2.0")));
  });

  it("is the one at its own address while GitHub does not say which is latest", async () => {
    const url = release("1.2.0");
    served.set(url, { bytes: bundle() });

    expect(toolsOf(await start({ url }))).toBe("{}");
  });
});

describe("an address a chat gave", () => {
  it("has only the program and its data unpacked", async () => {
    served.set(URL_1, { bytes: bundle({ "dist/run.sh": "echo hi" }) });

    const started = await start({ isListed: false });

    expect(
      fs.readdirSync(path.dirname("path" in started ? started.path : "")),
    ).toEqual(["calendar-mcp", "tools.json"]);
  });
});

it.each([
  [
    "its program is signed by someone else",
    bundle({ [PROGRAM]: "signed by ZZZZZ99999" }),
    "not signed by Calendar Pro's developer",
  ],
  [
    "it has other code its developer did not sign",
    bundle({ "dist/extra.dylib": Buffer.from("cffaedfe", "hex") }),
    "not signed by Calendar Pro's developer",
  ],
  [
    "it is run by an interpreter, which no signature covers",
    bundle({}, { server: { entry_point: "server.js", type: "node" } }),
    "signed program",
  ],
  [
    "its program is outside it",
    bundle({}, { server: { entry_point: "../../sh", type: "binary" } }),
    "names no program inside itself",
  ],
  [
    "its program is not in it",
    bundle({}, { server: { entry_point: "dist/other", type: "binary" } }),
    "does not have the server",
  ],
  [
    "a file in it would land outside its folder",
    bundle({ "../../outside.txt": "x" }),
    "outside its folder",
  ],
])("is refused when %s, leaving nothing behind", async (_case, bytes, why) => {
  served.set(URL_1, { bytes });

  expect(await start()).toEqual({ error: expect.stringContaining(why) });
  expect(folders()).toEqual([]);
  expect(fs.readdirSync(path.dirname(dir))).toEqual(["calendar"]);
});

it("is not started for another app than the one it was checked against", async () => {
  served.set(URL_1, { bytes: bundle() });
  await start();

  expect(
    await start({
      bundleId: "com.example.notes",
      signatures: signatures({
        signerOf: () => Promise.resolve({ teamId: "OTHER12345" }),
      }),
    }),
  ).toEqual({ error: expect.stringContaining("no developer signature") });
});

it("downloads a program again when the one here was changed", async () => {
  served.set(URL_1, { bytes: bundle() });
  const first = await start();
  fs.writeFileSync("path" in first ? first.path : "", "changed");

  const again = await start();

  expect(fs.readFileSync("path" in again ? again.path : "", "utf8")).toBe(
    SIGNED,
  );
  expect(downloads()).toHaveLength(2);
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
  [
    "changed since its developer signed it",
    { isSignedBy: () => Promise.resolve(false) },
  ],
  ["on another system", { platform: "linux" as const }],
])("downloads nothing for an app %s", async (_case, over) => {
  served.set(URL_1, { bytes: bundle() });

  expect(await start({ signatures: signatures(over) })).toEqual({
    error: expect.any(String),
  });
  expect(fetched).not.toHaveBeenCalled();
});
