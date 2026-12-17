import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIProviderConfigIdSchema } from "@instrument-org/shared";
import { afterAll, expect, it, vi } from "vitest";

import { fetchClaudeAccountModels } from "./models";
import { ClaudeCodeSession, loadAgentSdk } from "./session";
import { shippedClaudeCode } from "./shipped-claude-code";

// Lists the signed-in account's models with the Claude Code the app ships and
// counts the requests it sends to Anthropic, read from Claude Code's debug
// log. The app lists them every hour, so any request here is spent on the
// person's plan with no chat open. Only runs when asked: CLAUDE_ACCOUNT_LIVE=1.
const live = process.env.CLAUDE_ACCOUNT_LIVE === "1";
const executablePath = live ? shippedClaudeCode() : "";

const logs = mkdtempSync(join(tmpdir(), "claude-model-list-"));
let processes = 0;

// Each process Claude Code is started as writes its own debug log here.
vi.mock(import("@anthropic-ai/claude-agent-sdk"), async (importOriginal) => {
  const sdk = await importOriginal();
  return {
    ...sdk,
    query: ({ options, prompt }) => {
      processes += 1;
      return sdk.query({
        options: {
          ...options,
          debugFile: join(logs, `process-${processes}.log`),
        },
        prompt,
      });
    },
  };
});

afterAll(() => {
  rmSync(logs, { force: true, recursive: true });
});

/** The model requests a process's debug log records. */
function modelRequests(process: number) {
  const log = readFileSync(join(logs, `process-${process}.log`), "utf8");
  return log.match(/\[API REQUEST\] \/v1\/messages/g)?.length ?? 0;
}

it.runIf(live)(
  "lists the account's models without sending a model request",
  async () => {
    const listed = await fetchClaudeAccountModels({
      apiKey: "NOT_NEEDED",
      cacheIdentifier: "claude-account",
      executablePath,
      id: AIProviderConfigIdSchema.parse("claude-account"),
      type: "claude-account",
    });
    expect(listed.getOrThrow().length).toBeGreaterThan(0);
    expect(modelRequests(processes)).toBe(0);

    // The log does record one: switching to a full id sends a request, so a
    // zero above is not a log that stopped saying.
    await loadAgentSdk();
    const session = new ClaudeCodeSession(
      "models",
      {
        builtInTools: [],
        configDir: undefined,
        effort: undefined,
        executablePath,
        modelId: "default",
        systemPrompt: "",
        tools: [],
      },
      () => {},
    );
    try {
      await session.useModel("claude-haiku-5-5");
    } finally {
      session.close();
    }
    expect(modelRequests(processes)).toBeGreaterThan(0);
  },
  120_000,
);
