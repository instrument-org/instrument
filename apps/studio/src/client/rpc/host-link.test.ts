import { LOCAL_RPC_DEFAULTS } from "@/client/lib/local-rpc-defaults";
import { createORPCClient } from "@orpc/client";
import { os, type RouterClient } from "@orpc/server";
import { RPCHandler } from "@orpc/server/message-port";
import { createTanstackQueryUtils } from "@orpc/tanstack-query";
import {
  MutationObserver,
  QueryClient,
  QueryObserver,
} from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  HostLink,
  hostPortOf,
  LinkClosedError,
  refetchCutOffQueries,
  routeWorkspaceToHost,
  WorkspaceStoppedError,
} from "./host-link";

/** What one run of the host was asked. */
type Run = { calls: string[]; number: number };

const base = os.$context<{ run: Run }>();
const router = {
  workspace: {
    /** Answers which run it reached, and notes the call. */
    echo: base.handler(({ context: { run }, input }) => {
      run.calls.push(`echo ${String(input)}`);
      return { input, run: run.number };
    }),
    /** Never answers on its own. */
    hang: base.handler(({ context: { run }, signal }) => {
      run.calls.push("hang");
      return new Promise((_, reject) => {
        signal?.addEventListener("abort", () => {
          reject(signal.reason as Error);
        });
      });
    }),
    /** Never answers on the first run, and answers which run it reached on any after. */
    places: base.handler(({ context: { run }, signal }) => {
      run.calls.push("places");
      if (run.number > 1) {
        return { run: run.number };
      }
      return new Promise<{ run: number }>((_, reject) => {
        signal?.addEventListener("abort", () => {
          reject(signal.reason as Error);
        });
      });
    }),
    /** A subscription: the run it reached, whole, then nothing more until it is stopped. */
    live: base.handler(async function* ({ context: { run }, signal }) {
      run.calls.push("live");
      yield `snapshot from run ${run.number}`;
      await new Promise((resolve) => {
        signal?.addEventListener("abort", resolve);
      });
    }),
  },
};

const channels: MessageChannel[] = [];
const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) {
    stop();
  }
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** A run of the host serving `router`, and the page's end of a port to it. */
function hostRun(number: number) {
  const channel = new MessageChannel();
  channels.push(channel);
  const run: Run = { calls: [], number };
  new RPCHandler(router).upgrade(channel.port2, { context: { run } });
  channel.port2.start();
  return {
    /** Ends the run, as the host's process ending closes its end of the port. */
    end: () => {
      channel.port2.close();
    },
    pagePort: channel.port1,
    run,
  };
}

function clientOver(link: HostLink): RouterClient<typeof router> {
  return createORPCClient(link);
}

