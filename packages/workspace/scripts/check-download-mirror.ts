// Says which pinned files (the LibreOffice builds, the ad-blocking scripts, and
// the speech models, with the licenses the last two are passed on under) are
// missing from Instrument's download mirror. The app falls back to the original
// host for a missing one, so this warns rather than fails. The "Sync download
// mirror" workflow uploads what it lists (`--json` prints each missing file's
// bucket key, original URL and SHA-256 for it); the internal repo's
// `pnpm mirror check` covers the Python builds uv resolves. The voice Listen and
// `speak` use is listed too.
//
//   pnpm --filter @instrument-org/workspace script:check-download-mirror [--json]

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

import SCRIPTS from "../../../apps/studio/src/electron-main/browser-view/content-blocking-scripts.json";
import {
  ghosteryScriptsUrl,
  SCRIPTS_FOLDER,
} from "../../../apps/studio/src/electron-main/browser-view/content-blocking-sources";
import { speechFileUrls } from "../src/lib/speech/download";
import { speechFiles } from "../src/lib/speech/release";
import { OFFICE_MANIFEST } from "../src/lib/office/manifest.generated";
import { repackUrls } from "./lib/office-repack";
import { OFFICE_SOURCES } from "./lib/office-sources.generated";
import { mirrorUrl } from "../src/lib/pinned-download";
import {
  SPEECH_MODEL_IDS,
  SPEECH_MODELS,
  type SpeechModelId,
} from "../src/lib/speech-model";
import {
  speechModelDownloadUrls,
  speechModelMirrorUrl,
} from "../src/lib/speech-model-urls";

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

/** A text a download's license asks for beside it, from this repository. */
function notice(folder: string, name: string, mirror: string): Pinned {
  const file = path.resolve(
    import.meta.dirname,
    "../../../apps/studio/licenses",
    folder,
    name,
  );
  return {
    mirror,
    origin: pathToFileURL(file).href,
    sha256: createHash("sha256").update(readFileSync(file)).digest("hex"),
  };
}

function scriptsNotice(name: string): Pinned {
  return notice(
    SCRIPTS_FOLDER,
    name,
    mirrorUrl(SCRIPTS_FOLDER, SCRIPTS.commit, name),
  );
}

function modelNotice(id: SpeechModelId, name: string): Pinned {
  return notice(
    SPEECH_MODELS[id].license,
    name,
    speechModelMirrorUrl(id, name),
  );
}

// In the order they are uploaded: LibreOffice is never there without its
// source, nor the scripts and the models without their notices.
const files = [
  // The model's license is the first of these.
  ...speechFiles().map((file) => pinned(speechFileUrls(file), file.sha256)),
  ...OFFICE_SOURCES.map(({ file, sha256, url }) => ({
    mirror: mirrorUrl("libreoffice", OFFICE_MANIFEST.version, file),
    origin: url,
    sha256,
  })),
  ...Object.values(OFFICE_MANIFEST.artifacts).map((artifact) =>
    pinned(repackUrls(artifact), artifact.repack.sha256),
  ),
  scriptsNotice("LICENSE.txt"),
  scriptsNotice("SOURCE.txt"),
  {
    mirror: mirrorUrl(SCRIPTS_FOLDER, SCRIPTS.commit, "resources.json"),
    origin: ghosteryScriptsUrl(SCRIPTS.commit),
    sha256: SCRIPTS.sha256,
  },
  ...SPEECH_MODEL_IDS.flatMap((id) => [
    modelNotice(id, "LICENSE"),
    modelNotice(id, "NOTICE"),
    pinned(speechModelDownloadUrls(id), SPEECH_MODELS[id].sha256),
  ]),
];

const missing: (Pinned & { status: number })[] = [];
for (const file of files) {
  const response = await fetch(file.mirror, { method: "HEAD" });
  if (!response.ok) {
    missing.push({ ...file, status: response.status });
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
  console.log(`All ${files.length} pinned files are on the mirror.`);
} else {
  console.log(
    `${missing.length} of ${files.length} pinned files are not on the mirror; run the "Sync download mirror" workflow:`,
  );
  for (const { mirror, status } of missing) {
    console.log(`  ${mirror} (${status})`);
  }
}
