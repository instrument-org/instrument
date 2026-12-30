import { adoptLoginShellPath } from "../../../login-shell-path";
import { type InboxHandlers } from "./handlers";

/** What main tells the host of how it set itself up (`process-setup.ts`). */
export const hostSetupInbox = {
  /** The login shell answered: `path` is the PATH programs run with now (`programSearchPath`). */
  programSearchPath: ({ path }: { path: string }) => {
    adoptLoginShellPath(path);
  },
} satisfies InboxHandlers;
