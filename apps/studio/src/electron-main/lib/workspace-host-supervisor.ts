import {
  HOST_BAD_START_EXIT_CODE,
  HOST_ERROR,
  HOST_PROTOCOL_VERSION,
  type HelloResult,
  HelloResultSchema,
  type HostRequest,
  type HostResponse,
} from "@instrument-org/workspace/workspace-host-protocol";
import ms from "ms";
import { randomUUID } from "node:crypto";

/**
 * How many times in a row a host that ended on its own is started again
 * before the app stops trying for the rest of the run.
 */
export const HOST_RESTART_LIMIT = 3;

/**
 * Ends after which the host is never started again, since a new one would
 * end the same way: Chromium could not launch the process or found its code
 * changed on disk, the host could not read its start, or it speaks another
 * protocol version (the app's files were replaced under the running app).
 */
const NEVER_RETRIED: readonly string[] = [
  "launch-failed",
  "integrity-failure",
  "bad-start",
  "protocol-mismatch",
];

/** How long the quit waits for the host to exit once asked, before killing it. */
export const HOST_SHUTDOWN_WAIT_MS = ms("1 second");

/** How long after each end the host is started again, the last repeated. */
const RESTART_DELAYS_MS = [ms("1 second"), ms("5 seconds"), ms("15 seconds")];
/** A host that answered `hello` and ran this long starts the count of ends in a row over. */
const RAN_WELL_MS = ms("5 minutes");
/** How long a started host has to answer `hello` before it is killed. */
const HELLO_WAIT_MS = ms("10 seconds");

/**
 * How a host process ended: Chromium's reason from `child-process-gone`
 * (`killed`, `crashed`, `launch-failed`...), or `exited` where only the
 * process's own exit was heard.
 */
export interface HostEnd {
  exitCode: number | null;
  reason: string;
}

/** A host the supervisor started: its port, and the process behind it. */
export interface HostConnection {
  /** Ends the process at once. */
  kill(): void;
  /** Told once, however the process ended. */
  onEnd(listener: (end: HostEnd) => void): void;
  onMessage(listener: (message: HostResponse) => void): void;
  /** The process, once the system has started it. */
  readonly pid: number | undefined;
  send(request: HostRequest): void;
}

/**
 * Keeps one workspace's host process running: starts it, says `hello` with
 * the nonce its port was granted with, starts it again when it ends on its
 * own (at most `HOST_RESTART_LIMIT` times in a row, never after an end in
 * `NEVER_RETRIED`), and at the quit asks it to shut down, waits a bounded
 * time and kills it.
 */
export class HostSupervisor {
  readonly #build: string;
  readonly #connect: (nonce: string) => HostConnection;
  #connection: HostConnection | undefined;
  /** Ends in a row since the host last ran well. */
  #ends = 0;
  /** The host's pid, as its `hello` said, while that host runs. */
  #greetedPid: number | undefined;
  #helloTimer: NodeJS.Timeout | undefined;
  readonly #log: { info: (line: string) => void; warn: (line: string) => void };
  readonly #makeNonce: () => string;
  #nextId = 0;
  readonly #onEnd = new Set<() => void>();
  readonly #restartDelaysMs: readonly number[];
  #restartTimer: NodeJS.Timeout | undefined;
  #stopped = false;

  constructor({
    build,
    connect,
    log,
    makeNonce = randomUUID,
    restartDelaysMs = RESTART_DELAYS_MS,
  }: {
    build: string;
    /** Starts a host process and grants it a port with `nonce`. */
    connect: (nonce: string) => HostConnection;
    log: { info: (line: string) => void; warn: (line: string) => void };
    makeNonce?: () => string;
    restartDelaysMs?: readonly number[];
  }) {
    this.#build = build;
    this.#connect = connect;
    this.#log = log;
    this.#makeNonce = makeNonce;
    this.#restartDelaysMs = restartDelaysMs;
  }

