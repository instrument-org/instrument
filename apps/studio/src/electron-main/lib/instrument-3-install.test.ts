import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const {
  env,
  execFile,
  handOverKeychainItem,
  netFetch,
  publish,
  quit,
  requestQuitApproval,
  spawn,
} = vi.hoisted(() => ({
  env: { inApplications: true, temp: "" },
  execFile: vi.fn(),
  handOverKeychainItem: vi.fn(),
  netFetch: vi.fn<(url: string, init: RequestInit) => Promise<Response>>(),
  publish: vi.fn(),
  quit: vi.fn(),
  requestQuitApproval: vi.fn<() => Promise<boolean>>(),
  spawn: vi.fn(() => ({ unref: vi.fn() })),
}));

vi.mock("electron", () => ({
  app: {
    getPath: () => env.temp || os.tmpdir(),
    getVersion: () => "2.0.12",
    isInApplicationsFolder: () => env.inApplications,
    isPackaged: true,
    quit,
    runningUnderARM64Translation: false,
  },
  net: { fetch: netFetch },
}));
vi.mock("node:child_process", async (importOriginal) => ({
  ...(await importOriginal<typeof import("node:child_process")>()),
  execFile,
  spawn,
}));
vi.mock("./instrument-3", () => ({
  channelFeedUrl: () => "https://releases.instrument.work/mac/latest-mac.yml",
  checkInstrument3Feed: vi.fn(),
  instrument3Release: () => ({
    downloadUrl: "https://instrument.work/download",
    version: "3.0.0",
  }),
  readsInstrument3Feed: () => true,
}));
vi.mock("./keychain-handoff", () => ({
  handOverKeychainItem,
  INSTALL_LOG_NAME: "instrument-3-install.log",
}));
vi.mock("@/electron-main/rpc/publisher", () => ({ publisher: { publish } }));
vi.mock("@/electron-main/lib/quit", () => ({ requestQuitApproval }));
vi.mock("@/electron-main/lib/open-external", () => ({
  openExternal: vi.fn(),
}));
vi.mock("./electron-logger", () => ({
  createScopedLogger: () => ({ info: vi.fn(), warn: vi.fn() }),
}));

const {
  appBundleOf,
  downloadZip,
  feedZip,
  installLocationProblem,
  installScript,
  macArch,
  requirementProblem,
  teamIdentifier,
  verifyNewApp,
} = await import("./instrument-3-install");

const FEED_URL = "https://releases.instrument.work/mac/latest-mac.yml";

/** The merged feed `merge-mac-feeds.ts` writes. */
const MERGED = JSON.stringify({
  files: [
    {
      sha512: "arm-zip",
      size: 268_000_000,
      url: "Instrument-mac-3.0.0-arm64.zip",
    },
    { sha512: "arm-dmg", url: "Instrument-mac-3.0.0-arm64.dmg" },
    {
      sha512: "x64-zip",
      size: 270_000_000,
      url: "Instrument-mac-3.0.0-x64.zip",
    },
    { sha512: "x64-dmg", url: "Instrument-mac-3.0.0-x64.dmg" },
  ],
  path: "Instrument-mac-3.0.0-arm64.zip",
  sha512: "arm-zip",
  version: "3.0.0",
});

/** One leg's feed as electron-builder writes it. */
const YAML = `version: 3.0.1
files:
  - url: Instrument-mac-3.0.1-x64.zip
    sha512: x64-yaml
    size: 1234
  - url: Instrument-mac-3.0.1-x64.dmg
    sha512: x64-yaml-dmg
path: Instrument-mac-3.0.1-x64.zip
`;

