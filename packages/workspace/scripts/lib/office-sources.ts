import { writeFileSync } from "node:fs";
import path from "node:path";

/** One archive of source code, and its publisher's address for it. */
export type OfficeSource = { file: string; sha256: string; url: string };

/** LibreOffice's own code, the words its Windows build is translated with, and its dictionaries. */
const OWN = [
  "libreoffice",
  "libreoffice-translations",
  "libreoffice-dictionaries",
];

/**
 * The libraries and fonts in TDF's build whose only license is the GPL or the
 * LGPL (its `LICENSE.html` says which), as its `download.lst` names them.
 * Those want their source offered where the programs are, and a link to it
 * elsewhere is enough for the rest.
 */
const OTHERS = [
  "FONT_CULMUS",
  "FONT_LIBERATION_NARROW",
  "GPGME",
  // The report engine for Base, in Java: a dozen libraries.
  "JFREEREPORT_\\w+",
  "LIBASSUAN",
  "LIBGPGERROR",
  "LPSOLVE",
  "MARIADB_CONNECTOR_C",
  "POPPLER",
  "POPPLER_DATA",
];

async function textAt(url: string): Promise<string> {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`${url}: ${response.status}`);
  }
  return response.text();
}

/** Reads from The Document Foundation where a version's source is and its SHA-256s. */
export async function findOfficeSources(
  version: string,
): Promise<OfficeSource[]> {
  const release = version.split(".").slice(0, 3).join(".");
  const own = OWN.map(async (name) => {
    const file = `${name}-${version}.tar.xz`;
    const url = `https://download.documentfoundation.org/libreoffice/src/${release}/${file}`;
    const sha256 = (await textAt(`${url}.sha256`)).trim().split(/\s+/)[0] ?? "";
    return { file, sha256, url };
  });
  const list = await textAt(
    `https://raw.githubusercontent.com/LibreOffice/core/libreoffice-${version}/download.lst`,
  );
  const others = OTHERS.flatMap((name) => {
    const found = [
      ...list.matchAll(new RegExp(`^(${name})_TARBALL := (\\S+)$`, "gm")),
    ];
    if (found.length === 0) {
      throw new Error(`download.lst names no ${name}`);
    }
    return found.map(([, key = "", file = ""]) => ({
      file,
      sha256:
        new RegExp(`^${key}_SHA256SUM := (\\S+)$`, "m").exec(list)?.[1] ?? "",
      url: `https://dev-www.libreoffice.org/src/${file}`,
    }));
  });
  const sources = [...(await Promise.all(own)), ...others];
  for (const { file, sha256, url } of sources) {
    if (!/^[\w.-]+$/.test(file) || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw new Error(`${url}: no file name or SHA-256`);
    }
  }
  return sources;
}

/** Writes them to `office-sources.generated.ts`, beside this file. */
export function writeOfficeSources(sources: readonly OfficeSource[]): void {
  const file = path.resolve(import.meta.dirname, "office-sources.generated.ts");
  writeFileSync(
    file,
    `// Written by \`pnpm --filter @instrument-org/workspace script:refresh-office-manifest <version>\`.

export const OFFICE_SOURCES = ${JSON.stringify(sources, null, 2)} as const;
`,
  );
  console.log(`Wrote ${file}`);
}
