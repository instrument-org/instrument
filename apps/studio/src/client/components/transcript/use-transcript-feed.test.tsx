import {
  type ChatId,
  StoreId,
  type TranscriptFeed,
  transcriptMessage,
  type TranscriptMessage,
} from "@instrument-org/workspace/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import { type ReactNode } from "react";
import { expect, it, vi } from "vitest";

const { feed, older } = vi.hoisted(() => ({
  feed: vi.fn<() => Promise<AsyncIterable<unknown>>>(),
  older: vi.fn<(input: { before: string }) => Promise<unknown>>(),
}));

vi.mock("@/client/rpc/client", async () => ({
  rpcClient: (await import("@/tests/rpc-client")).fakeRpcClient({
    workspace: {
      message: { live: { feed: { call: feed } }, older: { call: older } },
    },
  }),
}));

const { transcriptFeedOptions, useTranscriptFeed } =
  await import("./use-transcript-feed");

const sessionId = StoreId.newSessionId();

function typed(words: string): TranscriptMessage {
  const id = StoreId.newMessageId();
  const metadata = { createdAt: new Date(0), id, messageId: id, sessionId };
  const light = transcriptMessage(
    // A stored message with only the fields a light message is made from.
    {
      id,
      metadata: { createdAt: new Date(0), sessionId },
      parts: [{ metadata, state: "done", text: words, type: "text" }],
      role: "user",
    } as unknown as Parameters<typeof transcriptMessage>[0],
  );
  if (!light) {
    throw new Error("Not a transcript message");
  }
  return light;
}

/** A request for a page, answered when the test says. */
function page() {
  let answer: (feed: TranscriptFeed) => void = () => {};
  const request = new Promise<TranscriptFeed>((resolve) => {
    answer = resolve;
  });
  return { answer, request };
}

it("asks once for a page two loads want, and stays loading until both end", async () => {
  const messages = Array.from({ length: 6 }, (_, at) =>
    typed(`Message ${at.toString()}`),
  );
  const [oldest, third, newest] = [messages[0], messages[2], messages[4]];
  const input = {
    // The id of a chat no record is read for.
    id: "chat" as ChatId,
    sessionId,
  };
  const client = new QueryClient();
  client.setQueryData(transcriptFeedOptions(input).queryKey, {
    hasOlder: true,
    messages: messages.slice(4),
    olderTurns: 2,
  });
  const [above, top] = [page(), page()];
  older
    .mockReturnValueOnce(above.request)
    .mockReturnValueOnce(top.request)
    .mockRejectedValue(new Error("Asked for a page it holds."));
  const { result } = renderHook(
    () => useTranscriptFeed(input, { enabled: false }),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      ),
    },
  );
  // The sentinel's load, as it was before the find's load raised the flag.
  const { loadOlder } = result.current;
  if (!oldest || !third || !newest) {
    throw new Error("The session is shorter than the test reads.");
  }

  let found: Promise<boolean> | undefined;
  act(() => {
    found = result.current.loadOlderThrough(oldest.id);
    loadOlder();
  });
  expect(older.mock.calls.map(([asked]) => asked.before)).toEqual([newest.id]);
  expect(result.current.isLoadingOlder).toBe(true);

  // The sentinel's load ends with the first page, and the find's goes on.
  await act(async () => {
    above.answer({
      hasOlder: true,
      messages: messages.slice(2, 4),
      olderTurns: 1,
    });
    await above.request;
  });
  await vi.waitFor(() => {
    expect(older).toHaveBeenCalledTimes(2);
  });
  expect(result.current.isLoadingOlder).toBe(true);
  act(() => {
    loadOlder();
  });
  expect(older.mock.calls.map(([asked]) => asked.before)).toEqual([
    newest.id,
    third.id,
  ]);

  await act(async () => {
    top.answer({
      hasOlder: false,
      messages: messages.slice(0, 2),
      olderTurns: 0,
    });
    await found;
  });
  await expect(found).resolves.toBe(true);
  await vi.waitFor(() => {
    expect(result.current.isLoadingOlder).toBe(false);
  });
  expect(result.current.data?.messages.map((message) => message.id)).toEqual(
    messages.map((message) => message.id),
  );
});

/** A feed that sends its end, `held`, and nothing after. */
function feedOf(held: TranscriptMessage[], olderTurns: number) {
  return Promise.resolve(
    (async function* () {
      await Promise.resolve();
      yield { hasOlder: true, kind: "reset", messages: held, olderTurns };
    })(),
  );
}

