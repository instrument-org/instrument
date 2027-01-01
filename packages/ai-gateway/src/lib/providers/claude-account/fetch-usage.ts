import { type ClaudeCodeSession } from "./session";

type RateLimits = Awaited<
  ReturnType<ClaudeCodeSession["usage"]>
>["rate_limits"];

/**
 * How much of the Claude account is used, by window, as the CLI reports it: the
 * account's whole use, including outside this app.
 */
export interface ClaudeAccountUsage {
  windows: {
    label: string;
    /** When the window starts over, as an ISO date. */
    resetsAt: string | undefined;
    /** Percent of the window used, 0 to 100. */
    used: number;
  }[];
}

/**
 * Read the plan's usage from a short-lived CLI process. Loaded on demand, so
 * nothing that imports the gateway's index pulls in the Agent SDK.
 */
export async function fetchClaudeAccountUsage({
  configDir,
  executablePath,
}: {
  configDir: string | undefined;
  executablePath: string;
}): Promise<ClaudeAccountUsage> {
  const { ClaudeCodeSession, loadAgentSdk } = await import("./session");
  await loadAgentSdk();
  const session = new ClaudeCodeSession(
    "usage",
    {
      builtInTools: [],
      configDir,
      effort: undefined,
      executablePath,
      modelId: "default",
      systemPrompt: "",
      tools: [],
    },
    () => {},
  );
  try {
    return { windows: usageWindows((await session.usage()).rate_limits) };
  } finally {
    session.close();
  }
}

/**
 * The limits Claude Code reports a use of, each labeled. Opus's and Sonnet's
 * weeks have fields of their own, apart from the list of models limited by
 * the week, which can name them too.
 */
export function usageWindows(
  limits: Partial<NonNullable<RateLimits>> | null | undefined,
): ClaudeAccountUsage["windows"] {
  const byModel = limits?.model_scoped ?? [];
  const isListed = (name: string) =>
    byModel.some(({ display_name: listed }) => listed.startsWith(name));
  return [
    { label: "5-hour", window: limits?.five_hour },
    { label: "Weekly", window: limits?.seven_day },
    ...(isListed("Opus")
      ? []
      : [{ label: "Opus weekly", window: limits?.seven_day_opus }]),
    ...(isListed("Sonnet")
      ? []
      : [{ label: "Sonnet weekly", window: limits?.seven_day_sonnet }]),
    ...byModel.map((window) => ({
      label: `${window.display_name} weekly`,
      window,
    })),
  ].flatMap(({ label, window }) =>
    window?.utilization === null || window?.utilization === undefined
      ? []
      : [
          {
            label,
            resetsAt: window.resets_at ?? undefined,
            used: window.utilization,
          },
        ],
  );
}
