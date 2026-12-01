import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parse } from "yaml";

import { fillTemplate, stableVersion } from "./winget-manifests";

const templates = path.resolve(import.meta.dirname, "..", "winget");
const values = {
  INSTALLER_SHA256: "AB".repeat(32),
  INSTALLER_URL:
    "https://github.com/instrument-org/instrument/releases/download/v2.1.0/Instrument-win-2.1.0-x64-Setup.exe",
  VERSION: "2.1.0",
};

describe("winget manifests", () => {
  it.each(readdirSync(templates))("%s fills every placeholder", (file) => {
    const filled = fillTemplate(
      readFileSync(path.join(templates, file), "utf8"),
      values,
    );
    const manifest = parse(filled) as Record<string, unknown>;
    expect(manifest.PackageIdentifier).toBe("Finalpoint.Instrument");
    expect(manifest.PackageVersion).toBe("2.1.0");
    expect(filled).not.toMatch(/\$[A-Z]/);
  });

  it("refuses a placeholder it has no value for", () => {
    expect(() => fillTemplate("Url: $RELEASE_URL", values)).toThrow(
      "No value for $RELEASE_URL",
    );
  });

  it.each(["v2.1.0-beta.17", "v2.1.0-alpha.1", "2.1.0"])(
    "refuses %s",
    (tag) => {
      expect(() => stableVersion(tag)).toThrow("not a stable release tag");
    },
  );

  it("reads the version off a stable tag", () => {
    expect(stableVersion("v2.1.0")).toBe("2.1.0");
  });
});
