/** Stable loopback paths used by the providers and the Instrument API. */
export const AUTH_CALLBACK_PATHS = {
  // OpenAI fixes the scheme, host and path of ChatGPT's redirect; only the
  // port may vary.
  chatgpt: "/auth/callback",
  instrument: "/auth/callback/instrument",
  openrouter: "/auth/callback/openrouter",
  app: "/auth/callback/app",
} as const;

/**
 * Where the website's buttons back to the app send the browser, which brings
 * the window forward.
 */
export const APP_OPEN_PATH = "/open";
