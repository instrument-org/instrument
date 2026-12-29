import {
  HOST_BAD_START_EXIT_CODE,
  HOST_ERROR,
  HOST_PING_EVERY_MS,
  HOST_PROTOCOL_VERSION,
  HOST_UNANSWERED_PINGS_LIMIT,
  type HelloResult,
  HelloResultSchema,
  type HostPing,
  HostPingSchema,
  type HostRequest,
  type HostResponse,
  type HostWatchdogNote,
} from "@instrument-org/workspace/workspace-host-protocol";
import ms from "ms";
import { randomUUID } from "node:crypto";

import { type AwakeTimeout, awakeTimeout } from "./awake-timeout";

/**
 * How many times a host that ended on its own is started again within
 * `RESTART_WINDOW_MS` before the app stops trying for the rest of the run.
 */
export const HOST_RESTART_LIMIT = 3;

/**
 * Ends after which the host is never started again, since a new one would
 * end the same way: Chromium could not launch the process or found its code
 * changed on disk, the host could not read its start, it is another build
 * or speaks another protocol version (the app's files were replaced under
 * the running app, which only relaunching the app answers), or its
 * workspace failed to start or did not start in time.
 */
const NEVER_RETRIED: readonly string[] = [
  "launch-failed",
  "integrity-failure",
  "bad-start",
  "build-mismatch",
  "protocol-mismatch",
  "start-failed",
  "start-timeout",
];

/**
 * The most CPU a host leaving a ping unanswered can use and still be taken
 * for one that waits, as a share of one core: on a network disk whose server
 * is gone, or its memory being read back. A loop uses a core whole, or what
 * a loaded computer has left for it.
 */
const WAITING_CPU_SHARE = 0.1;

/**
 * How many pings in a row main lets go by with one unanswered before it
 * kills a host that only waits, as `waited-too-long`: 5 minutes at one every
 * `HOST_PING_EVERY_MS`. Such a wait often ends on its own, and a kill cuts
 * off every chat's turn.
 */
const WAITING_PINGS_LIMIT = 60;

/** How long the quit waits for the host to exit once asked, before killing it. */
export const HOST_SHUTDOWN_WAIT_MS = ms("1 second");

/**
 * How long a host has to answer control `start` before it is killed: its
 * workspace's own start (the chat index read, the actor up), which no ping
 * checks, with room for a large workspace on a slow disk.
 */
export const HOST_START_WAIT_MS = ms("2 minutes");

/** How long after each end the host is started again, the last repeated. */
const RESTART_DELAYS_MS = [ms("1 second"), ms("5 seconds"), ms("15 seconds")];

/** The longest the supervisor waits between a run's end and the next run's fork. */
export const LONGEST_RESTART_DELAY_MS = Math.max(...RESTART_DELAYS_MS);
/**
 * How long an end counts toward `HOST_RESTART_LIMIT`. Counted by time
 * rather than in a row, so something that ends the host each time it runs
 * (a scheduled chat, a message another device queued) stops being started
 * again even when each run lasted a while.
 */
const RESTART_WINDOW_MS = ms("1 hour");
/**
 * How long a started host has to answer `hello` before it is killed: its
 * script's load, which on a slow Windows computer, where Defender scans
 * a build it has not seen, can take several times the few seconds it
 * takes elsewhere. A host killed for a slow load starts the next one from
 * nothing, so a wait shorter than the load never starts the workspace.
 */
export const HOST_HELLO_WAIT_MS = ms("1 minute");
/**
 * How a host that ended on purpose, by a development seam, is told
 * (`markSeam`): crashed by the crash seam, or killed by the heartbeat while
 * the hold seam held it. Each starts the next run after the first delay,
 * and counts toward no restart limit.
 */
const SEAM_ENDS = ["crashed-by-seam", "held-by-seam"] as const;
export type SeamEnd = (typeof SEAM_ENDS)[number];

function isSeamEnd(reason: string): reason is SeamEnd {
  return SEAM_ENDS.some((seam) => seam === reason);
}

