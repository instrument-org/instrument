import { isEqual, pick } from "radashi";
import { MessageChannel } from "node:worker_threads";

import { overPort, serveOnPort } from "../../lib/workspace-host/link";
import {
  type MainClient,
  mainClientOver,
  mainLinkOver,
  servicesFromMain,
} from "../../lib/workspace-host/main-contract";
import { serveMain } from "../../lib/workspace-host/main-contract/serve-main";
import { type FromMain } from "../../lib/workspace-host/main-contract/from-main";
import { mainStateOf } from "../../lib/workspace-host/main-state";
import { browserStateOf } from "../../lib/workspace-host/main-state/browser";
import {
  rethrowWireErrors,
  throwWireErrors,
} from "../../lib/workspace-host/wire-error";
import { createSnapshot } from "../../lib/snapshot";
import { type BrowserTargetId, browserTargetOf } from "../../types";
import {
  type HostServices,
  type MainServices,
  type MainState,
} from "../../lib/workspace-host/protocol";
import { mainServicesOf } from "./stand-in-main";
import { telemetryFromMain } from "../../lib/workspace-host/main-contract/telemetry";
import { NOOP_MODEL_CACHES } from "./noop-model-caches";

/** What `main` has beyond what every main has, as main's own leaves out what it lacks. */
function startOf(main: HostServices): FromMain["start"] {
  return {
    canAnswerTabAsks: main.tabHost.tabs !== undefined,
    hasCamera: main.tabHost.windowCamera !== undefined,
    hasPersonHistory: main.personData.readPersonHistory !== undefined,
    hasWindow: !main.browser.hasNoWindow,
    ...(main.apps.oauth && { signInRelay: "https://api.example" }),
  };
}

/**
 * `host` with each function left out that `main` has none at, as a group
 * whose functions are all left out: the host gives the rest of its
 * services' functions whatever main has, since Studio's main has them all,
 * so this stands in for a main that leaves one out.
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

/**
 * `host` with what the host keeps of its own taken from `main` in process:
 * the model caches, its files, the apps' keys, connections and sign-ins,
 * whose pages are still shown by main, and the routes, which it reads from
 * main once a run (`loadModelRoutes`), with the accounts unavailable still
 * read as the host reads them.
 */
function ownOf(host: HostServices, main: HostServices): HostServices {
  const routes = main.models.modelRoutes;
  const hostRoutes = host.models.modelRoutes;
  const { oauth: hostOauth, ...hostApps } = host.apps;
  const { oauth } = main.apps;
  return {
    ...host,
    apps: {
      ...hostApps,
      ...pick(main.apps, [
        "connections",
        "forget",
        "getCredentials",
        "saveCredentials",
        "storedFor",
      ]),
      ...(hostOauth &&
        oauth && { oauth: { ...oauth, pages: hostOauth.pages } }),
    },
    models: {
      ...host.models,
      ...pick(main.models, [
        "imageModelCache",
        "modelCache",
        "videoModelCache",
      ]),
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
    },
  };
}

/**
 * What the workspace's host has of `main`, in this process over a node
 * MessageChannel: served as main's services (`mainServicesOf`), with
 * `services` where given, then read back through `servicesFromMain` and
 * `telemetryFromMain`. The host's copy of main's state is read from `main`'s
 * own functions, the browser's for each page it was asked to open, and read
 * again after each call and notice main answers, as main pushes a change to
 * it before that answer arrives. `start` says what main has beyond every
 * main, by default what `main` has. A function `main` leaves out, the host
 * leaves out too. Answers what the host has; its client of main's services;
 * and `close`, which closes the channel. A batch of notices that fails to
 * post goes to `failed`.
 */
export function servicesThroughMain(
  main: HostServices,
  {
    failed,
    services,
    start = startOf(main),
  }: {
    failed: (error: unknown) => void;
    services?: Partial<MainServices>;
    start?: FromMain["start"];
  },
): { client: MainClient; close: () => void; host: HostServices } {
  const targets = new Set<BrowserTargetId>();
  const { pages } = main.tabHost;
  const served: HostServices = {
    ...main,
    ...(pages && {
      tabHost: {
        ...main.tabHost,
        pages: {
          ...pages,
          open: (page, signal) => {
            targets.add(browserTargetOf(page.tabId));
            return pages.open(page, signal);
          },
        },
      },
    }),
  };
  const stateNow = (): MainState => ({
    ...mainStateOf(main),
    ...browserStateOf(main, [...targets]),
  });
  const state = createSnapshot<MainState>("Main's state");
  state.set(stateNow());

  const channel = new MessageChannel();
  // Held open by nothing but the calls on it, as a call in process is.
  channel.port1.unref();
  channel.port2.unref();
  serveOnPort(
    serveMain(mainServicesOf(served, services)),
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
  const { client: link } = overPort(channel.port1, {
    interceptors: [rethrowWireErrors],
  });
  const client = mainClientOver(mainLinkOver(link, failed));
  const host: HostServices = {
    ...servicesFromMain({
      main: client,
      modelCaches: {
        ...NOOP_MODEL_CACHES,
        ...pick(main.models, [
          "imageModelCache",
          "modelCache",
          "videoModelCache",
        ]),
      },
      start,
      state,
    }),
    telemetry: telemetryFromMain({ client }),
  };
  return {
    client,
    close: () => {
      channel.port1.close();
      channel.port2.close();
    },
    host: ownOf(leaveOutWhatMainLacks(host, main), main),
  };
}
