import { mirrorUrl } from "../pinned-download";

/**
 * The pinned Darkline command-line build, from the release's own
 * `manifest-cli.json`: https://github.com/anomalyco/darkline/releases/tag/v1.1.1
 */
export const DARKLINE_VERSION = "1.1.1";

const RELEASE_URL = `https://github.com/anomalyco/darkline/releases/download/v${DARKLINE_VERSION}`;

export type DarklineArtifact = {
  bytes: number;
  file: string;
  /** A `.tar.gz` holding the program, or the program itself. */
  packed: boolean;
  sha256: string;
};

/**
 * By `${platform}-${arch}`. Linux takes the static musl build, which runs
 * on any distribution and is a third the size of the glibc one.
 */
export const DARKLINE_ARTIFACTS: Record<string, DarklineArtifact> = {
  "darwin-arm64": {
    bytes: 19_656_724,
    file: "darkline-1.1.1-darwin-arm64.tar.gz",
    packed: true,
    sha256: "33f3a89f8540cbf5b3b756a9337548aa8001d04f638a4431d333a011f80a2514",
  },
  "darwin-x64": {
    bytes: 21_926_601,
    file: "darkline-1.1.1-darwin-x64.tar.gz",
    packed: true,
    sha256: "daf1273e042279023679015dca5619855936ff7ef29025fed45516a95a23d973",
  },
  "linux-arm64": {
    bytes: 21_854_694,
    file: "darkline-1.1.1-linux-arm64-musl.tar.gz",
    packed: true,
    sha256: "2a741ec575347c7781ba2503b00ed2dac5bef365aee1fdf0088c82b265611fcb",
  },
  "linux-x64": {
    bytes: 23_531_538,
    file: "darkline-1.1.1-linux-x64-musl.tar.gz",
    packed: true,
    sha256: "32fec2ba03943ac55e4f3c43a0b60ad9eed8ed6f9e2238e8b20e47758bc91138",
  },
  "win32-arm64": {
    bytes: 43_406_776,
    file: "darkline-1.1.1-windows-arm64.exe",
    packed: false,
    sha256: "99b822697b1f5f689c6f1cd61386525b820d83878e72cd85b4b26586e5b19836",
  },
  "win32-x64": {
    bytes: 52_795_832,
    file: "darkline-1.1.1-windows-x64.exe",
    packed: false,
    sha256: "fdf7dfda5f79d1f9ba4e83d78b10edb40ec6002ca1ddd45e12a31a7bcd625301",
  },
};

/** The pinned artifact for a platform and architecture, if one is built. */
export function darklineArtifact(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): DarklineArtifact | undefined {
  return DARKLINE_ARTIFACTS[`${platform}-${arch}`];
}

/** Instrument's mirror of the artifact, then the release it was published in. */
export function darklineDownloadUrls(artifact: DarklineArtifact): string[] {
  return [
    mirrorUrl("darkline", DARKLINE_VERSION, artifact.file),
    `${RELEASE_URL}/${artifact.file}`,
  ];
}