/**
 * How a host process ended: Chromium's reason from `child-process-gone`
 * (`killed`, `crashed`, `launch-failed`...), or `exited` where only the
 * process's own exit was heard.
 */
export interface HostEnd {
  exitCode: number | null;
  reason: string;
}

/** A host the supervisor started: its control port, and the process behind it. */
export interface HostConnection {
  /** When the process was forked, in epoch ms, which can be well before main connects to it. */
  readonly forkedAt: number;
  /** Ends the process at once. */
  kill(): void;
  /** Told once, however the process ended. */
  onEnd(listener: (end: HostEnd) => void): void;
  onMessage(listener: (message: HostResponse) => void): void;
  /** Told each note the host's watchdog writes about its held thread. */
  onWatchdogNote(listener: (note: HostWatchdogNote) => void): void;
  /** The process, once the system has started it. */
  readonly pid: number | undefined;
  send(request: HostRequest): void;
}

/** A started host that answered `hello`: one run of the host process. */
export interface SupervisedRun<C extends HostConnection> {
  connection: C;
  pid: number;
  /** Which start this is, counted from 1 (`HostStart.run`). */
  run: number;
  /**
   * Sends control `start`, and settles with its answer. The heartbeat
   * starts once it is answered, so a long start (the boot migrations, the
   * workspace's own start) is never taken for a stuck host; one not
   * answered in `HOST_START_WAIT_MS`, or answered with a failure, ends the
   * host, and no other is started.
   */
  start: () => Promise<void>;
}

/** How a started host ended, and what the supervisor does next. */
export interface SupervisedEnd extends HostEnd {
  /**
   * `start-again` when another run follows, `none` when the supervisor gave
   * up for the rest of the app's run, `quit` when the quit ended it.
   */
  next: "none" | "quit" | "start-again";
  /** The host's pid, where the system had started it. */
  pid: number | undefined;
  run: number;
}

/**
 * Keeps one workspace's host process running: starts it as the next run,
 * says `hello` with the nonce its port was granted with and the run, pings
 * a started workspace and kills one that stops answering (sooner where it is
 * busy than where it only waits, `WAITING_CPU_SHARE`), starts it again
 * when it ends on its own (at most `HOST_RESTART_LIMIT` times within
 * `RESTART_WINDOW_MS`, never after an end in `NEVER_RETRIED`), and at the
 * quit asks it to shut down, waits a bounded time and kills it.
 */
export class HostSupervisor<C extends HostConnection = HostConnection> {
  readonly #build: string;
  readonly #connect: (start: { nonce: string; run: number }) => C;
  #connection: C | undefined;
  readonly #cpuSeconds: (pid: number) => number | undefined;
  /** When each host that ended on its own ended, within `RESTART_WINDOW_MS`. */
  #endedAt: number[] = [];
  /** Why the supervisor gave up on the host for the rest of the app's run (`giveUp`). */
  #gaveUp: string | undefined;
  /** The host's pid, as its `hello` said, while that host runs. */
  #greetedPid: number | undefined;
  #heartbeat: NodeJS.Timeout | undefined;
  #helloTimer: AwakeTimeout | undefined;
  readonly #log: { info: (line: string) => void; warn: (line: string) => void };
  readonly #makeNonce: () => string;
  #nextId = 0;
  #nextRun = 1;
  readonly #onEnd = new Set<() => void>();
  readonly #onPing: ((ping: HostPing, pid: number) => void) | undefined;
  /** The running host a development seam is ending on purpose (`markSeam`), and how its end is told. */
  #seam: { connection: C; reason: SeamEnd } | undefined;
  /** Ends the running host, told as ending for the reason given, while one runs. */
  #refuse: ((reason: string, why: string) => void) | undefined;
  /** Whether the running host's workspace has started: it answered control `start`. */
  #hasStarted = false;
  readonly #restartDelaysMs: readonly number[];
  #restartTimer: NodeJS.Timeout | undefined;
  /** How many times the computer has gone to sleep so far, which the start's waits allow for. */
  readonly #sleeps: () => number;
  readonly #runs:
    | {
        ended: (end: SupervisedEnd) => void;
        started: (run: SupervisedRun<C>) => void;
      }
    | undefined;
  #stopped = false;

