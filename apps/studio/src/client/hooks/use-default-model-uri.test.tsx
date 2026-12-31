import { AIGatewayModelURI } from "@instrument-org/ai-gateway/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { LinkClosedError } from "@/client/rpc/host-link";
import { chatListOptions } from "@/client/components/window/chat-list-query";
import { type Chat } from "@/client/components/window/chats";
import {
  useDefaultModelURI,
  useSavePickAsDefault,
} from "./use-default-model-uri";

const uri = (model: string) =>
  AIGatewayModelURI.Schema.parse(
    `openai/${model}?provider=openai&providerConfigId=key`,
  );
const { toastError } = vi.hoisted(() => ({ toastError: vi.fn() }));
vi.mock("@/client/lib/toast", () => ({ toast: { error: toastError } }));

const SAVED = uri("gpt-5.5");
const PICKED = uri("gpt-6");

const save = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient(
    {},
    {
      mutate: save,
      query: (route) =>
        route === "workspace.models.live.defaultModelURI" ? SAVED : undefined,
    },
  ),
}));

it("saves a chat's pick as the default, but not a scheduled chat's", async () => {
  const client = new QueryClient();
  const schedule = {
    rule: {
      recurrenceRules: [{ frequency: "daily" }],
      start: "2026-12-01T08:00:00",
      timeZone: "UTC",
    },
  };
  // `as`: only what is read of a chat.
  client.setQueryData(chatListOptions().queryKey, [
    { id: "plain" },
    { id: "scheduled", schedule },
  ] as unknown as Chat[]);
  const pickIn = (chatId: string) => {
    const { result } = renderHook(() => useSavePickAsDefault(chatId), {
      wrapper: ({ children }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    });
    act(() => {
      result.current({ modelURI: PICKED });
    });
  };
  save.mockClear();
  pickIn("scheduled");
  pickIn("plain");
  await waitFor(() => {
    expect(save).toHaveBeenCalled();
  });
  expect(save).toHaveBeenCalledTimes(1);
  save.mockClear();
});

function renderModel() {
  const client = new QueryClient({
    defaultOptions: { mutations: { retry: false } },
  });
  return renderHook(useDefaultModelURI, {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
}

it("saves a pick in the next run where the host's run ended under it", async () => {
  save.mockRejectedValueOnce(new LinkClosedError());
  const { result } = renderModel();
  act(() => {
    result.current[2](PICKED, undefined);
  });
  await waitFor(() => {
    expect(save).toHaveBeenCalledTimes(2);
  });
  expect(toastError).not.toHaveBeenCalled();
});

it("saves only the choice for a model sent with and not picked", async () => {
  save.mockClear();
  const { result } = renderModel();
  await waitFor(() => {
    expect(result.current[0]).toBe(SAVED);
  });
  act(() => {
    result.current[5](SAVED, undefined);
  });
  act(() => {
    result.current[1](SAVED, undefined);
  });
  act(() => {
    result.current[5](SAVED, undefined);
  });
  await waitFor(() => {
    expect(save).toHaveBeenCalledTimes(2);
  });
  // `as`: the fake's calls are typed as taking nothing.
  const calls = save.mock.calls as unknown as [
    route: string,
    input: { onlyChoice: boolean },
  ][];
  expect(calls.map(([, input]) => input.onlyChoice)).toEqual([true, false]);
  save.mockClear();
});

it("goes back to the default that stands where a pick was not saved, and says so", async () => {
  save.mockRejectedValueOnce(new Error("the store cannot open"));
  const { result } = renderModel();
  const modelURI = () => result.current[0];
  await waitFor(() => {
    expect(modelURI()).toBe(SAVED);
  });

  act(() => {
    result.current[1](PICKED, undefined);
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
