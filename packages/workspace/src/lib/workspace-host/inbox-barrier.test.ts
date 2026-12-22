import { mapEventIterator } from "@orpc/client";
import { os } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { type WorkspaceRPCContext } from "../../rpc/base";
import { awaitInboxSeq, stampInboxSeq } from "./inbox-barrier";
import { type InboxBatch, inbox } from "./internal/inbox";
import { type LinkInterceptor, overPort, serveOnPort } from "./link";
import { mainState } from "./main-state";

const channels: MessageChannel[] = [];

afterEach(() => {
  for (const made of channels.splice(0)) {
    made.port1.close();
  }
});

function channel(): MessageChannel {
  const made = new MessageChannel();
  channels.push(made);
  return made;
}

/** The host's context: only `captureException` is read, where a message fails. */
const context: WorkspaceRPCContext = {
  workspaceConfig: {
    captureException: (error: unknown) => {
      throw error;
    },
  } as unknown as WorkspaceRPCContext["workspaceConfig"],
  workspaceRef: undefined as unknown as WorkspaceRPCContext["workspaceRef"],
};

/**
 * Main and one run of the host over two node ports: main posts the host's
 * inbox on one, and answers the host's calls on the other, stamped with the
 * last batch it had numbered. `onArrived` hears each answer, and each item
 * of a stream, as it reaches the host and before the barrier.
 */
function mainAndHost(onArrived: () => void) {
  const toHost = channel();
  serveOnPort({ inbox }, toHost.port1, context);
  const host = overPort<{
    inbox: { post: (batch: InboxBatch) => Promise<void> };
  }>(toHost.port2).client;

  let seq = 0;
  const posted: Promise<void>[] = [];
  /** Numbers a batch of `messages` now, and posts it once `send` is called. */
  const numbered = (messages: InboxBatch["messages"]) => {
    seq += 1;
    const batch = { messages, seq };
    return () => {
      sendPatch = () => undefined;
      posted.push(host.inbox.post(batch));
    };
  };

  let sendPatch: () => void = () => undefined;
  const toMain = channel();
  serveOnPort(
    {
      // As a call whose answer follows a change main posts to the host,
      // the post itself still on its way.
      refresh: os.handler(() => {
        sendPatch = numbered([{ changed: {}, type: "mainStateChanged" }]);
        return { bytes: new Uint8Array([1, 2]), fresh: true };
      }),
      watch: os.handler(async function* () {
        sendPatch = numbered([{ changed: {}, type: "mainStateChanged" }]);
        yield "after the patch";
      }),
    },
    toMain.port1,
    {},
    { interceptors: [stampInboxSeq(() => seq)] },
  );
  const arrived: LinkInterceptor = async ({ next }) => {
    const output = await next();
    if (typeof output === "object" && output !== null) {
      if (Symbol.asyncIterator in output) {
        return mapEventIterator(output as AsyncIteratorObject<unknown>, {
          error: (error) => Promise.resolve(error),
          value: (item, done) => {
            if (!done) {
              onArrived();
              sendPatch();
            }
            return Promise.resolve(item);
          },
        });
      }
    }
    onArrived();
    sendPatch();
    return output;
  };
  const main = overPort<{
    refresh: () => Promise<{ bytes: Uint8Array; fresh: boolean }>;
    watch: () => Promise<AsyncIterable<string>>;
  }>(toMain.port2, { interceptors: [awaitInboxSeq, arrived] }).client;

  return { main, numbered, posted };
}

describe("the barrier between main's inbox and its answers", () => {
  it("holds an answer, and each item of a stream, until the host has applied what main posted before giving it", async () => {
    const seen: string[] = [];
    const { main, numbered, posted } = mainAndHost(() => {
      seen.push("arrived");
    });
    numbered([
      {
        state: {
          hosted: { available: {}, searchForEveryModel: false },
          imageModelCache: {},
          modelCache: {},
          modelRoutes: {},
          providerConfigs: [],
          unavailableProviders: [],
          videoModelCache: {},
          tabs: { tabOfChat: {}, tabless: [], windowOfChat: {} },
        },
        type: "mainState",
      },
    ])();
    await Promise.all(posted);
    const stop = mainState.subscribe(() => {
      seen.push("patch");
    });

    const answer = await main.refresh();
    seen.push("answer");
    expect(answer).toEqual({ bytes: new Uint8Array([1, 2]), fresh: true });

    for await (const item of await main.watch()) {
      seen.push(item);
    }
    stop();
    await Promise.all(posted);

    expect(seen).toEqual([
      "arrived",
      "patch",
      "answer",
      "arrived",
      "patch",
      "after the patch",
    ]);
  });
});
