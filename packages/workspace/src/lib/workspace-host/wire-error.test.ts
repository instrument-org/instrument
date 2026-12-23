import { ORPCError, os, type RouterClient } from "@orpc/server";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { SignInAgainError } from "../apps/mcp/sign-in-again-error";
import { SignInNeededError } from "../apps/sign-in-needed-error";
import { toWireError } from "../bash-worker/protocol";
import { CdpCommandTimeoutError } from "../cdp-command-timeout-error";
import { DocumentChangedError } from "../document-changed-error";
import { TypedError } from "../errors";
import { FolderHeldUpError } from "../local-records/folder-gate";
import { SubprocessTreeTerminationError } from "../subprocess-tree";
import { WorkspaceNotStartedError } from "../workspace-not-started-error";
import { overPort, serveOnPort } from "./link";
import { WORKSPACE_ERROR } from "./protocol";
import {
  CROSSING_ERRORS,
  rethrowWireErrors,
  throwWireErrors,
  toCrossingWireError,
} from "./wire-error";

/** One of each class in `CROSSING_ERRORS`, as the code that throws it makes it. */
const MADE: { [Key in keyof typeof CROSSING_ERRORS]: () => Error } = {
  CdpCommandTimeoutError: () =>
    new CdpCommandTimeoutError("Page.navigate", "Page.navigate took too long"),
  DocumentChangedError: () =>
    new DocumentChangedError("https://example.com/next"),
  FolderHeldUpError: () => new FolderHeldUpError("chats/a1"),
  SignInAgainError: () =>
    new SignInAgainError("Sign in to the app again", "refresh-refused"),
  SignInNeededError: () =>
    new SignInNeededError({ slug: "pantry", webUrl: "https://example.com" }),
  SubprocessTreeTerminationError: () => new SubprocessTreeTerminationError(42),
  "TypedError.APICall": () =>
    new TypedError.APICall("The service refused", { responseBody: "no" }),
  "TypedError.Conflict": () => new TypedError.Conflict("Taken"),
  "TypedError.FileSystem": () => new TypedError.FileSystem("Unreadable"),
  "TypedError.InvalidInput": () => new TypedError.InvalidInput("Bad name"),
  "TypedError.NotFound": () => new TypedError.NotFound("No such chat"),
  "TypedError.Parse": () => new TypedError.Parse("Not JSON"),
  "TypedError.ProviderLimitation": () =>
    new TypedError.ProviderLimitation("Too large"),
  "TypedError.Storage": () => new TypedError.Storage("Disk full"),
  "TypedError.Unknown": () => new TypedError.Unknown("Something"),
  WorkspaceNotStartedError: () => new WorkspaceNotStartedError(),
};

class OwnError extends Error {
  override name = "OwnError";
}

/** What a test's procedure throws or answers. */
type Served = { answer?: unknown; thrown?: unknown };

const base = os.$context<Served>();
const router = {
  answer: base.handler(({ context }) => context.answer),
  stream: base.handler(async function* ({ context }) {
    yield context.answer;
    throw context.thrown;
  }),
  throw: base.handler(({ context }) => {
    throw context.thrown;
  }),
};
type Client = RouterClient<typeof router>;

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/** A client of `router` over a port, served with `served`, with the wire error interceptors at both ends. */
function linked(served: Served): Client {
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(router, channel.port2, served, {
    interceptors: [throwWireErrors],
  });
  return overPort<Client>(channel.port1, {
    interceptors: [rethrowWireErrors],
  }).client;
}

/** What `client.throw()` rejects with. */
async function thrownAcross(client: Client): Promise<unknown> {
  try {
    await client.throw();
  } catch (error) {
    return error;
  }
  throw new Error("The call did not throw");
}

