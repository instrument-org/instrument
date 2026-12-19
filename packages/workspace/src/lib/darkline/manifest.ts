/**
 * The pinned Darkline command-line build, from the release's own
 * `manifest-cli.json`: https://github.com/anomalyco/darkline/releases/tag/v1.0.0
 */
export const DARKLINE_VERSION = "1.0.0";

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
const ARTIFACTS: Record<string, DarklineArtifact> = {
  "darwin-arm64": {
    bytes: 16_888_538,
    file: "darkline-1.0.0-darwin-arm64.tar.gz",
    packed: true,
    sha256: "b5b771923794de5df647fe51e138a9bbdaf6f77ac873db79df81f0dd1cb5a167",
  },
  "darwin-x64": {
    bytes: 19_055_582,
    file: "darkline-1.0.0-darwin-x64.tar.gz",
    packed: true,
    sha256: "870fdbc8f7517fc0f05a6cef80f1704d8204b0a4945a0251838dfd1adc9af21e",
  },
  "linux-arm64": {
    bytes: 17_794_550,
    file: "darkline-1.0.0-linux-arm64-musl.tar.gz",
    packed: true,
    sha256: "f218d2dc5476b85c3bb3a52ce386aa9da93d95f1de04ccc7823c9fb3aec38047",
  },
  "linux-x64": {
    bytes: 19_574_738,
    file: "darkline-1.0.0-linux-x64-musl.tar.gz",
    packed: true,
    sha256: "46f26ca487a02bcac24546d24b4f83806b8bd731798dd3d6dd6608b8665b18e0",
  },
  "win32-arm64": {
    bytes: 38_052_280,
    file: "darkline-1.0.0-windows-arm64.exe",
    packed: false,
    sha256: "dd2121f6a13fa4c4483e513758af4c740a75e7b9534e35e0f1edb3c6122db5e9",
  },
  "win32-x64": {
    bytes: 46_472_120,
    file: "darkline-1.0.0-windows-x64.exe",
    packed: false,
    sha256: "008bba811afa6405256fb69909079ba2b24edc3afe9168743d0b8b60244096f7",
  },
};

/** The pinned artifact for a platform and architecture, if one is built. */
export function darklineArtifact(
  platform: NodeJS.Platform = process.platform,
  arch: string = process.arch,
): DarklineArtifact | undefined {
  return ARTIFACTS[`${platform}-${arch}`];
}

export function darklineDownloadUrl(artifact: DarklineArtifact): string {
  return `${RELEASE_URL}/${artifact.file}`;
}
