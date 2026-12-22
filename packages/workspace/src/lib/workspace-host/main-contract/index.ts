import { mapEventIterator } from "@orpc/client";
import { type AnyRouter, createRouterClient, os, type } from "@orpc/server";

import { type WorkspaceInput } from "../../../machines/workspace";
import { type WorkspaceConfig } from "../../../types";
import { type Snapshot } from "../../snapshot";
import { crossPort } from "../crosses-port";
import { type MainState } from "../main-state";
import { browserReads } from "../main-state/browser";
import { appCredentialsFromMain, appCredentialsRows } from "./app-credentials";
import { browserFromMain, browserRows } from "./browser";
import { type CopierService, copierRows } from "./copier";
import { draftsFromMain, draftsRows } from "./drafts";
import { filesFromMain, filesRows } from "./files";
import { type FromMain } from "./from-main";
import { heldWrites } from "./held-writes";
import { hostedFromMain, hostedRows } from "./hosted";
import {
  type HostSetupService,
  hostSetupRows,
  type StartValues,
} from "./host-setup";
import { type LayoutMarksService, layoutMarksRows } from "./layout-marks";
import { type LogsService, logsRows } from "./logs";
import { modelsFromMain, modelsRows } from "./models";
import { applyNotices, type Notice, noticeLane } from "./notices";
import { personDataFromMain, personDataRows } from "./person-data";
import { preferencesFromMain, preferencesRows } from "./preferences";
import { printingFromMain, printingRows } from "./printing";
import { type ProcessesService, processesRows } from "./processes";
import { noticeHandlers, rowsFromMain, rowTable, serveRows } from "./rows";
import { type SchedulesService, schedulesRows } from "./schedules";
import { type ShellService, shellRows } from "./shell";
import { tabHostFromMain, tabHostRows } from "./tab-host";
import { captureFromHost, telemetryFromMain, telemetryRows } from "./telemetry";
import { trashFromMain, trashRows } from "./trash";

/**
 * What the host asks of main beyond the workspace config, one service per
 * file: the same in both flag states, reached in main's own process through
 * `mainClientInProcess`.
 */
export interface MainServices {
  copier: CopierService;
  hostSetup: HostSetupService;
  layoutMarks: LayoutMarksService;
  logs: LogsService;
  processes: ProcessesService;
  schedules: SchedulesService;
  shell: ShellService;
}

/** Main's services as the workspace reaches them (`mainClient()`). */
export type MainClient = MainServices;

/**
 * Every row main serves the host: the workspace config's (`config`), and
 * its services' (`services`).
 */
const mainRows = rowTable<{
  config: WorkspaceConfig;
  services: MainServices;
}>()({
  config: {
    ...appCredentialsRows,
    ...browserRows,
    ...draftsRows,
    ...filesRows,
    ...hostedRows,
    ...modelsRows,
    ...personDataRows,
    ...preferencesRows,
    ...printingRows,
    ...tabHostRows,
    ...telemetryRows,
    ...trashRows,
  },
  services: {
    copier: copierRows,
    hostSetup: hostSetupRows,
    layoutMarks: layoutMarksRows,
    logs: logsRows,
    processes: processesRows,
    schedules: schedulesRows,
    shell: shellRows,
  },
});

/**
 * The router main serves the host over the link's `main` port: the rows of
 * `config` and of `services`, and the notice lane for both, which applies
 * each notice in order and hands one that fails to `capture`.
 */
function serveMain({
  capture,
  config,
  services,
}: {
  capture: (error: unknown, notice: Notice) => void;
  config?: ConfigFromMain;
  services?: MainServices;
}): AnyRouter {
  const implementation = { config, services };
  const handlers = noticeHandlers(mainRows, implementation);
  return {
    config: serveRows(mainRows.config, config, ["config"]),
    notices: {
      post: os.input(type<Notice[]>()).handler(({ input }) => {
        applyNotices(input, handlers, capture);
      }),
    },
    services: serveRows(mainRows.services, services, ["services"]),
  };
}

/**
 * What main serves the host for the workspace config it built, or the
 * input it builds it from, and for its services where given: each config
 * row calls `config`'s own function, but for an exception the host
 * captured, which is rebuilt from how it crossed (`captureFromHost`). A
 * notice that fails is captured through `config.captureException`.
 */