describe("an error crossing a link", () => {
  it.each(Object.entries(MADE))(
    "arrives as a %s, with its message and own fields",
    async (key, make) => {
      const thrown = make();
      const arrived = await thrownAcross(linked({ thrown }));
      expect(arrived).toBeInstanceOf(
        CROSSING_ERRORS[key as keyof typeof CROSSING_ERRORS],
      );
      expect(arrived).toMatchObject({
        ...Object.fromEntries(Object.entries(thrown)),
        message: thrown.message,
      });
      expect(Object.keys(arrived as Error)).not.toContain("__crossingClass__");
    },
  );

  it.each([
    ["missing", undefined],
    [
      "past the normalized length",
      `https://example.com/?q=${"a".repeat(20_000)}`,
    ],
  ])(
    "arrives as a DocumentChangedError with its address as it was where that is %s",
    async (_, documentUrl) => {
      const arrived = await thrownAcross(
        linked({ thrown: new DocumentChangedError(documentUrl) }),
      );
      expect(arrived).toBeInstanceOf(DocumentChangedError);
      expect((arrived as DocumentChangedError).documentUrl).toBe(documentUrl);
    },
  );

  it("keeps the class of each error in its cause chain and an AggregateError's errors", async () => {
    const thrown = new AggregateError(
      [
        new TypedError.APICall("The service refused", {
          cause: new FolderHeldUpError("chats/a1"),
        }),
        new OwnError("Mine"),
      ],
      "Both failed",
    );
    const arrived = (await thrownAcross(linked({ thrown }))) as AggregateError;
    const [refused, own] = arrived.errors as [Error, Error];
    expect(arrived.message).toBe("Both failed");
    expect(refused).toBeInstanceOf(TypedError.APICall);
    expect(refused.cause).toBeInstanceOf(FolderHeldUpError);
    expect((refused.cause as Error).message).toBe(
      "chats/a1 in the workspace folder is held up",
    );
    expect(own).not.toBeInstanceOf(OwnError);
    expect(own.name).toBe("OwnError");
  });

  it("arrives as an Error with its name and own fields where its class is not registered", async () => {
    const thrown = Object.assign(new OwnError("Mine"), { code: "EMINE" });
    const arrived = await thrownAcross(linked({ thrown }));
    expect(arrived).toBeInstanceOf(Error);
    expect(arrived).not.toBeInstanceOf(OwnError);
    expect(arrived).toMatchObject({
      code: "EMINE",
      message: "Mine",
      name: "OwnError",
    });
  });

  it("ends a stream as its class", async () => {
    const stream = await linked({
      answer: 1,
      thrown: new DocumentChangedError("https://example.com/next"),
    }).stream();
    await expect(stream.next()).resolves.toEqual({ done: false, value: 1 });
    await expect(stream.next()).rejects.toBeInstanceOf(DocumentChangedError);
  });

  it("is carried once where it already crossed as a WORKSPACE_ERROR", async () => {
    const thrown = new ORPCError(WORKSPACE_ERROR, {
      data: toCrossingWireError(
        new CdpCommandTimeoutError("Page.navigate", "Slow"),
      ),
    });
    const arrived = await thrownAcross(linked({ thrown }));
    expect(arrived).toBeInstanceOf(CdpCommandTimeoutError);
    expect(arrived).toMatchObject({ message: "Slow", method: "Page.navigate" });
    expect((arrived as Error).cause).toBeUndefined();
  });

  it("is carried once across two links, as the host passes on what main threw", async () => {
    const main = linked({ thrown: new WorkspaceNotStartedError() });
    const channel = new MessageChannel();
    channels.push(channel);
    const forwarding = { throw: os.handler(() => main.throw()) };
    serveOnPort(
      forwarding,
      channel.port2,
      {},
      {
        interceptors: [throwWireErrors],
      },
    );
    const host = overPort<RouterClient<typeof forwarding>>(channel.port1, {
      interceptors: [rethrowWireErrors],
    }).client;
    const arrived = await host.throw().catch((error: unknown) => error);
    expect(arrived).toBeInstanceOf(WorkspaceNotStartedError);
    expect((arrived as Error).cause).toBeUndefined();
  });

  it("leaves an answer that holds a WireError as it is, in a call and in a stream", async () => {
    const answer = {
      failed: toWireError(new FolderHeldUpError("chats/a1")),
    };
    const client = linked({ answer, thrown: new Error("Done") });
    await expect(client.answer()).resolves.toEqual(answer);
    const stream = await client.stream();
    await expect(stream.next()).resolves.toEqual({
      done: false,
      value: answer,
    });
  });
});
