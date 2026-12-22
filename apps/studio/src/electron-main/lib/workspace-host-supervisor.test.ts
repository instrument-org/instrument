import {
  HOST_BAD_START_EXIT_CODE,
  HOST_ERROR,
  HOST_PROTOCOL_VERSION,
  type HostRequest,
  type HostResponse,
} from "@instrument-org/workspace/workspace-host-protocol";
import ms from "ms";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  HOST_RESTART_LIMIT,
  type HostEnd,
  HostSupervisor,
} from "./workspace-host-supervisor";

/** Longer than any delay before a restart. */
const PAST_EVERY_DELAY = ms("1 minute");

type FakeHost = {
  answerHello: () => void;
  end: (end: HostEnd) => void;
  killed: boolean;
  refuseHello: (code: number) => void;
  sent: HostRequest[];
};

/** Hosts that do only what each test tells them, one per start. */
function fakeHosts() {
  const started: FakeHost[] = [];
  const connect = (nonce: string) => {
    const pid = 100 + started.length;
    let onEnd: (end: HostEnd) => void = () => undefined;
    let onMessage: (message: HostResponse) => void = () => undefined;
    const hello = () => {
      const request = host.sent.find(({ method }) => method === "hello");
      if (!request) {
        throw new Error("No hello was sent");
      }
      return request;
    };
    const host: FakeHost = {
      answerHello: () => {
        onMessage({
          id: hello().id,
          jsonrpc: "2.0",
          result: {
            build: "1.0.0",
            nonce,
            pid,
            protocolVersion: HOST_PROTOCOL_VERSION,
            run: 1,
          },
        });
      },
      end: (end) => {
        onEnd(end);
      },
      killed: false,
      refuseHello: (code) => {
        onMessage({
          error: { code, message: "refused" },
          id: hello().id,
          jsonrpc: "2.0",
        });
      },
      sent: [],
    };
    started.push(host);
    return {
      kill: () => {
        host.killed = true;
      },
      onEnd: (listener: (end: HostEnd) => void) => {
        onEnd = listener;
      },
      onMessage: (listener: (message: HostResponse) => void) => {
        onMessage = listener;
      },
      pid,
      send: (request: HostRequest) => {
        host.sent.push(request);
      },
    };
  };
  const supervisor = new HostSupervisor({
    build: "1.0.0",
    connect,
    log: { info: () => undefined, warn: () => undefined },
  });
  const last = () => {
    const host = started.at(-1);
    if (!host) {
      throw new Error("No host was started");
    }
    return host;
  };
  return { last, started, supervisor };
}

const crashed: HostEnd = { exitCode: null, reason: "crashed" };

describe("the workspace host's supervisor", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("starts a host that keeps ending again at most HOST_RESTART_LIMIT times in a row", () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    for (let restart = 1; restart <= HOST_RESTART_LIMIT; restart++) {
      last().answerHello();
      last().end(crashed);
      vi.advanceTimersToNextTimer();
      expect(started).toHaveLength(restart + 1);
    }
    last().answerHello();
    last().end(crashed);
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(HOST_RESTART_LIMIT + 1);
  });

  it("counts the ends in a row anew once a host has run well", () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    for (let host = 0; host <= HOST_RESTART_LIMIT + 1; host++) {
      last().answerHello();
      vi.advanceTimersByTime(ms("5 minutes"));
      last().end(crashed);
      vi.advanceTimersToNextTimer();
    }
    expect(started).toHaveLength(HOST_RESTART_LIMIT + 3);
  });

  it.each<[string, (host: FakeHost) => void]>([
    [
      "Chromium could not launch it",
      (host) => {
        host.end({ exitCode: 1, reason: "launch-failed" });
      },
    ],
    [
      "it could not read its start",
      (host) => {
        host.end({ exitCode: HOST_BAD_START_EXIT_CODE, reason: "exited" });
      },
    ],
    [
      "it speaks another protocol version",
      (host) => {
        host.refuseHello(HOST_ERROR.protocolMismatch);
        expect(host.killed).toBe(true);
        host.end({ exitCode: null, reason: "killed" });
      },
    ],
  ])("never starts a host again after %s", (_, endHost) => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    endHost(last());
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
  });

  it("kills a host that does not answer hello, and starts another", () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    vi.advanceTimersByTime(ms("10 seconds"));
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(2);
  });

  it("asks the host to shut down at the quit, and kills it only once the wait runs out", async () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    const stopped = supervisor.stop(ms("1 second"));
    expect(last().sent.at(-1)?.method).toBe("shutdown");
    vi.advanceTimersByTime(ms("1 second") - 1);
    expect(last().killed).toBe(false);
    vi.advanceTimersByTime(1);
    await stopped;
    expect(last().killed).toBe(true);
    last().end({ exitCode: null, reason: "killed" });
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(started).toHaveLength(1);
  });

  it("leaves a host that exits within the wait to exit, and starts no other", async () => {
    const { last, started, supervisor } = fakeHosts();
    supervisor.start();
    last().answerHello();
    const stopped = supervisor.stop(ms("1 second"));
    last().end({ exitCode: 0, reason: "clean-exit" });
    await stopped;
    vi.advanceTimersByTime(PAST_EVERY_DELAY);
    expect(last().killed).toBe(false);
    expect(started).toHaveLength(1);
  });
});