it("drops a page that arrives after the feed started over, and asks again from what it holds", async () => {
  older.mockReset();
  const messages = Array.from({ length: 8 }, (_, at) =>
    typed(`Message ${at.toString()}`),
  );
  const [fifth, sixth, seventh] = [messages[4], messages[5], messages[6]];
  if (!fifth || !sixth || !seventh) {
    throw new Error("The session is shorter than the test reads.");
  }
  feed
    .mockReturnValueOnce(feedOf(messages.slice(4), 2))
    .mockReturnValueOnce(feedOf(messages.slice(6), 3));
  const input = {
    // The id of a chat no record is read for.
    id: "chat" as ChatId,
    sessionId,
  };
  const client = new QueryClient();
  const [stale, fresh] = [page(), page()];
  older
    .mockReturnValueOnce(stale.request)
    .mockReturnValueOnce(fresh.request)
    .mockRejectedValue(new Error("Asked for a page it holds."));
  const { result } = renderHook(() => useTranscriptFeed(input), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const holds = () =>
    client.getQueryData<TranscriptFeed>(transcriptFeedOptions(input).queryKey);
  const held = () => holds()?.messages.map((message) => message.id);
  const idsOf = (some: TranscriptMessage[]) =>
    some.map((message) => message.id);
  await vi.waitFor(() => {
    expect(held()).toEqual(idsOf(messages.slice(4)));
  });

  act(() => {
    result.current.loadOlder();
  });
  // The feed starts over on its last page while that page is out.
  await act(async () => {
    await result.current.refetch();
  });
  expect(held()).toEqual(idsOf(messages.slice(6)));
  let found: Promise<boolean> | undefined;
  act(() => {
    found = result.current.loadOlderThrough(sixth.id);
  });
  expect(older.mock.calls.map(([asked]) => asked.before)).toEqual([
    fifth.id,
    seventh.id,
  ]);

  await act(async () => {
    stale.answer({
      hasOlder: true,
      messages: messages.slice(2, 4),
      olderTurns: 1,
    });
    await stale.request;
  });
  expect(held()).toEqual(idsOf(messages.slice(6)));

  await act(async () => {
    fresh.answer({
      hasOlder: true,
      messages: messages.slice(4, 6),
      olderTurns: 2,
    });
    await found;
  });
  await expect(found).resolves.toBe(true);
  expect(held()).toEqual(idsOf(messages.slice(4)));
  expect(holds()?.olderTurns).toBe(2);
});

it("keeps only the page a chat opens on once nothing shows its feed", async () => {
  const messages = Array.from({ length: 25 }, (_, at) =>
    typed(`Message ${at.toString()}`),
  );
  const input = { id: "chat" as ChatId, sessionId };
  const { queryKey } = transcriptFeedOptions(input);
  const client = new QueryClient();
  client.setQueryData(queryKey, {
    hasOlder: false,
    messages,
    olderTurns: 0,
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const shown = () =>
    renderHook(() => useTranscriptFeed(input, { enabled: false }), {
      wrapper,
    });
  const [one, other] = [shown(), shown()];

  one.unmount();
  await Promise.resolve();
  // Another view of the chat still reads every page.
  expect(client.getQueryData(queryKey)?.messages).toHaveLength(25);

  other.unmount();
  await vi.waitFor(() => {
    const kept = client.getQueryData(queryKey);
    const above = kept?.olderTurns ?? 0;
    expect(above).toBeGreaterThan(0);
    expect(kept).toEqual({
      hasOlder: true,
      messages: messages.slice(above),
      olderTurns: above,
    });
  });
});

it("keeps the pages read above when the feed sends its end again on the host's next run", async () => {
  older.mockReset();
  const messages = Array.from({ length: 8 }, (_, at) =>
    typed(`Message ${at.toString()}`),
  );
  const end = {
    hasOlder: true,
    kind: "reset",
    messages: messages.slice(4),
    olderTurns: 2,
  };
  let sendAgain: () => void = () => {};
  const again = new Promise<void>((resolve) => {
    sendAgain = resolve;
  });
  feed.mockReturnValueOnce(
    Promise.resolve(
      (async function* () {
        await Promise.resolve();
        yield end;
        // The stream called again on the next run's port starts with its end.
        await again;
        yield end;
        await new Promise(() => undefined);
      })(),
    ),
  );
  older.mockResolvedValueOnce({
    hasOlder: true,
    messages: messages.slice(2, 4),
    olderTurns: 1,
  });
  const input = { id: "chat" as ChatId, sessionId };
  const client = new QueryClient();
  const { result } = renderHook(() => useTranscriptFeed(input), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  });
  const holds = () =>
    client.getQueryData<TranscriptFeed>(transcriptFeedOptions(input).queryKey);
  const idsOf = (some: TranscriptMessage[]) =>
    some.map((message) => message.id);
  await vi.waitFor(() => {
    expect(holds()?.messages.map(({ id }) => id)).toEqual(
      idsOf(messages.slice(4)),
    );
  });
  act(() => {
    result.current.loadOlder();
  });
  await vi.waitFor(() => {
    expect(holds()?.messages.map(({ id }) => id)).toEqual(
      idsOf(messages.slice(2)),
    );
  });
  const read = holds()?.messages;

  await act(async () => {
    sendAgain();
    await Promise.resolve();
  });

  await vi.waitFor(() => {
    expect(holds()).toEqual({
      hasOlder: true,
      messages: read,
      olderTurns: 1,
    });
  });
  expect(holds()?.messages.every((one, at) => one === read?.[at])).toBe(true);
});