describe("feedZip", () => {
  it.each([
    [
      "arm64 from the merged feed",
      MERGED,
      "arm64",
      "arm-zip",
      "Instrument-mac-3.0.0-arm64.zip",
    ],
    [
      "x64 from the merged feed",
      MERGED,
      "x64",
      "x64-zip",
      "Instrument-mac-3.0.0-x64.zip",
    ],
    [
      "x64 from electron-builder's YAML",
      YAML,
      "x64",
      "x64-yaml",
      "Instrument-mac-3.0.1-x64.zip",
    ],
  ] as const)("picks %s", (_case, text, arch, sha512, file) => {
    expect(feedZip(text, FEED_URL, arch)).toMatchObject({
      sha512,
      url: `https://releases.instrument.work/mac/${file}`,
    });
  });

  it.each([
    ["no arm64 zip in a one-leg feed", YAML, "arm64"],
    ["an error page", "<html>Not found</html>", "x64"],
    ["a feed with no files", '{"version":"3.0.0"}', "x64"],
  ] as const)("finds nothing in %s", (_case, text, arch) => {
    expect(feedZip(text, FEED_URL, arch)).toBeUndefined();
  });

  it("carries the feed's version and size", () => {
    expect(feedZip(YAML, FEED_URL, "x64")).toEqual({
      sha512: "x64-yaml",
      size: 1234,
      url: "https://releases.instrument.work/mac/Instrument-mac-3.0.1-x64.zip",
      version: "3.0.1",
    });
  });

  it.each([
    [{ arch: "arm64", translated: false }, "arm64"],
    [{ arch: "x64", translated: true }, "arm64"],
    [{ arch: "x64", translated: false }, "x64"],
  ])("reads %o as %s", (environment, arch) => {
    expect(macArch(environment)).toBe(arch);
  });
});

describe("installLocationProblem", () => {
  const writable = () => true;

  it.each([
    ["/Applications/Instrument.app", true, writable, undefined],
    [
      "/private/var/folders/xy/T/AppTranslocation/1234/d/Instrument.app",
      false,
      writable,
      "macOS runs it translocated, from /private/var/folders/xy/T/AppTranslocation/1234/d/Instrument.app",
    ],
    [
      "/Users/mac-user/Downloads/Instrument.app",
      false,
      writable,
      "/Users/mac-user/Downloads/Instrument.app isn't in an Applications folder",
    ],
    [
      "/Applications/Instrument.app",
      true,
      (folder: string) => folder !== "/Applications",
      "/Applications isn't writable",
    ],
    [
      "/Applications/Instrument.app",
      true,
      (folder: string) => folder === "/Applications",
      "/Applications/Instrument.app isn't writable",
    ],
    [undefined, true, writable, "it isn't running from an app bundle"],
  ])("%s: %s", (bundle, inApplicationsFolder, canWrite, problem) => {
    expect(
      installLocationProblem({ bundle, canWrite, inApplicationsFolder }),
    ).toBe(problem);
  });

  it("finds the bundle an executable runs from", () => {
    expect(
      appBundleOf("/Applications/Instrument.app/Contents/MacOS/Instrument"),
    ).toBe("/Applications/Instrument.app");
    expect(appBundleOf("/usr/local/bin/electron")).toBeUndefined();
  });
});

const TEAM = "ABCDE12345";
const DESIGNATED = `designated => identifier "com.oldhabit.instrument" and anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] /* exists */ and certificate leaf[field.1.2.840.113635.100.6.1.13] /* exists */ and certificate leaf[subject.OU] = ${TEAM}`;