describe("HostLink", () => {
  it("holds a call made before a port arrives, and answers it once one does", async () => {
    const link = new HostLink();
    const client = clientOver(link);
    const answer = client.workspace.echo("early");
    const first = hostRun(1);

    link.usePort(first.pagePort);

    await expect(answer).resolves.toEqual({ input: "early", run: 1 });
  });

  it("is up from a run's port arriving until it closes, and says each change", async () => {
    const link = new HostLink();
    const seen: boolean[] = [];
    const stop = link.onUpChange(() => seen.push(link.isUp));
    expect(link.isUp).toBe(false);

    const first = hostRun(1);
    link.usePort(first.pagePort);
    first.end();
    await expect.poll(() => seen).toEqual([true, false]);

    link.usePort(hostRun(2).pagePort);
    expect(seen).toEqual([true, false, true]);
    stop();
    link.usePort(hostRun(3).pagePort);
    expect(seen).toHaveLength(3);
  });

  it("fails a call waiting for a port, and each one after, once main says no run follows", async () => {
    const link = new HostLink();
    const client = clientOver(link);
    const waiting = client.workspace.echo("waiting");

    link.stop();

    await expect(waiting).rejects.toBeInstanceOf(WorkspaceStoppedError);
    await expect(client.workspace.echo("after")).rejects.toBeInstanceOf(
      WorkspaceStoppedError,
    );
  });

  it("fails a subscription whose port closed once main says no run follows", async () => {
    const link = new HostLink();
    const client = clientOver(link);
    const first = hostRun(1);
    link.usePort(first.pagePort);
    const stream = await client.workspace.live();
    await stream.next();
    const reading = stream.next();

    first.end();
    link.stop();

    await expect(reading).rejects.toBeInstanceOf(WorkspaceStoppedError);
  });

  it("fails a call made once main says no run follows, the last port's close not heard yet", async () => {
    const link = new HostLink();
    const client = clientOver(link);
    const first = hostRun(1);
    link.usePort(first.pagePort);
    const hanging = client.workspace.hang();
    await expect.poll(() => first.run.calls).toEqual(["hang"]);

    link.stop();

    expect(link.isUp).toBe(false);
    await expect(hanging).rejects.toBeInstanceOf(LinkClosedError);
    await expect(client.workspace.echo("after")).rejects.toBeInstanceOf(
      WorkspaceStoppedError,
    );
  });

  it("fails a call in flight when its port closes, and never makes it again", async () => {
    const link = new HostLink();
    const client = clientOver(link);
    const first = hostRun(1);
    link.usePort(first.pagePort);
    const hanging = client.workspace.hang();
    await expect.poll(() => first.run.calls).toEqual(["hang"]);

    first.end();
    await expect(hanging).rejects.toBeInstanceOf(LinkClosedError);
    const second = hostRun(2);
    link.usePort(second.pagePort);

    await expect(client.workspace.echo("after")).resolves.toEqual({
      input: "after",
      run: 2,
    });
    expect(second.run.calls).toEqual(["echo after"]);
  });

  it("calls a subscription again on the next run's port, and reads on from there", async () => {
    const link = new HostLink();
    const client = clientOver(link);
    const first = hostRun(1);
    link.usePort(first.pagePort);
    const stream = await client.workspace.live();
    await expect(stream.next()).resolves.toEqual({
      done: false,
      value: "snapshot from run 1",
    });
    const reading = stream.next();

    first.end();
    const second = hostRun(2);
    link.usePort(second.pagePort);

    await expect(reading).resolves.toEqual({
      done: false,
      value: "snapshot from run 2",
    });
    expect(second.run.calls).toEqual(["live"]);
    await stream.return(undefined);
  });

  it("calls a subscription again on the port after one that closed before answering it", async () => {
    const link = new HostLink();
    const client = clientOver(link);
    const first = hostRun(1);
    link.usePort(first.pagePort);
    const stream = await client.workspace.live();
    await stream.next();
    const reading = stream.next();
    let sent: () => void = () => undefined;
    const posted = new Promise<void>((resolve) => {
      sent = resolve;
    });

    first.end();
    // A run that ends before it answers the call made again on its port.
    link.usePort({
      addEventListener: () => undefined,
      close: () => undefined,
      postMessage: () => {
        sent();
      },
      start: () => undefined,
    });
    await posted;
    const third = hostRun(3);
    link.usePort(third.pagePort);

    await expect(reading).resolves.toEqual({
      done: false,
      value: "snapshot from run 3",
    });
    await stream.return(undefined);
  });

  it("moves calls to a port that takes the place of one still open", async () => {
    const link = new HostLink();
    const client = clientOver(link);
    // A port that, as in Chromium, hears nothing of its own close: and here
    // nothing at all, so a call on it is only ever answered by the swap.
    link.usePort({
      addEventListener: () => undefined,
      close: () => undefined,
      postMessage: () => undefined,
      start: () => undefined,
    });
    const hanging = client.workspace.hang();
    const second = hostRun(2);

    link.usePort(second.pagePort);

    await expect(hanging).rejects.toBeInstanceOf(LinkClosedError);
    await expect(client.workspace.echo("now")).resolves.toEqual({
      input: "now",
      run: 2,
    });
  });
});

describe("onStop", () => {
  it("says once that no run follows, however often main does, and again after a fresh run's port", () => {
    const link = new HostLink();
    const heard = vi.fn();
    link.onStop(heard);
    link.usePort(hostRun(1).pagePort);
    expect(heard).not.toHaveBeenCalled();
    link.stop();
    link.stop();
    expect(heard).toHaveBeenCalledOnce();
    link.usePort(hostRun(2).pagePort);
    link.stop();
    expect(heard).toHaveBeenCalledTimes(2);
  });
});

