// Whether the workspace has booted, so its apps can be read by code that
// runs outside any RPC context that would carry the config.
let appsReadable = false;

export function appsReady(): boolean {
  return appsReadable;
}

export function rememberAppsReady(): void {
  appsReadable = true;
}