describe("verification", () => {
  it("reads the team from codesign", () => {
    expect(
      teamIdentifier(
        `Executable=/Applications/Instrument.app/Contents/MacOS/Instrument\nIdentifier=com.finalpoint.instrument\nTeamIdentifier=${TEAM}\n`,
      ),
    ).toBe(TEAM);
    expect(teamIdentifier("TeamIdentifier=not set\n")).toBeUndefined();
  });

  it.each([
    ["3.0's identifier and our team", DESIGNATED, undefined],
    [
      "2.x's identifier",
      DESIGNATED.replace("com.oldhabit", "com.finalpoint"),
      "its designated requirement names identifier com.finalpoint.instrument",
    ],
    [
      "another team",
      DESIGNATED.replace(TEAM, "ZZZZZ99999"),
      "its designated requirement names team ZZZZZ99999",
    ],
    [
      "an ad-hoc signature",
      'designated => cdhash H"0123456789abcdef"',
      "its designated requirement names identifier none",
    ],
    [
      "a requirement without Apple's anchor",
      'designated => identifier "com.oldhabit.instrument"',
      "its designated requirement doesn't need an Apple-issued certificate",
    ],
    ["nothing", "", "it has no designated requirement"],
  ])("judges %s", (_case, output, problem) => {
    expect(requirementProblem(output, TEAM)).toBe(problem);
  });

  /** codesign, spctl and plutil as a signed 3.0.0 answers them. */
  const signedRun = (overrides: Record<string, () => never> = {}) =>
    vi.fn(async (file: string, args: string[]) => {
      const key = `${path.basename(file)} ${args[0] ?? ""}`;
      overrides[key]?.();
      switch (key) {
        case "codesign -dv": {
          return { stderr: `TeamIdentifier=${TEAM}\n`, stdout: "" };
        }
        case "codesign -d": {
          return { stderr: "Executable=…\n", stdout: `${DESIGNATED}\n` };
        }
        case "plutil -extract": {
          return { stderr: "", stdout: "3.0.0\n" };
        }
        default: {
          return { stderr: "", stdout: "" };
        }
      }
    });

  const verify = (run: ReturnType<typeof signedRun>, version = "3.0.0") =>
    verifyNewApp({
      newApp: "/tmp/w/unpacked/Instrument.app",
      run,
      runningApp: "/Applications/Instrument.app",
      version,
    });

  it("accepts a signed, notarized 3.0 from our team, after running every check", async () => {
    const run = signedRun();
    expect(await verify(run)).toBeUndefined();
    expect(run.mock.calls).toMatchInlineSnapshot(`
      [
        [
          "/usr/bin/codesign",
          [
            "-dv",
            "--verbose=2",
            "/Applications/Instrument.app",
          ],
        ],
        [
          "/usr/bin/codesign",
          [
            "--verify",
            "--deep",
            "--strict",
            "-R=identifier "com.oldhabit.instrument" and anchor apple generic and certificate leaf[subject.OU] = "ABCDE12345"",
            "/tmp/w/unpacked/Instrument.app",
          ],
        ],
        [
          "/usr/sbin/spctl",
          [
            "--assess",
            "--type",
            "execute",
            "/tmp/w/unpacked/Instrument.app",
          ],
        ],
        [
          "/usr/bin/codesign",
          [
            "-d",
            "-r-",
            "/tmp/w/unpacked/Instrument.app",
          ],
        ],
        [
          "/usr/bin/plutil",
          [
            "-extract",
            "CFBundleShortVersionString",
            "raw",
            "-o",
            "-",
            "/tmp/w/unpacked/Instrument.app/Contents/Info.plist",
          ],
        ],
      ]
    `);
  });

  const failure = (stderr: string) => () => {
    throw Object.assign(new Error("Command failed"), { stderr });
  };

  it.each([
    [
      "a broken signature",
      {
        "codesign --verify": failure("a sealed resource is missing or invalid"),
      },
      "its signature didn't verify: a sealed resource is missing or invalid",
    ],
    [
      "an app Gatekeeper refuses",
      { "spctl --assess": failure("rejected") },
      "Gatekeeper refused it: rejected",
    ],
  ])("refuses %s", async (_case, overrides, problem) => {
    expect(await verify(signedRun(overrides))).toBe(problem);
  });

  it("refuses a version other than the feed's", async () => {
    expect(await verify(signedRun(), "3.0.1")).toBe(
      "it is version 3.0.0, and the feed lists 3.0.1",
    );
  });

  it("refuses everything when this build has no team", async () => {
    const run = vi.fn(async () => ({
      stderr: "TeamIdentifier=not set\n",
      stdout: "",
    }));
    expect(await verify(run)).toBe("this build isn't signed by a team");
    expect(run).toHaveBeenCalledOnce();
  });
});

describe("downloadZip", () => {
  const body = Buffer.from("the new app");
  const sha512 = createHash("sha512").update(body).digest("base64");
  let work: string | undefined;
  afterEach(() => {
    if (work) fs.rmSync(work, { force: true, recursive: true });
  });

  const download = (expected: string) => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), "instrument-3-test-"));
    const file = path.join(work, "app.zip");
    const promise = downloadZip({
      fetchImpl: async () => new Response(body),
      file,
      signal: new AbortController().signal,
      zip: {
        sha512: expected,
        size: body.length,
        url: "https://x/a.zip",
        version: "3.0.0",
      },
    });
    return { file, promise };
  };

  it("keeps a zip whose sha512 is the feed's", async () => {
    const { file, promise } = download(sha512);
    await promise;
    expect(fs.readFileSync(file)).toEqual(body);
  });

  it("refuses one whose sha512 isn't", async () => {
    await expect(download("other").promise).rejects.toThrow(
      `its sha512 is ${sha512}, and the feed published other`,
    );
  });
});