  constructor({
    build,
    connect,
    cpuSeconds,
    log,
    makeNonce = randomUUID,
    onPing,
    restartDelaysMs = RESTART_DELAYS_MS,
    runs,
    sleeps = () => 0,
  }: {
    build: string;
    /** Starts a host process as `run` and grants it a control port with `nonce`. */
    connect: (start: { nonce: string; run: number }) => C;
    /**
     * The CPU time the process `pid` has used since it started, in seconds;
     * nothing where the system does not say, which reads as a busy host.
     * Asked only while a ping goes unanswered.
     */
    cpuSeconds: (pid: number) => number | undefined;
    log: { info: (line: string) => void; warn: (line: string) => void };
    makeNonce?: () => string;
    /** Told each answer to `ping` that parses. */
    onPing?: (ping: HostPing, pid: number) => void;
    restartDelaysMs?: readonly number[];
    /**
     * Told each run once it answers `hello`, and each started host once its
     * end settles, a run's end after its start.
     */
    runs?: {
      ended: (end: SupervisedEnd) => void;
      started: (run: SupervisedRun<C>) => void;
    };
    /**
     * How many times the computer has gone to sleep so far: a wait for
     * `hello` or the start that it slept through waits again
     * (`awakeTimeout`), rather than ending a host that had no time.
     */
    sleeps?: () => number;
  }) {
    this.#build = build;
    this.#connect = connect;
    this.#cpuSeconds = cpuSeconds;
    this.#log = log;
    this.#makeNonce = makeNonce;
    this.#onPing = onPing;
    this.#restartDelaysMs = restartDelaysMs;
    this.#runs = runs;
    this.#sleeps = sleeps;
  }

