import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";

import { checkExtensionConnection } from "./extension-connection";

vi.mock("./log", () => ({ log: { info: vi.fn(), warn: vi.fn() } }));
vi.mock("../lib/open-path", () => ({ openPathOnComputer: vi.fn() }));

const ONE_PASSWORD = "aeblfdkhhhdcdjpifhhbdiojplfjncoa";

afterEach(() => {
  vi.restoreAllMocks();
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
