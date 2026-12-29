import { claudeCodeEnvironment } from "@instrument-org/ai-gateway";
import { STACK_FRAME_LIMIT } from "@instrument-org/shared/exceptions";
import { execFile } from "node:child_process";
import { EventEmitter } from "node:events";
import fs from "node:fs/promises";
import http from "node:http";
import { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { promisify } from "node:util";
import { MessageChannel } from "node:worker_threads";
import {
  afterAll,
  beforeAll,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";

import { installedAppsHereAmong } from "../apps/step-probes";
import { loginShellAnswered, shellPathReady } from "../login-shell-path";
import { programEnv } from "../program-search-path";
import { withoutExpired } from "../system-certificates";
import { type ProxyRoute } from "../system-proxy";
import { hostSetupInbox } from "./internal/inbox/host-setup";
import { overPort, serveOnPort } from "./link";
import { mainServicesOf, standInMain } from "../../test/helpers/stand-in-main";
import { mainClientOver, mainLinkOver } from "./main-contract";
import { serveMain } from "./main-contract/serve-main";
import { notServedYet, notServedYetGroup } from "./not-served-yet";
import {
  reportErrorsSoFar,
  reportProcessErrors,
  setUpHostProcess,
} from "./process-setup";
import { rethrowWireErrors, throwWireErrors } from "./wire-error";
import { type MainServices } from "./protocol";
import * as reporter from "../reporter";
import { spyOnReports } from "../../test/helpers/report-spy";

/** The proxy variables a developer's environment may carry, which would keep Claude Code's from being set. */
const PROXY_VARIABLES = [
  "HTTPS_PROXY",
  "https_proxy",
  "HTTP_PROXY",
  "http_proxy",
];

let dir: string;
let proxy: http.Server;
let proxyUri: string;
/** What the stand-in proxy was asked for, by the request's absolute URL. */
const proxied: string[] = [];
/** What the host asked main of its setup. */
const asked = { installedApps: [] as string[][], proxyRoutes: [] as string[] };
let mainPath: string;
let answeredPath: string;
const channel = new MessageChannel();
const savedProxyVariables = PROXY_VARIABLES.map(
  (name) => [name, process.env[name]] as const,
);

/** Whether `promise` has settled by the time the microtasks queued now have run. */
async function settledNow(promise: Promise<unknown>): Promise<boolean> {
  let settled = false;
  void promise.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  return settled;
}

/** Main's services as a stand-in main answers them: only its setup's. */
function hostSetupMain(): Partial<MainServices> {
  return {
    copier: notServedYetGroup("copier"),
    hostSetup: {
      installedApps: (bundleIds) => {
        asked.installedApps.push(bundleIds);
        return Promise.resolve(bundleIds.filter((id) => id.startsWith("on.")));
      },
      proxyRoute: (origin) => {
        asked.proxyRoutes.push(origin);
        return Promise.resolve({
          kind: "proxy",
          uri: proxyUri,
        } satisfies ProxyRoute);
      },
      startValues: () =>
        Promise.resolve({
          loginShellAnswered: false,
          programSearchPath: mainPath,
          setupAsks: false,
          // Not read by the setup: the start reads them (`boot.ts`).
          values: {} as never,
        }),
    },
    logs: { write: notServedYet("logs.write") },
    processes: {
      treeSettled: notServedYet("processes.treeSettled"),
      treeStarted: notServedYet("processes.treeStarted"),
    },
    shell: {
      exited: notServedYet("shell.exited"),
      start: notServedYet("shell.start"),
    },
  };
}

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "process-setup-test-"));
  mainPath = [path.join(dir, "app", "bin"), path.join(dir, "saved")].join(
    path.delimiter,
  );
  answeredPath = [path.join(dir, "app", "bin"), path.join(dir, "shell")].join(
    path.delimiter,
  );
  for (const name of PROXY_VARIABLES) {
    delete process.env[name];
  }
  proxy = http.createServer((request, response) => {
    proxied.push(request.url ?? "");
    response.end("through the proxy");
  });
  await new Promise<void>((resolve) => {
    proxy.listen(0, "127.0.0.1", resolve);
  });
  proxyUri = `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`;

  serveOnPort(
    serveMain(mainServicesOf(standInMain(), hostSetupMain())),
    channel.port2,
    {},
    { interceptors: [throwWireErrors] },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  Error.stackTraceLimit = 10;
  await setUpHostProcess(mainClientOver(mainLinkOver(client, () => {})));
});