  /** Starts the host, where none is running and the supervisor neither stopped nor gave up. */
  start(): void {
    if (this.#stopped || this.#gaveUp || this.#connection) {
      return;
    }
    const nonce = this.#makeNonce();
    const run = this.#nextRun++;
    let connection: C;
    try {
      connection = this.#connect({ nonce, run });
    } catch (error) {
      this.#log.warn(
        `Workspace process could not be started: ${String(error)}`,
      );
      this.#ended(
        { exitCode: null, reason: "launch-failed" },
        { pid: undefined, run },
      );
      return;
    }
    this.#connection = connection;
    this.#greetedPid = undefined;
    this.#hasStarted = false;
    const { forkedAt } = connection;
    let hello: (HelloResult & { at: number }) | undefined;
    /** Why the supervisor itself ended the process, which outranks how Chromium saw it end. */
    let endedFor: string | undefined;
    /** What answers each request sent after `hello`, by its id, until it is answered. */
    const answers = new Map<number, (message: HostResponse) => void>();
    /** Told when the process ends, before `answers` is dropped. */
    let ended: (() => void) | undefined;
    const helloId = this.#nextId++;
    const refuse = (reason: string, why: string) => {
      const { pid } = connection;
      this.#log.warn(
        `Workspace process${pid === undefined ? "" : ` ${pid}`} ${why}`,
      );
      endedFor =
        reason === "unresponsive" || reason === "waited-too-long"
          ? (this.#seamOf(connection) ?? reason)
          : reason;
      connection.kill();
    };
    this.#refuse = refuse;
    const ask = (
      method: "ping" | "start",
      answered: (message: HostResponse) => void,
    ) => {
      const id = this.#nextId++;
      answers.set(id, answered);
      connection.send({ id, jsonrpc: "2.0", method });
    };
    /**
     * Whether the host's inspector is open, as its last ping answer or its
     * watchdog's last note said: a debugger may be holding it at a breakpoint.
     */
    let inspecting = false;
    connection.onWatchdogNote((note) => {
      inspecting = note.inspecting;
    });
    const startHeartbeat = (pid: number) => {
      /** The ping sent and not answered yet. */
      let waiting = false;
      let unanswered = 0;
      /** How many of those the host was busy through, or may have been. */
      let busy = 0;
      /** The host's CPU time as the last unanswered ping found it. */
      let cpu: { at: number; seconds: number | undefined } | undefined;
      /** Whether the host used next to no CPU since the last unanswered ping. */
      const onlyWaited = () => {
        const before = cpu;
        cpu = { at: performance.now(), seconds: this.#cpuSeconds(pid) };
        return (
          before?.seconds !== undefined &&
          cpu.seconds !== undefined &&
          (cpu.seconds - before.seconds) * 1000 <
            WAITING_CPU_SHARE * (cpu.at - before.at)
        );
      };
      this.#heartbeat = setInterval(() => {
        if (endedFor) {
          return;
        }
        if (!waiting) {
          waiting = true;
          ask("ping", (message) => {
            waiting = false;
            if (unanswered > 1) {
              this.#log.info(
                `Workspace process ${pid} answered a ping again after ${unanswered} unanswered`,
              );
            }
            unanswered = 0;
            busy = 0;
            cpu = undefined;
            const ping =
              "result" in message
                ? HostPingSchema.safeParse(message.result)
                : undefined;
            if (ping?.success) {
              inspecting = ping.data.inspecting;
              this.#onPing?.(ping.data, pid);
            }
          });
          return;
        }
        // A debugger may be holding it at a breakpoint.
        if (inspecting) {
          return;
        }
        unanswered++;
        // The first has nothing to measure from, so it counts as busy.
        if (!onlyWaited()) {
          busy++;
        }
        if (busy < HOST_UNANSWERED_PINGS_LIMIT) {
          if (unanswered >= WAITING_PINGS_LIMIT) {
            refuse(
              "waited-too-long",
              `answered no ping in ${ms(WAITING_PINGS_LIMIT * HOST_PING_EVERY_MS)}, for most of it using next to no CPU; killing it`,
            );
          } else if (unanswered === HOST_UNANSWERED_PINGS_LIMIT) {
            this.#log.warn(
              `Workspace process ${pid} answered no ping in ${ms(HOST_UNANSWERED_PINGS_LIMIT * HOST_PING_EVERY_MS)}, using next to no CPU; leaving it up to ${ms(WAITING_PINGS_LIMIT * HOST_PING_EVERY_MS)}`,
            );
          }
          return;
        }
        refuse(
          "unresponsive",
          `answered no ping in ${ms(unanswered * HOST_PING_EVERY_MS)}; killing it`,
        );
      }, HOST_PING_EVERY_MS);
      this.#heartbeat.unref();
    };
    connection.onMessage((message) => {
      if (endedFor) {
        return;
      }
      if (message.id !== helloId) {
        if (typeof message.id === "number") {
          const answered = answers.get(message.id);
          answers.delete(message.id);
          answered?.(message);
        }
        return;
      }
      if (hello) {
        return;
      }
      this.#helloTimer?.clear();
      if ("error" in message) {
        const { code } = message.error;
        refuse(
          code === HOST_ERROR.buildMismatch
            ? "build-mismatch"
            : code === HOST_ERROR.protocolMismatch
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
      if (result.data.run !== run) {
        // Answered for another start than this one: the host and main read
        // the start differently, which starting it again would repeat. The
        // build itself is compared by the host (`HOST_ERROR.buildMismatch`).
        refuse(
          "protocol-mismatch",
          `answered hello as run ${result.data.run}, not ${run}`,
        );
        return;
      }
      hello = { ...result.data, at: Date.now() };
      const { pid } = hello;
      this.#greetedPid = pid;
      // Both clocks are this computer's, so the wait splits into the
      // process starting, its script loading and the answer coming back.
      this.#log.info(
        `Workspace process ${pid} answered hello in ${ms(hello.at - forkedAt)} as run ${run} (protocol ${hello.protocolVersion}, build ${hello.build}): its process started ${Math.round(hello.processStartedAt - forkedAt)}ms after the fork, loaded its script in ${Math.round(hello.loadedAt - hello.processStartedAt)}ms and answered ${hello.at - hello.loadedAt}ms later`,
      );
      let starting: Promise<void> | undefined;
      this.#runs?.started({
        connection,
        pid,
        run,
        start: () => {
          starting ??= new Promise<void>((resolve, reject) => {
            if (endedFor || this.#connection !== connection) {
              reject(new Error(`Workspace process ${pid} has ended`));
              return;
            }
            const waitMs = HOST_START_WAIT_MS;
            const timer = awakeTimeout(
              () => {
                ended = undefined;
                reject(
                  new Error(
                    `Workspace process ${pid} did not start in ${ms(waitMs)}`,
                  ),
                );
                refuse(
                  "start-timeout",
                  `did not start in ${ms(waitMs)}; killing it`,
                );
              },
              waitMs,
              this.#sleeps,
            );
            ended = () => {
              timer.clear();
              reject(
                new Error(`Workspace process ${pid} ended before it started`),
              );
            };
            ask("start", (answer) => {
              timer.clear();
              ended = undefined;
              if ("error" in answer) {
                reject(
                  new Error(answer.error.message, { cause: answer.error.data }),
                );
                refuse(
                  "start-failed",
                  `did not start (${answer.error.message}); killing it`,
                );
                return;
              }
              this.#hasStarted = true;
              startHeartbeat(pid);
              resolve();
            });
          });
          return starting;
        },
      });
    });
    connection.onEnd((end) => {
      if (this.#connection !== connection) {
        return;
      }
      this.#connection = undefined;
      this.#refuse = undefined;
      this.#greetedPid = undefined;
      this.#helloTimer?.clear();
      clearInterval(this.#heartbeat);
      ended?.();
      answers.clear();
      for (const listener of this.#onEnd) {
        listener();
      }
      this.#onEnd.clear();
      const reason =
        endedFor ??
        this.#seamOf(connection) ??
        (end.exitCode === HOST_BAD_START_EXIT_CODE ? "bad-start" : end.reason);
      if (this.#seam?.connection === connection) {
        this.#seam = undefined;
      }
      this.#ended(
        { exitCode: end.exitCode, reason },
        { pid: hello?.pid ?? connection.pid, run },
      );
    });
    this.#helloTimer = awakeTimeout(
      () => {
        refuse(
          "hello-timeout",
          `did not answer hello in ${ms(HOST_HELLO_WAIT_MS)}`,
        );
      },
      HOST_HELLO_WAIT_MS,
      this.#sleeps,
    );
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
   * Starts the host as the next run after the supervisor stopped starting
   * it (`HOST_RESTART_LIMIT`, an end in `NEVER_RETRIED`, `giveUp`), with
   * none of its ends so far counted: a start of the workspace asked for
   * again. Nothing while a host runs, which would be a second writer of
   * this device's records, or once the quit has begun.
   */
  startAfresh(): void {
    if (this.#stopped || this.#connection) {
      return;
    }
    this.#gaveUp = undefined;
    this.#endedAt = [];
    clearTimeout(this.#restartTimer);
    this.start();
  }

  /**
   * The quit's end of the host: asks it to shut down, gives it `waitMs` to
   * exit, then kills it. Starts no other.
   */
  async stop(waitMs = HOST_SHUTDOWN_WAIT_MS): Promise<void> {
    this.#stopped = true;
    clearTimeout(this.#restartTimer);
    clearInterval(this.#heartbeat);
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

  /**
   * The quit has begun: an end from here is told as the quit's, and no run
   * is started again. A host whose workspace has started is left for the
   * quit's stages to stop its work and for `stop` to end it. One still
   * starting has no agent at work, and is ended here: its start answered
   * mid-teardown would have main set its scheduled chats going, past the
   * stage that stops the agents.
   */
  quitting(): void {
    this.#stopped = true;
    clearTimeout(this.#restartTimer);
    if (!this.#hasStarted) {
      this.#refuse?.("quit", "had not started its workspace as the quit began");
    }
  }

  /**
   * Stops starting the host for the rest of the app's run, as after an end
   * no new run would help, saying `why`: ends the running host, its end told
   * as `reason` with no other following, or, between runs, starts no next
   * one and tells the last run's end again so. Nothing once the quit or an
   * earlier give-up stopped it.
   */
  giveUp(reason: string, why: string): void {
    if (this.#stopped || this.#gaveUp) {
      return;
    }
    this.#gaveUp = reason;
    clearTimeout(this.#restartTimer);
    if (this.#refuse) {
      this.#refuse(reason, why);
      return;
    }
    this.#log.warn(`Workspace process: ${why}; not starting it again`);
    this.#runs?.ended({
      exitCode: null,
      next: "none",
      pid: undefined,
      reason,
      run: this.#nextRun - 1,
    });
  }

  /**
   * Marks the running host as ending on purpose, by a development seam,
   * until `done` is called: an end meanwhile, the process's own or the
   * heartbeat's kill of it as `unresponsive`, is told as `reason`. Nothing
   * where no host runs.
   */
  markSeam(reason: SeamEnd): () => void {
    const connection = this.#connection;
    if (!connection) {
      return () => undefined;
    }
    const seam = { connection, reason };
    this.#seam = seam;
    return () => {
      if (this.#seam === seam) {
        this.#seam = undefined;
      }
    };
  }

  /** How `connection`'s end is told where a seam marked it. */
  #seamOf(connection: C): SeamEnd | undefined {
    return this.#seam?.connection === connection
      ? this.#seam.reason
      : undefined;
  }

  /** Kills the host at once and starts no other: the quit's last step, whatever teardown reached. */
  kill(): void {
    this.#stopped = true;
    clearTimeout(this.#restartTimer);
    this.#helloTimer?.clear();
    clearInterval(this.#heartbeat);
    this.#connection?.kill();
  }

  /** A host ended: start it again after a while, unless the quit ended it or another would end the same way. */
  #ended(end: HostEnd, ran: { pid: number | undefined; run: number }): void {
    const tell = (next: SupervisedEnd["next"]) => {
      this.#runs?.ended({ ...end, ...ran, next });
    };
    if (this.#stopped) {
      tell("quit");
      return;
    }
    const which = `Workspace process${ran.pid === undefined ? "" : ` ${ran.pid}`}`;
    const how = `${end.reason}${end.exitCode === null ? "" : `, code ${end.exitCode}`}`;
    if (this.#gaveUp || NEVER_RETRIED.includes(end.reason)) {
      this.#log.warn(`${which} ended (${how}); not starting it again`);
      tell("none");
      return;
    }
    if (isSeamEnd(end.reason)) {
      const delay = this.#restartDelaysMs[0] ?? 0;
      this.#log.info(
        `${which} ended (${how}) by a development seam; starting it again in ${ms(delay)}`,
      );
      this.#startAgainIn(delay, tell);
      return;
    }
    // What it waited for was outside it, so no run is to blame.
    if (end.reason === "waited-too-long") {
      const delay = this.#restartDelaysMs[0] ?? 0;
      this.#log.info(
        `${which} ended (${how}); starting it again in ${ms(delay)}, counted toward no limit`,
      );
      this.#startAgainIn(delay, tell);
      return;
    }
    const now = Date.now();
    this.#endedAt = [
      ...this.#endedAt.filter((at) => now - at < RESTART_WINDOW_MS),
      now,
    ];
    const ends = this.#endedAt.length;
    if (ends > HOST_RESTART_LIMIT) {
      this.#log.warn(
        `${which} ended (${how}), ${ends} times in ${ms(RESTART_WINDOW_MS, { long: true })}; not starting it again`,
      );
      tell("none");
      return;
    }
    const delays = this.#restartDelaysMs;
    const delay = delays[Math.min(ends - 1, delays.length - 1)] ?? 0;
    this.#log.info(
      `${which} ended (${how}); starting it again in ${ms(delay)}, restart ${ends} of ${HOST_RESTART_LIMIT}`,
    );
    this.#startAgainIn(delay, tell);
  }

  /** Tells the end as followed by another run, and starts it after `delay`. */
  #startAgainIn(
    delay: number,
    tell: (next: SupervisedEnd["next"]) => void,
  ): void {
    tell("start-again");
    this.#restartTimer = setTimeout(() => {
      this.#restartTimer = undefined;
      this.start();
    }, delay);
    this.#restartTimer.unref();
  }
}
