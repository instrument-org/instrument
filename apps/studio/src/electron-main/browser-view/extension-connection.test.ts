import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { openPathOnComputer } from "../lib/open-path";
import {
  checkExtensionConnection,
  openDesktopApp,
} from "./extension-connection";

/** Registry keys and their default values, as `reg query` finds them. */
const registry = vi.hoisted(() => new Map<string, string>());

vi.mock("./log", () => ({ log: { info: vi.fn(), warn: vi.fn() } }));
vi.mock("../lib/open-path", () => ({ openPathOnComputer: vi.fn() }));
vi.mock(import("node:child_process"), async (importOriginal) => ({
  ...(await importOriginal()),
  // `reg query <key> /ve`, the one program the module runs this way.
  execFile: ((
    _file: string,
    [, key]: string[],
    done: (error: Error | null, output?: { stdout: string }) => void,
  ) => {
    const value = key === undefined ? undefined : registry.get(key);
    if (value === undefined) {
      done(
        new Error("The system was unable to find the specified registry key"),
      );
    } else {
      done(null, {
        stdout: `\r\n${key}\r\n    (Default)    REG_SZ    ${value}\r\n`,
      });
    }
  }) as unknown as typeof import("node:child_process").execFile,
}));

const ONE_PASSWORD = "aeblfdkhhhdcdjpifhhbdiojplfjncoa";
const originalPlatform = process.platform;

afterEach(() => {
  vi.restoreAllMocks();
  vi.mocked(openPathOnComputer).mockReset();
  registry.clear();
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: originalPlatform,
  });
});

it.runIf(process.platform === "darwin")(
  "finds a desktop app's helper on a Mac that has its manifest only for another Chromium browser",
  async () => {
    const home = await fs.mkdtemp(path.join(os.tmpdir(), "no-chrome-home-"));
    vi.spyOn(os, "homedir").mockReturnValue(home);
    expect(await checkExtensionConnection(ONE_PASSWORD)).toBe("no-app");

    // A helper that answers any message as 1Password's does a browser it
    // has not been told to trust, framed as native messaging frames it.
    const helper = path.join(home, "helper.sh");
    const refusal = "BrowserVerificationFailed";
    await fs.writeFile(
      helper,
      `#!/bin/sh\nprintf '\\${refusal.length.toString(8).padStart(3, "0")}\\000\\000\\000${refusal}'\n`,
      { mode: 0o755 },
    );
    const hosts = path.join(
      home,
      "Library/Application Support/Google/Chrome Beta/NativeMessagingHosts",
    );
    await fs.mkdir(hosts, { recursive: true });
    await fs.writeFile(
      path.join(hosts, "com.1password.1password.json"),
      JSON.stringify({
        allowed_origins: [`chrome-extension://${ONE_PASSWORD}/`],
        path: helper,
      }),
    );
    expect(await checkExtensionConnection(ONE_PASSWORD)).toBe("refused");
  },
);

it("finds a desktop app on Windows from Edge's registry key and a helper named from the manifest's folder", async () => {
  Object.defineProperty(process, "platform", {
    configurable: true,
    value: "win32",
  });
  // 1Password's manifest on Windows, which names its helper with no folder.
  const app = await fs.mkdtemp(path.join(os.tmpdir(), "windows-app-"));
  const manifest = path.join(app, "browser_support_manifest_chrome.json");
  await fs.writeFile(
    manifest,
    JSON.stringify({
      allowed_origins: [`chrome-extension://${ONE_PASSWORD}/`],
      path: "1Password-BrowserSupport.exe",
    }),
  );
  registry.set(
    "HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts\\com.1password.1password",
    manifest,
  );

  await openDesktopApp(ONE_PASSWORD);

  expect(vi.mocked(openPathOnComputer).mock.calls).toEqual([
    [path.join(app, "1Password.exe")],
  ]);
});