describe("refetchCutOffQueries", () => {
  it.each([
    { kind: "an RPC query", ownKey: undefined },
    { kind: "a query with a key of its own", ownKey: ["places-seen"] },
  ])(
    "fetches $kind again that failed as a run ended, once the next run's port arrives",
    async ({ ownKey }) => {
      const link = new HostLink();
      const queryClient = new QueryClient({
        defaultOptions: LOCAL_RPC_DEFAULTS,
      });
      stops.push(refetchCutOffQueries(link, queryClient), () => {
        queryClient.clear();
      });
      const client = clientOver(link);
      const sidebar = new QueryObserver<{ run: number }>(
        queryClient,
        ownKey
          ? { queryFn: () => client.workspace.places(), queryKey: ownKey }
          : createTanstackQueryUtils(client).workspace.places.queryOptions(),
      );
      stops.push(sidebar.subscribe(() => undefined));
      const first = hostRun(1);
      link.usePort(first.pagePort);
      await expect.poll(() => first.run.calls).toEqual(["places"]);

      first.end();
      await vi.waitFor(() => {
        expect(sidebar.getCurrentResult().error).toBeInstanceOf(
          LinkClosedError,
        );
      });
      const second = hostRun(2);
      link.usePort(second.pagePort);

      await vi.waitFor(() => {
        expect(sidebar.getCurrentResult().data).toEqual({ run: 2 });
      });
    },
  );

  /** A query client following `link`, and a places read on screen over it. */
  function placesOnScreen(link: HostLink) {
    const queryClient = new QueryClient({ defaultOptions: LOCAL_RPC_DEFAULTS });
    stops.push(refetchCutOffQueries(link, queryClient), () => {
      queryClient.clear();
    });
    const utils = createTanstackQueryUtils(clientOver(link));
    const sidebar = new QueryObserver(
      queryClient,
      utils.workspace.places.queryOptions(),
    );
    stops.push(sidebar.subscribe(() => undefined));
    return { queryClient, sidebar, utils };
  }

  it("fetches a query again whose run's port closed just before the next run's port arrived", async () => {
    const link = new HostLink();
    const { sidebar } = placesOnScreen(link);
    const first = hostRun(1);
    link.usePort(first.pagePort);
    await expect.poll(() => first.run.calls).toEqual(["places"]);
    const second = hostRun(2);
    // Heard after the link's own listener, so the next port arrives before
    // the read's failure reaches the cache.
    first.pagePort.addEventListener("close", () => {
      link.usePort(second.pagePort);
    });

    first.end();

    await vi.waitFor(() => {
      expect(sidebar.getCurrentResult().data).toEqual({ run: 2 });
    });
  });

  it("has a query the last run ended under fail as stopped, once no run follows", async () => {
    const link = new HostLink();
    const { sidebar } = placesOnScreen(link);
    const last = hostRun(1);
    link.usePort(last.pagePort);
    await expect.poll(() => last.run.calls).toEqual(["places"]);
    last.end();
    await vi.waitFor(() => {
      expect(sidebar.getCurrentResult().error).toBeInstanceOf(LinkClosedError);
    });

    link.stop();

    await vi.waitFor(() => {
      expect(sidebar.getCurrentResult().error).toBeInstanceOf(
        WorkspaceStoppedError,
      );
    });
  });

  it("fetches a query again, and no mutation, cut off by a port that takes the place of one still open", async () => {
    const link = new HostLink();
    const { queryClient, sidebar, utils } = placesOnScreen(link);
    const first = hostRun(1);
    link.usePort(first.pagePort);
    const write = new MutationObserver(
      queryClient,
      utils.workspace.hang.mutationOptions(),
    );
    const written = write.mutate(undefined);
    await expect.poll(() => first.run.calls).toEqual(["places", "hang"]);
    const second = hostRun(2);

    link.usePort(second.pagePort);

    await expect(written).rejects.toBeInstanceOf(LinkClosedError);
    await vi.waitFor(() => {
      expect(sidebar.getCurrentResult().data).toEqual({ run: 2 });
    });
    expect(second.run.calls).toEqual(["places"]);
  });
});

describe("routeWorkspaceToHost", () => {
  it("sends workspace calls to the host and every other call to main", async () => {
    const reached: string[] = [];
    const linkTo = (name: string) => ({
      call: (path: readonly string[]) => {
        reached.push(`${name}: ${path.join(".")}`);
        return Promise.resolve(null);
      },
    });
    const client = createORPCClient<{
      preferences: { get: () => Promise<null> };
      workspace: { chats: { list: () => Promise<null> } };
    }>(routeWorkspaceToHost({ host: linkTo("host"), main: linkTo("main") }));

    await client.workspace.chats.list();
    await client.preferences.get();

    expect(reached).toEqual([
      "host: workspace.chats.list",
      "main: preferences.get",
    ]);
  });
});

describe("hostPortOf", () => {
  const page = {};
  const channel = () => {
    const made = new MessageChannel();
    channels.push(made);
    return made.port1;
  };
  const handover = (nonce: string) => ({
    nonce,
    run: 1,
    type: "workspace-port",
  });

  it("takes the port the preload handed this page with its nonce", () => {
    const port = channel();
    expect(
      hostPortOf(
        { data: handover("nonce-1"), ports: [port], source: page },
        { nonce: "nonce-1", window: page },
      ),
    ).toBe(port);
  });

  it("reads main's word that no run follows", () => {
    expect(
      hostPortOf(
        {
          data: { nonce: "nonce-1", type: "workspace-stopped" },
          ports: [],
          source: page,
        },
        { nonce: "nonce-1", window: page },
      ),
    ).toBe("stopped");
  });

  it.each([
    [
      "posted by a frame inside the page",
      { data: handover("nonce-1"), source: {} },
    ],
    ["carrying another nonce", { data: handover("nonce-2"), source: page }],
  ])("refuses a port %s", (_case, event) => {
    expect(
      hostPortOf(
        { ...event, ports: [channel()] },
        { nonce: "nonce-1", window: page },
      ),
    ).toBeUndefined();
  });
});
