/** Thrown by a call to the workspace made before it started. */
export class WorkspaceNotStartedError extends Error {
  constructor() {
    super("The workspace was asked for before it started");
    this.name = "WorkspaceNotStartedError";
  }
}
