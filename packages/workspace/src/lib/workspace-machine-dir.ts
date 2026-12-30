import { type AbsolutePath } from "../schemas/paths";
import { workspacePlaces } from "./workspace-places";

/**
 * This computer's own folder for the workspace
 * (`WorkspacePlaces.workspaceMachineDir`).
 */
export function workspaceMachineDir(): AbsolutePath {
  return workspacePlaces().workspaceMachineDir;
}
