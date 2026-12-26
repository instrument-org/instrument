// land: every landing. Its last test reads the source of both packages as
// text, which `vitest related` cannot trace to the change that breaks it.
// turn end: packages/workspace/src/**/*.ts with notServedYet, apps/studio/src/**/*.ts with notServedYet
import fs from "node:fs";
import path from "node:path";
import { MessageChannel } from "node:worker_threads";
import { afterEach, describe, expect, it } from "vitest";

import { StoreId } from "../../../schemas/store-id";
import { type WorkspaceConfig } from "../../../types";
import { createSnapshot } from "../../snapshot";
import { getWorkspaceConfig } from "../../workspace-config";
import { overPort, serveOnPort } from "../link";
import { mainStateOf } from "../main-state";
import { CROSSINGS, type MainState, type StartValues } from "../protocol";
import { rethrowWireErrors, throwWireErrors } from "../wire-error";
import { servicesOfConfig } from "../../../test/helpers/services-of-config";
import { configFromMain, mainClientOver, mainLinkOver, serveMain } from ".";

type AnyFunction = (...args: never[]) => unknown;

/** A value no function is in: a path's branded string among them. */
type Primitive = bigint | boolean | number | string | symbol;

/** Whether `T` has a function anywhere in it, as deep as the config nests. */
type HasFunction<T, Depth extends unknown[] = []> = Depth["length"] extends 4
  ? false
  : T extends AnyFunction
    ? true
    : T extends Primitive | readonly unknown[]
      ? false
      : T extends object
        ? true extends {
            [K in keyof T]-?: HasFunction<
              NonNullable<T[K]>,
              [...Depth, unknown]
            >;
          }[keyof T]
          ? true
          : false
        : false;

/**
 * Each member of `T` by its dotted path, where `Leaf` says it is a function
 * (`true`) or a plain value (`false`): each member of a group that has a
 * function in it is named on its own.
 */
type MemberPath<
  T,
  Leaf extends boolean,
  Prefix extends string = "",
  Depth extends unknown[] = [],
> = Depth["length"] extends 4
  ? never
  : {
      [K in keyof T & string]-?: NonNullable<T[K]> extends AnyFunction
        ? Leaf extends true
          ? `${Prefix}${K}`
          : never
        : HasFunction<NonNullable<T[K]>> extends true
          ? MemberPath<
              NonNullable<T[K]>,
              Leaf,
              `${Prefix}${K}.`,
              [...Depth, unknown]
            >
          : Leaf extends true
            ? never
            : `${Prefix}${K}`;
    }[keyof T & string];

/**
 * How the host has each plain value of the workspace config:
 *
 * - `start`: main hands it the host as it starts it (`StartValues`), or,
 *   for `browser.hasNoWindow`, it follows from the host's start flags.
 * - `mirror`: read from its copy of main's state as the config is built.
 * - `host`: made in the host from its start values.
 */
const VALUES = {
  appVersion: "start",
  "browser.hasNoWindow": "start",
  chatsDir: "host",
  deviceId: "start",
  knownFolders: "start",
  legacyTasksDir: "host",
  macAppsServer: "start",
  macHelperBinPath: "start",
  mxcExecPath: "start",
  nativeSandbox: "start",
  nodeExecEnv: "start",
  outputDir: "start",
  pnpmBinPath: "start",
  programsWithoutSandbox: "mirror",
  reasoningEffort: "start",
  registryDir: "start",
  rootDir: "start",
  runtimeDir: "start",
  seatbeltHelperPath: "start",
  systemSkillsDir: "start",
  tempFolders: "start",
  userDataDir: "start",
  uutilsDir: "start",
  uutilsOutsideSandbox: "start",
  uvBinPath: "start",
  workFoldersDir: "start",
  workspaceDbFile: "start",
  workspaceMachineDir: "start",
} as const satisfies Record<
  MemberPath<WorkspaceConfig, false>,
  "host" | "mirror" | "start"
>;

type StartPath = {
  [P in keyof typeof VALUES]: (typeof VALUES)[P] extends "start" ? P : never;
}[keyof typeof VALUES];
/** The start values the config has: `legacyTasks` is only the workspace's input, which the config keeps as `legacyTasksDir`. */
type StartValueName = Exclude<keyof StartValues, "legacyTasks">;
// Every value sorted as `start` is a start value, and every start value is
// sorted as one: else this fails to type-check.
const startValuesSorted: [Exclude<StartPath, "browser.hasNoWindow">] extends [
  StartValueName,
]
  ? [StartValueName] extends [Exclude<StartPath, "browser.hasNoWindow">]
    ? true
    : false
  : false = true;