afterAll(async () => {
  channel.port1.close();
  channel.port2.close();
  for (const [name, value] of savedProxyVariables) {
    if (value !== undefined) {
      process.env[name] = value;
    }
  }
  await new Promise((resolve) => proxy.close(resolve));
  await fs.rm(dir, { force: true, recursive: true });
});

describe("the host process's setup", () => {
  it("runs programs with main's PATH, and waits for the login shell's from main's inbox", async () => {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["-e", "process.stdout.write(process.env.PATH ?? '')"],
      { env: programEnv() },
    );
    expect(stdout).toBe(mainPath);

    const ready = shellPathReady();
    expect(loginShellAnswered()).toBe(false);
    expect(await settledNow(ready)).toBe(false);

    hostSetupInbox.programSearchPath({ path: answeredPath });
    expect(await settledNow(ready)).toBe(true);
    expect(programEnv().PATH ?? programEnv().Path).toBe(answeredPath);
  });

  it("sends a fetch by the route main gives for its origin", async () => {
    const response = await fetch("http://example.test/page");

    expect(await response.text()).toBe("through the proxy");
    expect(proxied).toContain("http://example.test/page");
    expect(asked.proxyRoutes).toContain("http://example.test");
  });

  it("starts Claude Code with the proxy main gives for its API", async () => {
    await expect
      .poll(() => claudeCodeEnvironment(undefined).HTTPS_PROXY)
      .toBe(proxyUri);
    expect(asked.proxyRoutes).toContain("https://api.anthropic.com");
  });

  it("finds installed apps through main", async () => {
    expect(await installedAppsHereAmong(["on.mail", "off.notes"])).toEqual(
      new Set(["on.mail"]),
    );
    expect(asked.installedApps).toEqual([["on.mail", "off.notes"]]);
  });

  it("trusts the system's certificates that are in date", () => {
    const trusted = new Set(tls.getCACertificates("default"));
    const current = withoutExpired(tls.getCACertificates("system"), Date.now());
    expect(current.filter((cert) => !trusted.has(cert))).toEqual([]);
  });

  it("keeps as many stack frames as main, and logs the AI SDK's warnings itself", () => {
    expect(Error.stackTraceLimit).toBe(STACK_FRAME_LIMIT);
    expect(globalThis.AI_SDK_LOG_WARNINGS).toBeTypeOf("function");
  });
});

