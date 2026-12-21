import { describe, expect, it } from "vitest";

import { isWebAppAddress } from "./app-address";
import { AppManifestSchema } from "./manifest";

describe("isWebAppAddress", () => {
  it.each([
    ["https://example.com", true],
    ["http://example.com", false],
    ["http://localhost:3000", true],
    ["http://homeassistant.local:8123", true],
    ["http://HomeAssistant.local.:8123", true],
    ["http://10.1.2.3", true],
    ["http://172.16.0.4", true],
    ["http://172.31.0.4", true],
    ["http://172.32.0.4", false],
    ["http://192.168.1.20:8123", true],
    ["http://169.254.7.7", true],
    ["http://[fe80::1]:8123", true],
    ["http://[fd12:3456::1]", true],
    ["http://[2001:db8::1]", false],
    ["http://8.8.8.8", false],
    // Public names that only look local.
    ["http://192.168.1.20.example.com", false],
    ["http://10.example.com", false],
    ["http://nas.local.example.com", false],
    ["http://fd12.example.com", false],
    ["http://user:secret@192.168.1.20", false],
    ["ftp://192.168.1.20", false],
    ["homeassistant.local:8123", false],
  ])("%s is %s", (address, expected) => {
    expect(isWebAppAddress(address)).toBe(expected);
  });
});

describe("an app on plain http on the local network", () => {
  const url = "http://homeassistant.local:8123";

  it.each([
    ["web", { type: "web", url }, true],
    ["mcp", { auth: { kind: "bearer" }, type: "mcp", url }, false],
    [
      "api",
      { auth: { kind: "bearer" }, test: { path: "/" }, type: "api", url },
      false,
    ],
  ])("as a %s app", (_, manifest, accepted) => {
    expect(AppManifestSchema.safeParse(manifest).success).toBe(accepted);
  });
});
