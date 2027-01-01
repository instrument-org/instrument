import { writeFileSync } from "node:fs";
import path from "node:path";

import { type OfficeArtifact } from "../../src/lib/office/manifest";

/** Writes the pinned LibreOffice builds to `src/lib/office/manifest.generated.ts`. */
export function writeOfficeManifest(
  version: string,
  artifacts: Record<string, OfficeArtifact>,
): void {
  const file = path.resolve(
    import.meta.dirname,
    "../../src/lib/office/manifest.generated.ts",
  );
  writeFileSync(
    file,
    `// Written by \`pnpm --filter @instrument-org/workspace script:refresh-office-manifest <version>\`,
// which reads each original's size and hash from TDF's archive, and
// \`script:repack-office --pin\`, which makes the repacks.

export const OFFICE_MANIFEST = ${JSON.stringify({ artifacts, version }, null, 2)} as const;
`,
  );
  console.log(`Wrote ${file}; run \`pnpm fix\` to format it.`);
}