export function serveConfigAsMain(
  config: ConfigFromMain,
  services?: MainServices,
): AnyRouter {
  return serveMain({
    capture: (error, notice) => {
      config.captureException(error, {
        area: "notice",
        data: { row: notice.row },
      });
    },
    config: {
      ...config,
      captureException: captureFromHost(config.captureException),
    },
    ...(services && { services }),
  });
}

/**
 * The host's link to main: oRPC's client of what main serves
 * (`serveConfigAsMain`), and the link's one notice lane, so notices from
 * the config and from the services keep the order they were said in.
 */
export interface MainLink {
  client: unknown;
  /** Tells main `notice`; settles once main has applied it (`noticeLane`). */
  say: (notice: Notice) => Promise<void>;
}

/** `client` as the host's link to main; a notice batch that fails to post goes to `failed`. */
export function mainLinkOver(
  client: unknown,
  failed: (error: unknown) => void,
): MainLink {
  // oRPC's client is a proxy that answers every name it is asked for.
  const notices = Reflect.get(client as object, "notices") as {
    post: (batch: Notice[]) => Promise<unknown>;
  };
  return {
    client,
    say: noticeLane({ failed, post: (batch) => notices.post(batch) }),
  };
}

/** A notice teller for the rows under `group`, which names them from there. */
function sayUnder(
  main: MainLink,
  group: string,
): (notice: Notice) => Promise<void> {
  return (notice) => main.say({ ...notice, row: `${group}.${notice.row}` });
}

/** Main's services as the host reaches them over `main`. */
export function mainClientOver(main: MainLink): MainClient {
  return rowsFromMain<MainServices, typeof mainRows.services>(
    mainRows.services,
    Reflect.get(main.client as object, "services"),
    sayUnder(main, "services"),
  );
}

/**
 * Main's services reached in main's own process, the way the host reaches
 * them over a port: through the same rows and notice lane, each input and
 * answer outside production crossing as it would to another process
 * (`crossPort`). A notice that fails goes to `captureException`.
 */
export function mainClientInProcess(
  implementation: MainServices,
  captureException: (error: unknown) => void,
): MainClient {
  const client = createRouterClient(
    serveMain({
      capture: (error) => {
        captureException(error);
      },
      services: implementation,
    }),
    {
      interceptors:
        process.env.NODE_ENV === "production"
          ? []
          : [
              async (options) => {
                const where = options.path.join(".");
                const output = await options.next({
                  ...options,
                  input: crossPort(options.input, `The input of ${where}`),
                });
                return isStream(output)
                  ? mapEventIterator(output, {
                      error: (error) => Promise.resolve(error),
                      value: (item) =>
                        Promise.resolve(crossPort(item, `An item of ${where}`)),
                    })
                  : crossPort(output, `The answer of ${where}`);
              },
            ],
    },
  );
  return mainClientOver(mainLinkOver(client, captureException));
}

function isStream(value: unknown): value is AsyncIteratorObject<unknown> {
  return (
    typeof value === "object" && value !== null && Symbol.asyncIterator in value
  );
}

/**
 * The workspace config as the host has it from main: everything but the
 * start values (`hostSetup.startValues`) and the model gateway, which the
 * host makes itself.
 */
export type ConfigFromMain = Omit<
  WorkspaceInput,
  keyof StartValues | "aiGatewayApp"
>;

/**
 * The workspace config the host runs on, each function reaching main over
 * `main`: calls and streams through main's rows, notices through the link's
 * notice lane, and the synchronous reads answered from `state`, the host's
 * copy of main's state, with the host's own writes to it held over it until
 * main has applied them (`heldWrites`). `start` says what main has beyond
 * what every main has; what it lacks is left out, as main leaves it out of
 * its own config.
 */
export function configFromMain({
  main,
  start,
  state,
}: {
  main: MainLink;
  start: FromMain["start"];
  state: Snapshot<MainState>;
}): ConfigFromMain {
  const held = heldWrites(state);
  const parts: FromMain = {
    config: Reflect.get(main.client as object, "config"),
    hold: held.hold,
    say: sayUnder(main, "config"),
    start,
    state: held.state,
  };
  return {
    ...appCredentialsFromMain(parts),
    ...draftsFromMain(parts),
    ...filesFromMain(parts),
    ...hostedFromMain(parts),
    ...modelsFromMain(parts),
    ...personDataFromMain(parts),
    ...preferencesFromMain(parts),
    ...printingFromMain(parts),
    ...tabHostFromMain(parts),
    ...telemetryFromMain(parts),
    ...trashFromMain(parts),
    browser: { ...browserFromMain(parts), ...browserReads(parts.state) },
  };
}
