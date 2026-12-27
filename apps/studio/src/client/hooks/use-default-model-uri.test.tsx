import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { useDefaultModelURI } from "./use-default-model-uri";

const uri = (model: string) =>
  AIGatewayModelURI.Schema.parse(
    `openai/${model}?provider=openai&providerConfigId=key`,
  );
const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("@/client/lib/toast", () => ({ toast: { error: toastError } }));

const SAVED = uri("gpt-5.5");
const PICKED = uri("gpt-6");

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: () => Promise.reject(new Error("the store cannot open")),
      query: (route) =>
        route === "workspace.models.live.defaultModelURI" ? SAVED : undefined,
    },
  ),
}));

it("goes back to the default that stands where a pick was not saved, and says so", async () => {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  const { result } = renderHook(useDefaultModelURI, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const modelURI = () => result.current[0];
  await waitFor(() => {
    expect(modelURI()).toBe(SAVED);
  });

  act(() => {
    result.current[1](PICKED);
  });
  expect(modelURI()).toBe(PICKED);

  act(() => {
    result.current[2](PICKED, undefined);
  });
  await waitFor(() => {
    expect(toastError).toHaveBeenCalledExactlyOnceWith(
      "Couldn’t change the default model",
      { cause: expect.any(Error) as Error },
    );
  });
  expect(modelURI()).toBe(SAVED);
});
