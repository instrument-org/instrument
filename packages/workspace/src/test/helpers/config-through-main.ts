import { isEqual, pick } from "radashi";
import { MessageChannel } from "node:worker_threads";

import { overPort, serveOnPort } from "../../lib/workspace-host/link";
import {
  type MainClient,
  mainClientOver,
  mainLinkOver,
  processWideFromMain,
  serveMain,
  servicesFromMain,
} from "../../lib/workspace-host/main-contract";
import { type FromMain } from "../../lib/workspace-host/main-contract/from-main";
import { mainStateOf } from "../../lib/workspace-host/main-state";
import { browserStateOf } from "../../lib/workspace-host/main-state/browser";
import {
  rethrowWireErrors,
  throwWireErrors,
} from "../../lib/workspace-host/wire-error";
import { createSnapshot } from "../../lib/snapshot";
import {
  type BrowserTargetId,
  browserTargetOf,
  type WorkspaceConfig,
} from "../../types";
import {
  type MainServices,
  type MainState,
} from "../../lib/workspace-host/protocol";
import { type MainAsConfig, servicesOfConfig } from "./services-of-config";
import { type WorkspacePlaces } from "../../lib/workspace-places";
import {
  type ProcessWide,
  servicesAsConfig,
} from "../../lib/config-of-services";
import { type WorkspaceAreas } from "../../lib/workspace-services";
import { areasOfConfig } from "./areas-of-config";
import { NOOP_MODEL_CACHES } from "./noop-model-caches";

/** What main has beyond what every main has, read from the config it serves, as main's own leaves out what it lacks. */
function startOf(config: MainAsConfig): FromMain["start"] {
  return {
    canAnswerTabAsks: config.tabs !== undefined,
    hasCamera: config.windowCamera !== undefined,
    hasPersonHistory: config.readPersonHistory !== undefined,
    hasWindow: !config.browser.hasNoWindow,
    ...(config.apps.oauth && { signInRelay: "https://api.example" }),
  };
}

/**
 * `host` with each function left out that `main` has none at, as a group
 * whose functions are all left out: the host gives the rest of the
 * config's functions whatever main has, since Studio's main has them all,
 * so this stands in for a main whose config leaves one out.
 */
function leaveOutWhatMainLacks<T extends object>(host: T, main: unknown): T {
  const kept: Record<string, unknown> = {};
  const members: [string, unknown][] = Object.entries(host);
  for (const [name, member] of members) {
    const mains: unknown =
      typeof main === "object" && main !== null
        ? Reflect.get(main, name)
        : undefined;
    if (typeof member === "function") {
      if (typeof mains === "function") {
        kept[name] = member;
      }
    } else if (
      typeof member === "object" &&
      member !== null &&
      Object.getPrototypeOf(member) === Object.prototype
    ) {
      const group = leaveOutWhatMainLacks(member, mains);
      if (mains !== undefined || Object.keys(group).length > 0) {
        kept[name] = group;
      }
    } else {
      kept[name] = member;
    }
  }
  // The same members as `host`, less the ones main lacks.
  return kept as T;
}

/** The model caches, the host's own files, as a test's config has them. */
type HostCaches = Pick<
  WorkspaceConfig,
  "imageModelCache" | "modelCache" | "videoModelCache"
>;

/**
 * `host` with what the host keeps of its own taken from `config` in
 * process: the model caches, its files, the apps' keys, connections and
 * sign-ins, whose pages are still shown by main, and the routes, which it reads from main once a run (`loadModelRoutes`), with the accounts unavailable
 * still read as the host reads them.
 */
function ownOf<
  T extends Pick<Partial<WorkspaceConfig>, "apps" | "modelRoutes">,
>(host: T, config: MainAsConfig): T & HostCaches {
  const routes = config.modelRoutes;
  const hostRoutes = host.modelRoutes;
  const { oauth: hostOauth, ...hostApps } = host.apps ?? {};
  const { oauth } = config.apps;
  return {
    ...host,
    apps: {
      ...hostApps,
      ...pick(config.apps, [
        "connections",
        "forget",
        "getCredentials",
        "saveCredentials",
        "storedFor",
      ]),
      ...(hostOauth &&
        oauth && { oauth: { ...oauth, pages: hostOauth.pages } }),
    },
    ...pick(config, ["imageModelCache", "modelCache", "videoModelCache"]),
    ...(routes &&
      hostRoutes && {
        modelRoutes: {
          read: () => routes.read(),
          remember: (key: string, providerConfigId: string) => {
            routes.remember(key, providerConfigId);
          },
          unavailable: () => hostRoutes.unavailable(),
        },
      }),
  };
}

/**
 * `config` as the workspace's host has it from a main serving it, in this
 * process over a node MessageChannel: served as main's services
 * (`servicesOfConfig`), with `services` where given, then read back through
 * `servicesFromMain` and `processWideFromMain`.
 * The host's copy of main's state is read from `config`'s own functions, the
 * browser's for each page it was asked to open, and read again after
 * each call and notice main answers, as main pushes a change to it before
 * that answer arrives. `start` says what main has beyond every main, by
 * default what `config` has. A function `config` leaves out, the host's
 * config leaves out too. Answers what the host has, as its
 * services and what it does process-wide and flat as its config has them;
 * its client of main's services; and `close`, which closes the channel. A batch of
 * notices that fails to post goes to `failed`.
 */
export function configThroughMain(
  config: MainAsConfig,
  {
    failed,
    services,
    start = startOf(config),
  }: {
    failed: (error: unknown) => void;
    services?: Partial<MainServices>;
    start?: FromMain["start"];
  },
): {
  close: () => void;
  config: Omit<WorkspaceConfig, keyof WorkspacePlaces>;
  main: MainClient;
  processWide: ProcessWide;
  services: WorkspaceAreas;
} {
  const targets = new Set<BrowserTargetId>();
  const { pages } = config;
  const served: MainAsConfig = {
    ...config,
    ...(pages && {
      pages: {
        ...pages,
        open: (page, signal) => {
          targets.add(browserTargetOf(page.tabId));
          return pages.open(page, signal);
        },
      },
    }),
  };
  const stateNow = (): MainState => ({
    ...mainStateOf(config),
    ...browserStateOf(config, [...targets]),
  });
  const state = createSnapshot<MainState>("Main's state");
  state.set(stateNow());

  const channel = new MessageChannel();
  // Held open by nothing but the calls on it, as a call in process is.
  channel.port1.unref();
  channel.port2.unref();
  serveOnPort(
    serveMain(servicesOfConfig(served, services)),
    channel.port2,
    {},
    {
      interceptors: [
        throwWireErrors,
        async ({ next }) => {
          const answer = await next();
          const now = stateNow();
          if (!isEqual(now, state.current())) {
            state.set(now);
          }
          return answer;
        },
      ],
    },
  );
  const { client } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const main = mainClientOver(mainLinkOver(client, failed));
  const hosts = servicesAsConfig({
    processWide: processWideFromMain({ main, start, state }),
    services: servicesFromMain({
      main,
      modelCaches: {
        ...NOOP_MODEL_CACHES,
        ...pick(config, ["imageModelCache", "modelCache", "videoModelCache"]),
      },
      start,
      state,
    }),
  });
  const asHost = ownOf(leaveOutWhatMainLacks(hosts, config), config);
  return {
    close: () => {
      channel.port1.close();
      channel.port2.close();
    },
    config: asHost,
    main,
    processWide: pick(asHost, [
      "captureException",
      "programsWithoutSandbox",
      "reportUnseenError",
    ]),
    services: areasOfConfig(asHost),
  };
}
