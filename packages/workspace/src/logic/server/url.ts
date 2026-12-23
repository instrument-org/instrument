import { DEFAULT_APPS_SERVER_PORT } from "./constants";

let LAST_PORT: number = DEFAULT_APPS_SERVER_PORT;

export function getWorkspaceServerPort() {
  return LAST_PORT;
}

export function setWorkspaceServerPort(port: number) {
  LAST_PORT = port;
}
