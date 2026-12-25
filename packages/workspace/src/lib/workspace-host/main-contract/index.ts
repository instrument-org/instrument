import { type AnyRouter, os, type } from "@orpc/server";

import { type WorkspaceInput } from "../../../machines/workspace";
import { platformWebSearch } from "../../platform-web-search";
import { type Snapshot } from "../../snapshot";
import { browserReads } from "../main-state/browser";
import { appCredentialsFromMain } from "./app-credentials";
import { browserFromMain } from "./browser";
import { draftsFromMain } from "./drafts";
import { filesFromMain } from "./files";
import { type FromMain } from "./from-main";
import { heldWrites } from "./held-writes";
import { hostedFromMain } from "./hosted";
import { modelsFromMain } from "./models";
import { personDataFromMain } from "./person-data";
import { preferencesFromMain } from "./preferences";
import { printingFromMain } from "./printing";
import {
  applyNotices,
  noticeHandlers,
  noticeLane,
  rowsFromMain,
  serveRows,
} from "../crossing";
import {
  MAIN_ROWS,
  type MainServices,
  type MainState,
  type Notice,
  type StartValues,
} from "../protocol";
import { tabHostFromMain } from "./tab-host";
import {
  captureFromHost,
  reportUnseenFromHost,
  telemetryFromMain,
} from "./telemetry";
import { trashFromMain } from "./trash";

/** Main's services as the workspace reaches them (`mainClient()`). */
export type MainClient = MainServices;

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
  const handlers = noticeHandlers(MAIN_ROWS, implementation);
  return {
    config: serveRows(MAIN_ROWS.config, config, ["config"]),
    notices: {
      post: os.input(type<Notice[]>()).handler(({ input }) => {
        applyNotices(input, handlers, capture);
      }),
    },
    services: serveRows(MAIN_ROWS.services, services, ["services"]),
  };
}

/**
 * What main serves the host for the workspace config it built, or the
 * input it builds it from, and for its services where given: each config
 * row calls `config`'s own function, but for an exception the host
 * captured or reports, which is rebuilt from how it crossed
 * (`captureFromHost`, `reportUnseenFromHost`). A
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
      reportUnseenError: reportUnseenFromHost(config.reportUnseenError),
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
  return rowsFromMain<MainServices, typeof MAIN_ROWS.services>(
    MAIN_ROWS.services,
    Reflect.get(main.client as object, "services"),
    sayUnder(main, "services"),
  );
}

/**
 * The workspace config as the host has it from main: everything but the
 * start values (`hostSetup.startValues`) and the web search, which the host
 * makes itself of what main hands it for each search (`platformWebSearch`).
 */
export type ConfigFromMain = Omit<
  WorkspaceInput,
  keyof StartValues | "webSearch"
>;

/**
 * The workspace config the host runs on, each function reaching main over
 * `main`: calls and streams through main's rows, notices through the link's
 * notice lane, and the synchronous reads answered from `state`, the host's
 * copy of main's state, with the host's own writes to it held over it until
 * main has applied them (`heldWrites`), and a web search made here of what
 * main hands it for each (`platformWebSearch`). `start` says what main has
 * beyond what every main has; what it lacks is left out, as main leaves it
 * out of its own config.
 */
export function configFromMain({
  main,
  start,
  state,
}: {
  main: MainLink;
  start: FromMain["start"];
  state: Snapshot<MainState>;
}): Omit<WorkspaceInput, keyof StartValues> {
  const held = heldWrites(state);
  const parts: FromMain = {
    config: Reflect.get(main.client as object, "config"),
    hold: held.hold,
    say: sayUnder(main, "config"),
    start,
    state: held.state,
  };
  const hosted = hostedFromMain(parts);
  const models = modelsFromMain(parts);
  return {
    ...appCredentialsFromMain(parts),
    ...draftsFromMain(parts),
    ...filesFromMain(parts),
    ...hosted,
    ...models,
    ...personDataFromMain(parts),
    ...preferencesFromMain(parts),
    ...printingFromMain(parts),
    ...tabHostFromMain(parts),
    ...telemetryFromMain(parts),
    ...trashFromMain(parts),
    browser: { ...browserFromMain(parts), ...browserReads(parts.state) },
    webSearch: platformWebSearch({
      limiter: hosted.hostedLimiter,
      noteRefusal: hosted.noteHostedRefusal,
      request: models.platformSearchRequest,
    }),
  };
}
