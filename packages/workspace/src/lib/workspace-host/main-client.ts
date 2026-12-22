import { type MainClient } from "./main-contract";

let client: MainClient | undefined;

/**
 * Sets how the workspace reaches main's services: over the host's link to
 * main in the host process, or in main's own process
 * (`mainClientInProcess`), set before anything reaches them.
 */
export function setMainClient(next: MainClient): void {
  client = next;
}

/** Main's services, as `setMainClient` set them; throws before then. */
export function mainClient(): MainClient {
  if (!client) {
    throw new Error("Main's services were reached before they were set");
  }
  return client;
}
