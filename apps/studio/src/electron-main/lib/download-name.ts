import path from "node:path";
import { z } from "zod";

/**
 * The code in the name of the file this app was installed from, which the
 * website gives a download started on a shared page:
 * `Instrument-<code>.dmg` on a Mac, `Instrument-<code>-Setup.exe` on Windows.
 * Pure readings of what the system says about that file; `page-after-setup.ts`
 * asks for them.
 */

/** A name as the website gives it, with what a browser adds to a second copy: ` (1)`, `(1)`, `-2` or ` 2`. */
const DOWNLOAD_NAME =
  /^Instrument-([a-z2-7]{10})(?:(?: ?\(\d+\)|[ -]\d+)?\.dmg|-Setup(?: ?\(\d+\)|[ -]\d+)?\.exe)$/;

/** The code in a downloaded file's name, or nothing for any other name. */
export function codeInDownloadName(name: string): string | undefined {
  return DOWNLOAD_NAME.exec(name)?.[1];
}

/** What is read of `hdiutil info`: each disk image open now, and where it is mounted. */
const DiskImagesSchema = z.object({
  images: z.array(
    z.object({
      "image-path": z.string().optional(),
      "system-entities": z
        .array(z.object({ "mount-point": z.string().optional() }))
        .optional(),
    }),
  ),
});

/**
 * The code in the name of a mounted disk image, from `hdiutil info` as JSON:
 * of several, the one the app is running from, else the one opened last. Read
 * by name alone, since looking inside a mounted disk is something macOS can
 * ask the person about.
 */
export function codeInDiskImages(
  json: string,
  appPath: string,
): string | undefined {
  const mounted = DiskImagesSchema.parse(JSON.parse(json)).images.flatMap(
    (image) => {
      const code = codeInDownloadName(
        path.posix.basename(image["image-path"] ?? ""),
      );
      const mounts = (image["system-entities"] ?? []).flatMap(
        (entity) => entity["mount-point"] ?? [],
      );
      return code === undefined || mounts.length === 0
        ? []
        : [{ code, mounts }];
    },
  );
  const runningFrom = mounted.find(({ mounts }) =>
    mounts.some((mount) => appPath.startsWith(`${mount}/`)),
  );
  return (runningFrom ?? mounted.at(-1))?.code;
}

/**
 * The code in the name of the installer that ran last, from the end of
 * Velopack's log: Setup writes `Location: "C:\\Users\\…\\<name>.exe"` there
 * each time it runs, the path quoted with its backslashes doubled, and the
 * app's own `Update.exe` writes the same line.
 */
export function codeInSetupLog(log: string): string | undefined {
  const ran = [...log.matchAll(/\bLocation: "(?:[^"\r\n]*\\)?([^"\\\r\n]+)"/g)]
    .flatMap(([, name]) => name ?? [])
    .findLast((name) => name.toLowerCase() !== "update.exe");
  return ran === undefined ? undefined : codeInDownloadName(ran);
}
