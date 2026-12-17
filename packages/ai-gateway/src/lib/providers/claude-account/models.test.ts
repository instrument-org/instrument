import { expect, it, vi } from "vitest";

import { fetchClaudeAccountModels } from "./models";

/** The models each fake process was switched to. */
const switchedTo = vi.hoisted((): string[] => []);

vi.mock(import("./session"), () => ({
  ClaudeCodeSession: class {
    close() {}
    contextUsage() {
      return Promise.resolve({ rawMaxTokens: 1_000_000 });
    }
    runsAt() {
      return Promise.resolve(undefined);
    }
    supportedModels() {
      return Promise.resolve([
        { value: "default" },
        { resolvedModel: "claude-sonnet-5-5", value: "sonnet" },
        { resolvedModel: "claude-fable-5-2", value: "fable" },
        { value: "claude-opus-4-6" },
      ]);
    }
    useModel(value: string) {
      switchedTo.push(value);
      return Promise.resolve();
    }
  } as never,
  loadAgentSdk: () => Promise.resolve(),
}));

it("lists short names by the model they stand for and reads windows only by short name, since switching to a full id sends a request on the account", async () => {
  const result = await fetchClaudeAccountModels({
    executablePath: "claude",
    id: "claude-account",
    type: "claude-account",
  } as never);

  expect(switchedTo).toEqual(["sonnet", "fable"]);
  expect(
    result.getOrThrow().map((model) => [model.providerId, model.contextLength]),
  ).toEqual([
    ["claude-sonnet-5-5", 1_000_000],
    ["claude-fable-5-2", 1_000_000],
    ["claude-opus-4-6", undefined],
  ]);
});
