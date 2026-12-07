/**
 * Writes the winget manifests for a published stable release from the
 * templates in `apps/studio/winget/`, for submitting the package to
 * microsoft/winget-pkgs by hand. Every later release goes through
 * `.github/workflows/winget.yml`, which builds on the manifests already in
 * winget-pkgs instead (docs/architecture/releasing.md).
 *
 *   node scripts/winget-manifests.ts --tag v2.1.0 [--out <dir>]
 *
 * Reads the published release from the GitHub API, which needs no token, takes
 * the Setup's SHA-256 from the digest GitHub keeps for each asset, and writes
 * `<out>/manifests/o/OldHabit/Instrument/<version>/`, the folder
 * `komac submit` and `wingetcreate submit` take.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";

const REPOSITORY = "instrument-org/instrument";
const TEMPLATES = path.resolve(import.meta.dirname, "..", "winget");
const STABLE_TAG = /^v(\d+\.\d+\.\d+)$/;

/** Puts the values in a template's `$NAME` placeholders. */
export function fillTemplate(
  template: string,
  values: Partial<Record<string, string>>,
): string {
  return template.replaceAll(/\$([A-Z0-9_]+)/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) {
      throw new Error(`No value for $${name}`);
    }
    return value;
  });
}

/** The version a stable tag names; a prerelease never goes to winget. */
export function stableVersion(tag: string): string {
  const version = STABLE_TAG.exec(tag)?.[1];
  if (version === undefined) {
    throw new Error(`${tag} is not a stable release tag (vX.Y.Z)`);
  }
  return version;
}

type Release = {
  assets: {
    browser_download_url: string;
    digest: string | null;
    name: string;
  }[];
  draft: boolean;
  prerelease: boolean;
  published_at: string;
};

async function main() {
  const { values } = parseArgs({
    options: { out: { type: "string" }, tag: { type: "string" } },
  });
  if (values.tag === undefined) {
    throw new Error("--tag is required, such as --tag v2.1.0");
  }
  const version = stableVersion(values.tag);
  const response = await fetch(
    `https://api.github.com/repos/${REPOSITORY}/releases/tags/${values.tag}`,
    { headers: { Accept: "application/vnd.github+json" } },
  );
  if (!response.ok) {
    throw new Error(
      `No published release for ${values.tag} (${response.status}); a stable release is a draft until someone publishes it`,
    );
  }
  // GitHub's REST payload, read for the fields above.
  const release = (await response.json()) as Release;
  if (release.draft || release.prerelease) {
    throw new Error(`${values.tag} is a draft or a prerelease`);
  }
  const name = `Instrument-win-${version}-x64-Setup.exe`;
  const setup = release.assets.find((asset) => asset.name === name);
  const sha256 = setup?.digest?.match(/^sha256:([0-9a-f]{64})$/)?.[1];
  if (setup === undefined || sha256 === undefined) {
    throw new Error(`${values.tag} has no ${name} with a SHA-256 digest`);
  }

  const out = path.join(
    path.resolve(values.out ?? path.join(tmpdir(), "winget")),
    "manifests/o/OldHabit/Instrument",
    version,
  );
  mkdirSync(out, { recursive: true });
  for (const file of readdirSync(TEMPLATES)) {
    const filled = fillTemplate(
      readFileSync(path.join(TEMPLATES, file), "utf8"),
      {
        INSTALLER_SHA256: sha256.toUpperCase(),
        INSTALLER_URL: setup.browser_download_url,
        RELEASE_DATE: release.published_at.slice(0, 10),
        VERSION: version,
      },
    );
    writeFileSync(path.join(out, file), filled);
  }
  console.log(out);
}

if (import.meta.main) {
  await main();
}
