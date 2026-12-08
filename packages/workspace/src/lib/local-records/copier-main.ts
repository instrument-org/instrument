import { runCopier } from "./copier";
import {
  CopierStartSchema,
  type FromCopier,
  ToCopierSchema,
} from "./copier-protocol";
import { openCopierDatabase } from "./sent-positions";

/**
 * The copier's process: the app's own binary run as Node, on macOS through
 * `instrument-records-copier run`, which turned off downloading on read
 * first, so a read of a file the sync service evicted fails at once
 * (`copier.ts`). Started by the main process with an IPC channel and the
 * start as its one argument; it ends when the main process does.
 */

const start = CopierStartSchema.parse(JSON.parse(process.argv[2] ?? ""));

const send = (message: FromCopier) => {
  if (process.connected) {
    process.send?.(message);
  }
};
const describe = (error: unknown) =>
  error instanceof Error ? (error.stack ?? error.message) : String(error);
const onError = (error: unknown) => {
  send({ message: describe(error), t: "error" });
};
process.on("uncaughtException", onError);
process.on("unhandledRejection", onError);
// The main process is gone, or let go of this one.
process.on("disconnect", () => {
  process.exit(0);
});

// Opened, and tried again until it opens, by the copier: another process
// may hold the file a while at launch, and main moves an unreadable one
// aside.
const { workspaceDbFile } = start;
const database = workspaceDbFile
  ? () => openCopierDatabase(workspaceDbFile)
  : undefined;

runCopier(
  start,
  {
    close: () => undefined,
    onMessage: (listener) => {
      process.on("message", (message: unknown) => {
        const parsed = ToCopierSchema.safeParse(message);
        if (parsed.success) {
          listener(parsed.data);
        }
      });
    },
    send,
  },
  { ...(database && { database }), onError },
);
