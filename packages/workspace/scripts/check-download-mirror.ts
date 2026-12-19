// Says which pinned Darkline and LibreOffice builds are missing from
// Instrument's download mirror. The app falls back to the original host for
// a missing one, so this warns rather than fails; the internal repo's
// `pnpm mirror sync` uploads what it lists, and its `pnpm mirror check`
// also covers the Python builds uv resolves.
//
//   pnpm --filter @instrument-org/workspace script:check-download-mirror

import {
  DARKLINE_ARTIFACTS,
  darklineDownloadUrls,
} from "../src/lib/darkline/manifest";
import { OFFICE_MANIFEST } from "../src/lib/office/manifest.generated";
import { officeDownloadUrls } from "../src/lib/office/manifest";

const mirrored = [
  ...Object.values(DARKLINE_ARTIFACTS).map(
    (artifact) => darklineDownloadUrls(artifact)[0],
  ),
  ...Object.values(OFFICE_MANIFEST.artifacts).map(
    (artifact) => officeDownloadUrls(artifact)[0],
  ),
].filter((url): url is string => url !== undefined);

const missing: string[] = [];
for (const url of mirrored) {
  const response = await fetch(url, { method: "HEAD" });
  if (!response.ok) {
    missing.push(`${url} (${response.status})`);
  }
}

if (missing.length === 0) {
  console.log(`All ${mirrored.length} pinned builds are on the mirror.`);
} else {
  console.log(
    `${missing.length} of ${mirrored.length} pinned builds are not on the mirror; run \`pnpm mirror sync\` in the internal repo:`,
  );
  for (const line of missing) {
    console.log(`  ${line}`);
  }
}
