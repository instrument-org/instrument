export type WorkspaceServerParentEvent =
  | { type: "workspaceServer.error"; value: { error: Error } }
  | { type: "workspaceServer.started"; value: { port: number } };

export type WorkspaceServerParentRef = {
  send: (event: WorkspaceServerParentEvent) => void;
};