describe("background download and install", () => {
  const zipBody = Buffer.from("the new app's zip");
  const feed = JSON.stringify({
    files: ["arm64", "x64"].map((arch) => ({
      sha512: createHash("sha512").update(zipBody).digest("base64"),
      url: `Instrument-mac-3.0.0-${arch}.zip`,
    })),
    version: "3.0.0",
  });
  const realExecPath = process.execPath;
  let root = "";

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), "instrument-3-flow-"));
    env.temp = path.join(root, "temp");
    env.inApplications = true;
    const bundle = path.join(root, "Applications", "Instrument.app");
    fs.mkdirSync(path.join(bundle, "Contents", "MacOS"), { recursive: true });
    fs.mkdirSync(env.temp);
    process.execPath = path.join(bundle, "Contents", "MacOS", "Instrument");
    netFetch.mockReset().mockImplementation(async (url) =>
      url.endsWith(".zip") ? new Response(zipBody) : new Response(feed),
    );
    // ditto unpacks an app; codesign, spctl and plutil answer as for a
    // signed 3.0.0 from this build's team.
    execFile
      .mockReset()
      .mockImplementation(
        (
          file: string,
          args: string[],
          _options: unknown,
          callback: (error: Error | null, out?: object) => void,
        ) => {
          const key = `${path.basename(file)} ${args[0] ?? ""}`;
          if (key === "ditto -x") {
            fs.mkdirSync(path.join(args[3] ?? "", "Instrument.app"), {
              recursive: true,
            });
          }
          const stdout =
            key === "codesign -d"
              ? 'designated => identifier "com.oldhabit.instrument" and anchor apple generic and certificate leaf[subject.OU] = ABCDE12345\n'
              : key === "plutil -extract"
                ? "3.0.0\n"
                : "";
          const stderr =
            key === "codesign -dv" ? "TeamIdentifier=ABCDE12345\n" : "";
          callback(null, { stderr, stdout });
        },
      );
    handOverKeychainItem.mockReset().mockResolvedValue({
      outcome: "handed-over",
      output: "result: handed-over",
      settled: true,
    });
    requestQuitApproval.mockReset().mockResolvedValue(true);
    publish.mockReset();
    quit.mockReset();
    spawn.mockClear();
    return () => {
      process.execPath = realExecPath;
      fs.rmSync(root, { force: true, recursive: true });
    };
  });

  /** A fresh copy of the module, with nothing downloaded. */
  async function load() {
    vi.resetModules();
    return import("./instrument-3-install");
  }

  /** The new app the background download unpacked, once it is ready. */
  function unpackedApp() {
    const [work] = fs.readdirSync(env.temp);
    return path.join(env.temp, work ?? "", "unpacked", "Instrument.app");
  }

  it("readies the new app in the background, then hands over the keychain and quits into it", async () => {
    const install = await load();
    await install.prepareInstrument3();
    expect(install.instrument3InstallState()).toEqual({ type: "ready" });
    expect(netFetch.mock.calls.map(([url]) => url)).toEqual([
      "https://releases.instrument.work/mac/latest-mac.yml",
      expect.stringMatching(
        /^https:\/\/releases\.instrument\.work\/mac\/Instrument-mac-3\.0\.0-(arm64|x64)\.zip$/,
      ),
    ]);
    expect(handOverKeychainItem).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();

    await install.installInstrument3({ updaterStatus: "not-available" });
    expect(handOverKeychainItem).toHaveBeenCalledExactlyOnceWith({
      newApp: unpackedApp(),
    });
    expect(spawn).toHaveBeenCalledOnce();
    expect(quit).toHaveBeenCalledOnce();
    expect(install.instrument3InstallState()).toEqual({ type: "installing" });
    // The install downloads nothing more.
    expect(netFetch).toHaveBeenCalledTimes(2);
  });

  it("keeps the release offered when the download fails, and readies it on the next try", async () => {
    const install = await load();
    netFetch.mockRejectedValueOnce(new TypeError("fetch failed"));
    await install.prepareInstrument3();
    expect(install.instrument3InstallState()).toEqual({ type: "offered" });
    expect(publish).not.toHaveBeenCalled();
    expect(fs.readdirSync(env.temp)).toEqual([]);

    await install.prepareInstrument3();
    expect(install.instrument3InstallState()).toEqual({ type: "ready" });
  });

  it("keeps the release offered when the new app fails its checks", async () => {
    const install = await load();
    const answer = execFile.getMockImplementation();
    execFile.mockImplementation((file: string, args: string[], ...rest) => {
      if (path.basename(file) === "spctl") {
        const callback = rest.at(-1) as (error: Error) => void;
        callback(new Error("rejected"));
        return;
      }
      answer?.(file, args, ...rest);
    });
    await install.prepareInstrument3();
    expect(install.instrument3InstallState()).toEqual({ type: "offered" });
    expect(fs.readdirSync(env.temp)).toEqual([]);
  });

  it("goes straight to the fallback when the app can't be replaced where it is, before downloading", async () => {
    env.inApplications = false;
    const install = await load();
    await install.prepareInstrument3();
    expect(install.instrument3InstallState()).toEqual({ type: "failed" });
    expect(netFetch).not.toHaveBeenCalled();
    expect(publish).toHaveBeenCalledWith("instrument3.install", null);
  });

  it("does nothing on Restart to update before the new app is ready", async () => {
    const install = await load();
    await install.installInstrument3({ updaterStatus: "not-available" });
    expect(install.instrument3InstallState()).toEqual({ type: "offered" });
    expect(netFetch).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });

  it("stays ready when the person declines the quit", async () => {
    const install = await load();
    await install.prepareInstrument3();
    requestQuitApproval.mockResolvedValueOnce(false);
    await install.installInstrument3({ updaterStatus: "not-available" });
    expect(install.instrument3InstallState()).toEqual({ type: "ready" });
    expect(spawn).not.toHaveBeenCalled();
    expect(quit).not.toHaveBeenCalled();
  });

  it.each([
    ["a 2.x update is staged", "downloaded", undefined],
    [
      "the keychain handoff leaves its stash",
      "not-available",
      { outcome: "failed", output: "result: failed", settled: false },
    ],
  ])(
    "falls back without quitting when %s",
    async (_case, updaterStatus, handoff) => {
      const install = await load();
      await install.prepareInstrument3();
      if (handoff) {
        handOverKeychainItem.mockResolvedValueOnce(handoff);
      }
      await install.installInstrument3({ updaterStatus });
      expect(install.instrument3InstallState()).toEqual({ type: "failed" });
      expect(spawn).not.toHaveBeenCalled();
      expect(quit).not.toHaveBeenCalled();
    },
  );
});

