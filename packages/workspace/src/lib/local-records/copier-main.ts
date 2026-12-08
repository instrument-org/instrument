import { openWorkspaceDb } from "../workspace-db";
import { runCopier } from "./copier";
import {
  CopierStartSchema,
  type FromCopier,
  ToCopierSchema,
} from "./copier-protocol";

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

let database: ReturnType<typeof openWorkspaceDb>["database"] | undefined;
if (start.workspaceDbFile) {
  try {
    database = openWorkspaceDb(start.workspaceDbFile).database;
  } catch (error) {
    // The rows are kept in memory: a launch then compares each file whole.
    onError(error);
  }
}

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