describe("reportProcessErrors", () => {
  it("reports each error nothing caught through the workspace, and a network drop only to stderr", () => {
    const captureException = spyOnReports();
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    try {
      const target = new EventEmitter();
      reportProcessErrors(target);
      const thrown = new Error("thrown");
      const rejected = new Error("rejected");
      const dropped = Object.assign(new Error("read ECONNRESET"), {
        code: "ECONNRESET",
      });

      target.emit("uncaughtException", thrown);
      target.emit("unhandledRejection", rejected);
      target.emit("unhandledRejection", dropped);

      expect(captureException.mock.calls).toEqual([
        [
          thrown,
          { handled: false, heldBack: 0, mechanism: "uncaughtException" },
        ],
        [
          rejected,
          { handled: false, heldBack: 0, mechanism: "unhandledRejection" },
        ],
      ]);
      expect(stderr).toHaveBeenCalledWith(
        expect.stringContaining("unhandledRejection from a network failure"),
      );
    } finally {
      stderr.mockRestore();
    }
  });

  it("reports an error that keeps coming a few times a minute, then once more with how many it held back", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    onTestFinished(() => {
      vi.useRealTimers();
    });
    const captureException = spyOnReports();
    const target = new EventEmitter();
    reportProcessErrors(target);
    // Rejected in one place, a new error with another id each time.
    const reject = (id: number) => {
      target.emit(
        "unhandledRejection",
        new Error(`Chat ${id} could not be read`),
      );
    };

    for (let id = 0; id < 40; id++) {
      reject(id);
    }
    expect(captureException).toHaveBeenCalledTimes(5);
    target.emit("unhandledRejection", new TypeError("another problem"));
    expect(captureException).toHaveBeenCalledTimes(6);

    vi.advanceTimersByTime(60_000);
    reject(40);
    expect(captureException).toHaveBeenLastCalledWith(
      expect.objectContaining({ message: "Chat 40 could not be read" }),
      { handled: false, heldBack: 35, mechanism: "unhandledRejection" },
    );
  });

  it("keeps what is thrown before a reporter is installed and reports each once after", () => {
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    onTestFinished(() => {
      stderr.mockRestore();
    });
    // A process before its reporter is installed.
    vi.spyOn(reporter, "hasReporter").mockReturnValue(false);
    const captureException = spyOnReports();
    const target = new EventEmitter();
    reportProcessErrors(target);
    const early = new Error("thrown while starting");
    target.emit("uncaughtException", early);
    expect(captureException).not.toHaveBeenCalled();
    expect(stderr).toHaveBeenCalledWith(
      expect.stringContaining("thrown while starting"),
    );

    vi.mocked(reporter.hasReporter).mockRestore();
    reportErrorsSoFar();
    reportErrorsSoFar();

    expect(captureException.mock.calls).toEqual([
      [early, { handled: false, heldBack: 0, mechanism: "uncaughtException" }],
    ]);
  });

  it("says once that writes fail on a full disk, and reports none of them", () => {
    const captureException = spyOnReports();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => {
      warn.mockRestore();
    });
    const target = new EventEmitter();
    reportProcessErrors(target);

    for (let write = 0; write < 3; write++) {
      target.emit(
        "unhandledRejection",
        Object.assign(new Error("ENOSPC: no space left on device, write"), {
          code: "ENOSPC",
          syscall: "write",
        }),
      );
    }

    expect(captureException).not.toHaveBeenCalled();
    expect(warn.mock.calls).toEqual([
      ["A write failed with ENOSPC; later ones are left out"],
    ]);
  });

  it("leaves out an error that reporting another raised", async () => {
    const target = new EventEmitter();
    const captureException = spyOnReports().mockImplementationOnce(() => {
      queueMicrotask(() => {
        target.emit("unhandledRejection", new Error("The link closed"));
      });
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    onTestFinished(() => {
      warn.mockRestore();
    });
    reportProcessErrors(target);

    target.emit("uncaughtException", new Error("thrown"));
    await new Promise(setImmediate);

    expect(captureException).toHaveBeenCalledTimes(1);
  });

  it("writes an error the workspace could not take to stderr, and never throws from a listener", () => {
    spyOnReports().mockImplementation(() => {
      throw new Error("capture failed");
    });
    const stderr = vi
      .spyOn(process.stderr, "write")
      .mockImplementation(() => true);
    try {
      const target = new EventEmitter();
      reportProcessErrors(target);
      expect(() =>
        target.emit("uncaughtException", new Error("thrown")),
      ).not.toThrow();
      expect(stderr).toHaveBeenCalledWith(
        expect.stringContaining("uncaughtException: Error: thrown"),
      );

      stderr.mockImplementation(() => {
        throw new Error("stderr closed");
      });
      expect(() =>
        target.emit("unhandledRejection", new Error("rejected")),
      ).not.toThrow();
    } finally {
      stderr.mockRestore();
    }
  });
});
