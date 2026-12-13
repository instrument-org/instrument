import { rpcClient, type RPCOutput } from "@/client/rpc/client";

import { spokenMessage, toast } from "./toast";
import { isWindows } from "./utils";

/** One zip being extracted, as main tells every window of it. */
export type ZipExtraction =
  RPCOutput["files"]["live"]["extractions"] extends AsyncIterable<
    (infer Each)[]
  >
    ? Each
    : never;

/** Whether a file is a zip, the one archive the app lists and extracts. */
export function isZipName(name: string) {
  return /\.zip$/i.test(name);
}

/**
 * Whether double-clicking a zip in Files opens it like a folder, in the same
 * tab, as Windows' File Explorer does. On a Mac, as in the Finder, and on
 * Linux, as in GNOME's Files, it extracts beside itself instead.
 */
export function zipOpensInPlace() {
  return isWindows();
}

function nameOf(hostPath: string) {
  return hostPath.slice(
    Math.max(hostPath.lastIndexOf("/"), hostPath.lastIndexOf("\\")) + 1,
  );
}

/**
 * Extracts a zip beside itself, in the app, and resolves to what it made:
 * null when the computer had no extractor and opened it in its default app,
 * `"encrypted"` for a password-protected zip the app cannot open, and
 * undefined when it was canceled or failed, which is said in a toast.
 * `onStart` hears where it is expected to land as soon as it starts.
 */
export async function extractZip(
  hostPath: string,
  {
    onStart,
  }: {
    onStart?: (expected: { destination: string; isFolder: boolean }) => void;
  } = {},
): Promise<
  "encrypted" | null | undefined | { isFolder: boolean; path: string }
> {
  try {
    const events = await rpcClient.files.extract.call({ path: hostPath });
    for await (const event of events) {
      if (event.state === "started") {
        onStart?.(event);
      } else if (event.state === "done") {
        return event;
      } else if (event.state === "canceled") {
        return undefined;
      } else if (event.state === "encrypted") {
        return "encrypted";
      } else {
        return null;
      }
    }
    return undefined;
  } catch (error) {
    toast.error(`Couldn’t extract “${nameOf(hostPath)}”`, {
      cause: error,
      description: spokenMessage(error, ["EXTRACT_FAILED"]),
    });
    return undefined;
  }
}

/** Stops extracting a zip, wherever it was started from; what it had unpacked is deleted. */
export function cancelZipExtraction(hostPath: string) {
  rpcClient.files.cancelExtract
    .call({ path: hostPath })
    .catch((error: unknown) => {
      toast.error("Couldn’t stop extracting", { cause: error });
    });
}
