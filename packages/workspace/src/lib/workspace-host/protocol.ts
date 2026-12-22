import { z } from "zod";

/**
 * The messages between a client and the workspace's host process
 * (`host-main.ts`), as JSON-RPC 2.0 over a MessagePort, the envelope
 * `docs/plans/workspace-host-and-protocol.md` lays out so a command line
 * can later speak the same messages over a socket. The first call on every
 * connection is `hello`, which exchanges the protocol version and the build;
 * the host answers nothing else before it. Each side reads what the other
 * sends through these schemas and drops anything else.
 */

/** The version `hello` exchanges; raised when a message changes shape. */
export const HOST_PROTOCOL_VERSION = 1;

/** What the host process is started with, as its one argument. */
export const HostStartSchema = z.object({
  /** The app's version, which `hello` answers with. */
  build: z.string(),
  /**
   * The app's own program (main's `process.execPath`): this process runs
   * Electron's helper program, which the workspace must not start as Node or
   * name in its rules (`appExecPath`).
   */
  execPath: z.string(),
  /** The main process, whose end the host watches for (`watchParent`). */
  parentPid: z.number().int(),
  /** The workspace's machine folder: the one workspace this process hosts. */
  workspaceMachineDir: z.string(),
});
export type HostStart = z.output<typeof HostStartSchema>;

/**
 * The exit code of a host whose start could not be read: starting it again
 * with the same start ends the same way.
 */
export const HOST_BAD_START_EXIT_CODE = 78;

/**
 * What main sends the host on its parent port, with one end of a
 * `MessageChannelMain` transferred beside it: the nonce the first `hello` on
 * that port has to carry, so only the client main gave the port to speaks on
 * it.
 */
export const HostPortGrantSchema = z.object({
  nonce: z.string(),
  t: z.literal("port"),
});
export type HostPortGrant = z.output<typeof HostPortGrantSchema>;

const IdSchema = z.union([z.string(), z.number()]);

export const HelloParamsSchema = z.object({
  build: z.string(),
  /** Who is calling: `studio` for the main process. */
  client: z.string(),
  nonce: z.string(),
  protocolVersion: z.number().int(),
});

export const HelloResultSchema = z.object({
  build: z.string(),
  nonce: z.string(),
  /** The host's own process, as the operating system names it. */
  pid: z.number().int(),
  protocolVersion: z.number().int(),
});
export type HelloResult = z.output<typeof HelloResultSchema>;

export const HostRequestSchema = z.discriminatedUnion("method", [
  z.object({
    id: IdSchema,
    jsonrpc: z.literal("2.0"),
    method: z.literal("hello"),
    params: HelloParamsSchema,
  }),
  /** Answers, then the host exits. */
  z.object({
    id: IdSchema,
    jsonrpc: z.literal("2.0"),
    method: z.literal("shutdown"),
  }),
]);
export type HostRequest = z.output<typeof HostRequestSchema>;

/** Error codes past JSON-RPC's own, in the range it leaves to servers. */
export const HOST_ERROR = {
  /** `hello` came with a nonce other than the port's. */
  badNonce: -32_002,
  /** A call other than `hello` came first. */
  helloFirst: -32_003,
  /** The client speaks another protocol version: another build. */
  protocolMismatch: -32_001,
} as const;

export const HostResponseSchema = z.union([
  z.object({
    id: IdSchema,
    jsonrpc: z.literal("2.0"),
    result: z.unknown(),
  }),
  z.object({
    error: z.object({
      code: z.number().int(),
      data: z.unknown().optional(),
      message: z.string(),
    }),
    id: IdSchema.nullable(),
    jsonrpc: z.literal("2.0"),
  }),
]);
export type HostResponse = z.output<typeof HostResponseSchema>;
