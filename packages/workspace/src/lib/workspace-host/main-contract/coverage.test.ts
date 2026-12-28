// land: every landing. Its last test reads the source of both packages as
// text, which `vitest related` cannot trace to the change that breaks it.
// turn end: packages/workspace/src/**/*.ts with notServedYet, apps/studio/src/**/*.ts with notServedYet
import fs from "node:fs";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { createSnapshot } from "../../snapshot";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { CROSSINGS, type HostServices, type MainState } from "../protocol";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import {
  mainServicesOf,
  standInMain,
} from "../../../test/helpers/stand-in-main";
import { mainClientOver, mainLinkOver, servicesFromMain } from ".";
import { serveMain } from "./serve-main";
import { NOOP_MODEL_CACHES } from "../../../test/helpers/noop-model-caches";
import { telemetryFromMain } from "./telemetry";

/** The member at `at` of `services`, a dotted path. */
function memberAt(services: object, at: string): unknown {
  let member: unknown = services;
  for (const name of at.split(".")) {
    member =
      typeof member === "object" && member !== null
        ? Reflect.get(member, name)
        : undefined;
  }
  return member;
}

/**
 * `services` with a function at each of `paths` it has none at, made by
 * `make` from the path: each group on the way copied, so `services` itself
 * is left as it is.
 */
function withFunctionsAt(
  services: object,
  paths: readonly string[],
  make: (at: string) => () => void,
): object {
  const copy: Record<string, unknown> = { ...services };
  const copied = new WeakSet<object>([copy]);
  for (const at of paths) {
    const names = at.split(".");
    const leaf = names.pop() ?? at;
    let group = copy;
    for (const name of names) {
      const next: unknown = group[name];
      const own: Record<string, unknown> =
        typeof next === "object" && next !== null && copied.has(next)
          ? (next as Record<string, unknown>)
          : { ...(typeof next === "object" ? next : {}) };
      copied.add(own);
      group[name] = own;
      group = own;
    }
    if (typeof group[leaf] !== "function") {
      group[leaf] = make(at);
    }
  }
  return copy;
}

const channels: MessageChannel[] = [];
afterEach(() => {
  for (const { port1, port2 } of channels.splice(0)) {
    port1.close();
    port2.close();
  }
});

/**
 * What the host has of main over a node MessageChannel, main serving
 * services whose every function notes in `reached` that it was called. Main's
 * state is read from a stand-in main with every function it can have, so
 * every member a capability leaves out is there.
 */
function hostServicesOverPort(reached: Set<string>) {
  // Only functions are served, each answering nothing: the host reads no
  // value through a row.
  const served = withFunctionsAt({}, Object.keys(CROSSINGS), (at) => () => {
    reached.add(at);
  }) as HostServices;
  // Built from the stand-in, which has every required member.
  const main = withFunctionsAt(
    standInMain(),
    Object.keys(CROSSINGS),
    () => () => undefined,
  ) as HostServices;
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(mainServicesOf(served)),
    channel.port2,
    {},
    {
      interceptors: [throwWireErrors],
    },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const state = createSnapshot<MainState>("Main's state");
  state.set(mainStateOf(main));
  const failures: unknown[] = [];
  const parts = {
    main: mainClientOver(mainLinkOver(client, (error) => failures.push(error))),
    start: {
      canAnswerTabAsks: true,
      hasCamera: true,
      hasPersonHistory: true,
      hasWindow: true,
      signInRelay: "https://api.example",
      viewRule: { chatCopies: [], refused: [], viewable: [], work: [] },
    },
    state,
  };
  const host: HostServices = {
    ...servicesFromMain({ ...parts, modelCaches: NOOP_MODEL_CACHES }),
    telemetry: telemetryFromMain({ client: parts.main }),
  };
  return { failures, host };
}

/**
 * The arguments of the functions the host reads its arguments in: a write
 * over its copy of main's state, held until main applies the notice, and an
 * acquire, which names its lease in the request.
 */
const ARGUMENTS: Partial<Record<keyof typeof CROSSINGS, unknown[]>> = {
  "hosted.hostedLimiter.acquire": [{ key: "" }],
  "telemetry.reportUnseenError": ["error", {}],
};

/** Calls `member` with `args`, answering how it failed, if it did. */
async function failureOf(
  member: unknown,
  args: unknown[] = [],
): Promise<unknown> {
  try {
    // Every other function takes calls with its arguments
    // left out.
    await (member as (...args: unknown[]) => unknown)(...args);
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("what the host has of main", () => {
  it("has every function main can have, each reaching main only where it crosses", async () => {
    const reached = new Set<string>();
    const { failures, host } = hostServicesOverPort(reached);

    const missing = Object.keys(CROSSINGS).filter(
      (at) => typeof memberAt(host, at) !== "function",
    );
    expect(missing).toEqual([]);
    const calls = Object.keys(CROSSINGS).map((at) =>
      failureOf(memberAt(host, at), ARGUMENTS[at as keyof typeof CROSSINGS]),
    );

    const crossing = Object.entries(CROSSINGS).flatMap(([at, crossed]) =>
      crossed === "mirror" || crossed === "host" ? [] : [at],
    );
    await expect
      .poll(() => crossing.filter((at) => !reached.has(at)))
      .toEqual([]);
    const answeredHere = Object.entries(CROSSINGS).flatMap(([at, crossed]) =>
      (crossed === "mirror" || crossed === "host") && reached.has(at)
        ? [at]
        : [],
    );
    expect(answeredHere).toEqual([]);
    const notServed = (await Promise.all(calls)).filter(
      (error) =>
        error instanceof Error && error.message.includes("not served yet"),
    );
    expect(notServed).toEqual([]);
    expect(failures).toEqual([]);
  });
});

const REPO_ROOT = path.resolve(import.meta.dirname, "../../../../../..");

/** Every TypeScript source file under `dir`, tests and test helpers left out. */
function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const at = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "test" ||
        entry.name === "tests" ||
        entry.name === "node_modules"
        ? []
        : sourceFiles(at);
    }
    return /\.tsx?$/.test(entry.name) && !/\.test(-d)?\.tsx?$/.test(entry.name)
      ? [at]
      : [];
  });
}

describe("what main and the host serve each other", () => {
  // Fails, naming each, until every stub left for later work is filled.
  // Reads every source file of both packages, seconds on a busy disk.
  it("has no row left answering not served yet", { timeout: 60_000 }, () => {
    const stubs = [
      path.join(REPO_ROOT, "packages/workspace/src"),
      path.join(REPO_ROOT, "apps/studio/src"),
    ]
      .flatMap(sourceFiles)
      .filter((file) => path.basename(file) !== "not-served-yet.ts")
      .flatMap((file) =>
        [
          ...fs
            .readFileSync(file, "utf8")
            .matchAll(/notServedYet(?:Group)?(?:<[^>]*>)?\(\s*"([^"]+)"/g),
        ].map(
          ([, row]) =>
            `${path.relative(REPO_ROOT, file).replaceAll("\\", "/")}: ${row ?? ""}`,
        ),
      );
    expect(stubs).toEqual([]);
  });
});
