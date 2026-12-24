// Says which pinned downloads (the Darkline and LibreOffice builds, and the
// speech model with the license it is passed on under) are missing from
// Instrument's download mirror. The app falls back to the original host for
// a missing one, so this warns rather than fails. The "Sync download mirror"
// workflow uploads what it lists (`--json` prints each missing file's
// bucket key, original URL and SHA-256 for it); the internal repo's
// `pnpm mirror check` also covers the Python builds uv resolves.
//
//   pnpm --filter @instrument-org/workspace script:check-download-mirror [--json]

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import {
  DARKLINE_ARTIFACTS,
  darklineDownloadUrls,
} from "../src/lib/darkline/manifest";
import { OFFICE_MANIFEST } from "../src/lib/office/manifest.generated";
import { officeDownloadUrls } from "../src/lib/office/manifest";
import {
  SPEECH_MODEL,
  speechModelDownloadUrls,
  speechModelMirrorUrl,
} from "../src/lib/speech-model";

type Pinned = { mirror: string; origin: string; sha256: string };

function pinned(urls: string[], sha256: string): Pinned {
  const [mirror, origin] = urls;
  if (mirror === undefined || origin === undefined) {
    throw new Error(
      `Expected a mirror and an original URL, got ${urls.join(", ")}`,
    );
  }
  return { mirror, origin, sha256 };
}

/** The license files the app ships with the model, uploaded from this checkout. */
function modelLicense(file: string): Pinned {
  const origin = new URL(
    `../../../apps/studio/licenses/parakeet/${file}`,
    import.meta.url,
  );
  return {
    mirror: speechModelMirrorUrl(file),
    origin: origin.href,
    sha256: createHash("sha256").update(readFileSync(origin)).digest("hex"),
  };
}

const downloads = [
  ...Object.values(DARKLINE_ARTIFACTS).map((artifact) =>
    pinned(darklineDownloadUrls(artifact), artifact.sha256),
  ),
  ...Object.values(OFFICE_MANIFEST.artifacts).map((artifact) =>
    pinned(officeDownloadUrls(artifact), artifact.sha256),
  ),
  // The license first, so the model is never there without it.
  modelLicense("LICENSE"),
  modelLicense("NOTICE"),
  pinned(speechModelDownloadUrls(), SPEECH_MODEL.sha256),
];

const missing: (Pinned & { status: number })[] = [];
for (const download of downloads) {
  const response = await fetch(download.mirror, { method: "HEAD" });
  if (!response.ok) {
    missing.push({ ...download, status: response.status });
  }
}

if (process.argv.includes("--json")) {
  console.log(
    JSON.stringify(
      missing.map(({ mirror, origin, sha256 }) => ({
        key: decodeURIComponent(new URL(mirror).pathname.slice(1)),
        origin,
        sha256,
      })),
    ),
  );
} else if (missing.length === 0) {
  console.log(`All ${downloads.length} pinned downloads are on the mirror.`);
} else {
  console.log(
    `${missing.length} of ${downloads.length} pinned downloads are not on the mirror; run the "Sync download mirror" workflow:`,
  );
  for (const { mirror, status } of missing) {
    console.log(`  ${mirror} (${status})`);
  }
}
