// Kept apart from the gateway's setup (`ai-gateway.ts`), which loads the
// gateway package's root: what reaches a model imports only this, and main's
// startup reaches some of it (`apps/studio/scripts/startup-imports.test.ts`).
type Fetch = typeof globalThis.fetch;

let installed: Fetch | undefined;

/** Installs the gateway `aiGatewayFetch` reaches, or takes it away. */
export function setAIGatewayFetch(fetch: Fetch | undefined): void {
  installed = fetch;
}

/**
 * The fetch every model call goes through, to the gateway the workspace
 * installed (`setAIGatewayFetch`). A call made before one is installed is
 * refused as a network failure would be.
 */
export const aiGatewayFetch: Fetch = (input, init) =>
  installed
    ? installed(input, init)
    : Promise.reject(new TypeError("The model gateway is not running"));
