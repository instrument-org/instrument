import { mirrorUrl } from "../pinned-download";
import { OFFICE_MANIFEST } from "./manifest.generated";

/** Where TDF keeps every build at an address that never moves. */
export const OFFICE_ARCHIVE_URL =
  "https://downloadarchive.documentfoundation.org/libreoffice/old";

/** TDF's Developer ID team, which signs and notarizes the Mac builds. */
export const TDF_TEAM_ID = "7P5S3ZLCN7";

type PinnedFile = { bytes: number; file: string; sha256: string };

export type OfficeArtifact = {
  /** TDF's own build, downloaded where the mirror has no repack. */
  original: PinnedFile & {
    /** The folder under the version's, as the archive lays it out. */
    folder: string;
  };
  /**
   * The same programs with what the app never uses left out
   * (`scripts/repack-office.ts`), a third to over half of the size.
   */
  repack: PinnedFile;
};

/** The pinned build, `26.2.7.3`. */
export const OFFICE_VERSION: string = OFFICE_MANIFEST.version;

/**
 * The release line a build belongs to, `26.2`: an install of the person's
 * own at or above it is used instead of downloading.
 */
export function officeMajor(version: string): string {
  return version.split(".").slice(0, 2).join(".");
}

/** Whether `version` is the pinned release line or a later one. */
export function atLeastPinnedMajor(
  version: string,
  pinned = OFFICE_VERSION,
): boolean {
  const have = officeMajor(version).split(".").map(Number);
  const want = officeMajor(pinned).split(".").map(Number);
  if (have.length < 2 || have.some((part) => !Number.isFinite(part))) {
    return false;
  }
  const [haveYear = 0, haveMonth = 0] = have;
  const [wantYear = 0, wantMonth = 0] = want;
  return haveYear !== wantYear ? haveYear > wantYear : haveMonth >= wantMonth;
}

/** The pinned artifact for a platform and architecture, if TDF builds one. */
export function officeArtifact(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): OfficeArtifact | undefined {
  const target = `${platform}-${arch}`;
  return Object.entries(OFFICE_MANIFEST.artifacts).find(
    ([key]) => key === target,
  )?.[1];
}

/** Where the mirror keeps a repack. */
export function repackUrl(
  repack: OfficeArtifact["repack"],
  version = OFFICE_VERSION,
): string {
  return mirrorUrl("libreoffice", version, repack.file);
}

/** Where TDF's archive keeps an original. */
export function originalUrl(
  original: OfficeArtifact["original"],
  version = OFFICE_VERSION,
): string {
  return `${OFFICE_ARCHIVE_URL}/${version}/${original.folder}/${original.file}`;
}
