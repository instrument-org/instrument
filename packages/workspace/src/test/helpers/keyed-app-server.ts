const BUNDLE_ID = "com.example.stopwatch";

/**
 * Stopwatch, an invented Mac app whose server on this computer reads a key
 * the app shows in its settings, as a directory entry: the server is the
 * program inside the app, or a package that drives it.
 */
export function stopwatchEntry(server: "package" | "program") {
  return {
    authMethods: [{ label: "Stopwatch on this computer", type: "app_key" }],
    category: "tasks",
    description: "Timers in Stopwatch on this Mac.",
    domain: "stopwatch.example",
    interfaces: [
      {
        auth: "env:STOPWATCH_TOKEN",
        bundleId: BUNDLE_ID,
        keyName: "token",
        name: "Stopwatch MCP server",
        steps: [
          {
            action: { open: "https://stopwatch.example/download" },
            check: { app: BUNDLE_ID },
            text: "Install Stopwatch.",
          },
          {
            action: { openApp: BUNDLE_ID },
            text: "Copy the token in Stopwatch’s Settings.",
          },
        ],
        ...(server === "program"
          ? {
              format: "mcp-app",
              program: "Contents/MacOS/stopwatch-mcp",
              teamId: "EXAMPLE123",
            }
          : { format: "mcp-local", package: "stopwatch-mcp" }),
      },
    ],
    name: "Stopwatch",
    slug: "stopwatch",
    tagline: "Timers on your Mac.",
    tier: "listed",
  };
}
