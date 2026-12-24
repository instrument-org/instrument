export const PROVIDERS_PATH = "/providers";

// The conversation a request belongs to, forwarded to our own provider only.
export const CLIENT_SESSION_ID_HEADER = "x-client-session-id";

// The session whose turn a request to our own provider is, where the header
// above names the chat a task shares a cache with. Never forwarded.
export const CLIENT_TURN_SESSION_ID_HEADER = "x-client-turn-session-id";