  /** Starts the host, where none is running and the supervisor is not stopped. */
  start(): void {
    if (this.#stopped || this.#connection) {
      return;
    }
    const nonce = this.#makeNonce();
    let connection: HostConnection;
    try {
      connection = this.#connect(nonce);
    } catch (error) {
      this.#log.warn(
        `Workspace process could not be started: ${String(error)}`,
      );
      this.#ended(
        { exitCode: null, reason: "launch-failed" },
        { pid: undefined, ranWell: false },
      );
      return;
    }
    this.#connection = connection;
    this.#greetedPid = undefined;
    const startedAt = Date.now();
    let hello: (HelloResult & { at: number }) | undefined;
    /** Why the supervisor itself ended the process, which outranks how Chromium saw it end. */
    let endedFor: string | undefined;
    const helloId = this.#nextId++;
    const refuse = (reason: string, why: string) => {
      const { pid } = connection;
      this.#log.warn(
        `Workspace process${pid === undefined ? "" : ` ${pid}`} ${why}`,
      );
      endedFor = reason;
      connection.kill();
    };
    connection.onMessage((message) => {
      if (message.id !== helloId || hello || endedFor) {
        return;
      }
      clearTimeout(this.#helloTimer);
      if ("error" in message) {
        refuse(
          message.error.code === HOST_ERROR.protocolMismatch
            ? "protocol-mismatch"
            : "hello-refused",
          `refused hello: ${message.error.message}`,
        );
        return;
      }
      const result = HelloResultSchema.safeParse(message.result);
      if (!result.success || result.data.nonce !== nonce) {
        refuse("hello-refused", "answered hello for another port");
        return;
      }
      hello = { ...result.data, at: Date.now() };
      this.#greetedPid = hello.pid;
      this.#log.info(
        `Workspace process ${hello.pid} answered hello in ${ms(hello.at - startedAt)} (protocol ${hello.protocolVersion}, build ${hello.build})`,
      );
    });
    connection.onEnd((end) => {
      if (this.#connection !== connection) {
        return;
      }
      this.#connection = undefined;
      this.#greetedPid = undefined;
      clearTimeout(this.#helloTimer);
      for (const listener of this.#onEnd) {
        listener();
      }
      this.#onEnd.clear();
      const reason =
        endedFor ??
        (end.exitCode === HOST_BAD_START_EXIT_CODE ? "bad-start" : end.reason);
      this.#ended(
        { exitCode: end.exitCode, reason },
        {
          pid: hello?.pid ?? connection.pid,
          ranWell: hello !== undefined && Date.now() - hello.at >= RAN_WELL_MS,
        },
      );
    });
    this.#helloTimer = setTimeout(() => {
      refuse("hello-timeout", `did not answer hello in ${ms(HELLO_WAIT_MS)}`);
    }, HELLO_WAIT_MS);
    connection.send({
      id: helloId,
      jsonrpc: "2.0",
      method: "hello",
      params: {
        build: this.#build,
        client: "studio",
        nonce,
        protocolVersion: HOST_PROTOCOL_VERSION,
      },
    });
  }

  /**
   * The quit's end of the host: asks it to shut down, gives it `waitMs` to
   * exit, then kills it. Starts no other.
   */
  async stop(waitMs = HOST_SHUTDOWN_WAIT_MS): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#restartTimer);
    const connection = this.#connection;
    if (!connection) {
      return;
    }
    const pid = this.#greetedPid;
    if (pid === undefined) {
      // It answers nothing before hello, so there is nothing to ask.
      connection.kill();
      return;
    }
    const askedAt = Date.now();
    const ended = new Promise<true>((resolve) => {
      this.#onEnd.add(() => {
        resolve(true);
      });
    });
    let timer: NodeJS.Timeout | undefined;
    const waited = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        resolve(false);
      }, waitMs);
    });
    connection.send({ id: this.#nextId++, jsonrpc: "2.0", method: "shutdown" });
    const exited = await Promise.race([ended, waited]);
    clearTimeout(timer);
    if (exited) {
      this.#log.info(
        `Workspace process ${pid} shut down in ${ms(Date.now() - askedAt)}`,
      );
      return;
    }
    this.#log.warn(
      `Workspace process ${pid} did not shut down in ${ms(waitMs)}; killing it`,
    );
    connection.kill();
  }

  /** Kills the host at once and starts no other: the quit's last step, whatever teardown reached. */
  kill(): void {
    this.#stopped = true;
    clearTimeout(this.#restartTimer);
    clearTimeout(this.#helloTimer);
    this.#connection?.kill();
  }

  /** A host that was not stopped ended: start it again after a while, unless that would end the same way. */
  #ended(
    end: HostEnd,
    ran: { pid: number | undefined; ranWell: boolean },
  ): void {
    if (this.#stopped) {
      return;
    }
    const which = `Workspace process${ran.pid === undefined ? "" : ` ${ran.pid}`}`;
    const how = `${end.reason}${end.exitCode === null ? "" : `, code ${end.exitCode}`}`;
    if (NEVER_RETRIED.includes(end.reason)) {
      this.#log.warn(`${which} ended (${how}); not starting it again`);
      return;
    }
    this.#ends = ran.ranWell ? 1 : this.#ends + 1;
    if (this.#ends > HOST_RESTART_LIMIT) {
      this.#log.warn(
        `${which} ended (${how}), ${this.#ends} times in a row; not starting it again`,
      );
      return;
    }
    const delays = this.#restartDelaysMs;
    const delay = delays[Math.min(this.#ends - 1, delays.length - 1)] ?? 0;
    this.#log.info(
      `${which} ended (${how}); starting it again in ${ms(delay)}, restart ${this.#ends} of ${HOST_RESTART_LIMIT}`,
    );
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = undefined;
      this.start();
    }, delay);
    this.#restartTimer.unref();
  }
}