/** The member at `at` of `config`, a dotted path. */
function memberAt(config: object, at: string): unknown {
  let member: unknown = config;
  for (const name of at.split(".")) {
    member =
      typeof member === "object" && member !== null
        ? Reflect.get(member, name)
        : undefined;
  }
  return member;
}

/**
 * `config` with a function at each of `paths` it has none at, made by
 * `make` from the path: each group on the way copied, so `config` itself is
 * left as it is.
 */
function withFunctionsAt(
  config: object,
  paths: readonly string[],
  make: (at: string) => () => void,
): object {
  const copy: Record<string, unknown> = { ...config };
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
 * The workspace config as the host has it from main over a node
 * MessageChannel, main serving a config whose every function notes in
 * `reached` that it was called. Main's state is read from the test setup's
 * config with every function a config can have, so every member a
 * capability leaves out is there.
 */
function hostConfigOverPort(reached: Set<string>) {
  // Only functions are served, each answering nothing: the host reads no
  // value through a row.
  const served = withFunctionsAt({}, Object.keys(CROSSINGS), (at) => () => {
    reached.add(at);
  }) as WorkspaceConfig;
  // Built from the setup's config, which has every required member.
  const mainConfig = withFunctionsAt(
    { ...getWorkspaceConfig(), programsWithoutSandbox: true },
    Object.keys(CROSSINGS),
    () => () => undefined,
  ) as WorkspaceConfig;
  const channel = new MessageChannel();
  channels.push(channel);
  serveOnPort(
    serveMain(servicesOfConfig(served)),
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
  state.set(mainStateOf(mainConfig));
  const failures: unknown[] = [];
  const host = configFromMain({
    main: mainClientOver(mainLinkOver(client, (error) => failures.push(error))),
    start: {
      canAnswerTabAsks: true,
      hasCamera: true,
      hasPersonHistory: true,
      hasWindow: true,
      viewRule: { chatCopies: [], refused: [], viewable: [], work: [] },
    },
    state,
  });
  return { failures, host, mainConfig };
}

/**
 * The arguments of the functions the host reads its arguments in: a write
 * over its copy of main's state, held until main applies the notice, and an
 * acquire, which names its lease in the request.
 */
const ARGUMENTS: Partial<Record<keyof typeof CROSSINGS, unknown[]>> = {
  "hostedLimiter.acquire": [{ key: "" }],
  reportUnseenError: ["error", {}],
  "storedDefaultModel.save": ["model", {}],
  "tablessPages.keep": [{ chatId: "chat", tabId: StoreId.newTabId() }],
};

/** Whether `at` is a model cache's, which the host reads from its own files beside this config (`loadModelCaches`). */
function isModelCacheMember(at: string): boolean {
  return ["imageModelCache.", "modelCache.", "videoModelCache."].some((cache) =>
    at.startsWith(cache),
  );
}

/** Calls `member` with `args`, answering how it failed, if it did. */
async function failureOf(
  member: unknown,
  args: unknown[] = [],
): Promise<unknown> {
  try {
    // Every other function of the config takes calls with its arguments
    // left out.
    await (member as (...args: unknown[]) => unknown)(...args);
    return undefined;
  } catch (error) {
    return error;
  }
}

describe("the workspace config as the host has it from main", () => {
  it("has each value from where it is sorted", () => {
    expect(startValuesSorted).toBe(true);
    const { host, mainConfig } = hostConfigOverPort(new Set());

    const misplaced = Object.entries(VALUES).flatMap(([at, crossing]) => {
      const value = memberAt(host, at);
      switch (crossing) {
        case "mirror": {
          return value === memberAt(mainConfig, at)
            ? []
            : [`${at} is not main's`];
        }
        case "host":
        case "start": {
          // The host's start flags say whether main's browser has a window.
          if (at === "browser.hasNoWindow") {
            return value === false ? [] : [`${at} does not follow hasWindow`];
          }
          return value === undefined ? [] : [`${at} comes from main's config`];
        }
      }
    });
    expect(misplaced).toEqual([]);
  });

  it("has every function a config can have, each reaching main only where it crosses", async () => {
    const reached = new Set<string>();
    const { failures, host } = hostConfigOverPort(reached);

    const missing = Object.keys(CROSSINGS).filter(
      (at) =>
        typeof memberAt(host, at) !== "function" && !isModelCacheMember(at),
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
