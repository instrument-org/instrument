// The Darkline release Studio ships, and the hashes that pin it.
// scripts/download-darkline.ts checks a download against them. A new release
// takes them from its SHA256SUMS, with the license texts in
// `licenses/darkline/` refreshed from its tag. The bundled skills are tested
// against the same release in their own repo, which verify-darkline.test.ts
// holds the two to.

/**
 * The anomalyco/darkline release, without the `v` its tag starts with. Never
 * below 1.5.21: earlier ones can leave redacted content in the file where one
 * picture is shown twice, and report it verified.
 */
export const DARKLINE_VERSION = "1.6.1";

export type DarklineTarget =
  | "darwin-arm64"
  | "darwin-x64"
  | "linux-arm64"
  | "linux-x64"
  | "win32-arm64"
  | "win32-x64";

/**
 * Each target's release asset and its SHA-256 as published: a tarball
 * holding the one program, or on Windows the program itself. Linux takes
 * the static musl build, which runs on any distribution.
 */
export const DARKLINE_ASSETS: Record<
  DarklineTarget,
  { asset: string; sha256: string }
> = {
  "darwin-arm64": {
    asset: `darkline-${DARKLINE_VERSION}-darwin-arm64.tar.gz`,
    sha256: "60ec6b025ccc115d4522be054f3ca8b57c48f0726eb47f9c8864ea9ad9713adc",
  },
  "darwin-x64": {
    asset: `darkline-${DARKLINE_VERSION}-darwin-x64.tar.gz`,
    sha256: "bd87c7a640a6565a6439b6ad81a5f0baa3defd89d8061ee8b9fec633ce5ca05e",
  },
  "linux-arm64": {
    asset: `darkline-${DARKLINE_VERSION}-linux-arm64-musl.tar.gz`,
    sha256: "eff0d0c0cb50be2607e721da387a673dbd8d85d7b920e548014e89500855a005",
  },
  "linux-x64": {
    asset: `darkline-${DARKLINE_VERSION}-linux-x64-musl.tar.gz`,
    sha256: "a413dc9b99a9f639074f5c3c3f01b0ced2051f8272c2bfb1d252924f3c8c36ff",
  },
  "win32-arm64": {
    asset: `darkline-${DARKLINE_VERSION}-windows-arm64.exe`,
    sha256: "d87fd1323826b8070965b9b6ab399ceab5851cfe06f8a653b16eaab832760fee",
  },
  "win32-x64": {
    asset: `darkline-${DARKLINE_VERSION}-windows-x64.exe`,
    sha256: "c8a1a7b631592f6c85e9dbd5542df843c5e90007dcf05a7a6579802e35d41135",
  },
};

export function darklineTarget(platform: string, arch: string): DarklineTarget {
  const target = `${platform}-${arch}`;
  if (!Object.hasOwn(DARKLINE_ASSETS, target)) {
    throw new Error(`No Darkline build for ${target}`);
  }
  // Checked against the table's keys just above.
  return target as DarklineTarget;
}

/** The program's name in `resources/darkline/`. */
export function darklineProgram(platform: string): string {
  return platform === "win32" ? "darkline.exe" : "darkline";
}
