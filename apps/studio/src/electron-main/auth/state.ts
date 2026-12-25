let authServerPort: null | number = null;

const portListeners = new Set<() => void>();

export function getAuthServerPort() {
  return authServerPort;
}

export function setAuthServerPort(port: number) {
  authServerPort = port;
  for (const listener of portListeners) {
    listener();
  }
}

/** Tells `listener` each time the callback server binds a port; answers the unsubscribe. */
export function onAuthServerPort(listener: () => void): () => void {
  portListeners.add(listener);
  return () => {
    portListeners.delete(listener);
  };
}