describe("installScript", () => {
  it("swaps the apps once this process exits", () => {
    expect(
      installScript({
        backup:
          "/private/var/folders/xy/T/instrument-3-abc/Instrument 2.0.12.app",
        bundle: "/Applications/Instrument.app",
        logFile:
          "/Users/mac-user/Library/Application Support/Instrument/instrument-3-install.log",
        newApp:
          "/private/var/folders/xy/T/instrument-3-abc/unpacked/Instrument.app",
        pid: 4242,
        trash: "/Users/mac-user/.Trash/Instrument 2.0.12.app",
      }),
    ).toMatchInlineSnapshot(`
      "#!/bin/bash
      log() { printf '%s %s\\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" >> '/Users/mac-user/Library/Application Support/Instrument/instrument-3-install.log'; }
      app='/Applications/Instrument.app'
      new='/private/var/folders/xy/T/instrument-3-abc/unpacked/Instrument.app'
      backup='/private/var/folders/xy/T/instrument-3-abc/Instrument 2.0.12.app'
      trash='/Users/mac-user/.Trash/Instrument 2.0.12.app'
      log "waiting for 4242 to exit"
      for _ in $(seq 1 600); do
        kill -0 4242 2>/dev/null || break
        sleep 0.2
      done
      if kill -0 4242 2>/dev/null; then
        log "4242 is still running; leaving the app as it is"
        exit 1
      fi
      if ! mv "$app" "$backup"; then
        log "couldn't move the old app aside"
        open "$app"
        exit 1
      fi
      if ! mv "$new" "$app"; then
        log "couldn't move the new app in; putting the old one back"
        rm -rf "$app"
        mv "$backup" "$app"
        open "$app"
        exit 1
      fi
      log "installed the new app"
      open "$app" || log "couldn't open the new app"
      if [ -e "$trash" ]; then
        trash="\${trash%.app} $(date +%s).app"
      fi
      mv "$backup" "$trash" || log "left the old app at $backup"
      "
    `);
  });

  it("quotes a path with a quote in it", () => {
    expect(
      installScript({
        backup: "/b",
        bundle: "/Users/mac-user/Applications/Jo's Instrument.app",
        logFile: "/l",
        newApp: "/n",
        pid: 1,
        trash: "/t",
      }),
    ).toContain(`app='/Users/mac-user/Applications/Jo'\\''s Instrument.app'`);
  });
});
