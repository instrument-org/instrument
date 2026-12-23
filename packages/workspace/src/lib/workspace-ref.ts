import { type Workspace } from "./workspace";

// The one workspace per process, published the way the config is so a
// shell command running inside a tool call can reach what owns every
// session without it being threaded through the tool layer. Set by
// `attachChats` as the workspace starts.
let current: undefined | Workspace;

export function getWorkspaceRef(): Workspace {
  if (!current) {
    throw new Error("Workspace has not been created");
  }
  return current;
}

export function setWorkspaceRef(ref: Workspace): void {
  current = ref;
}
