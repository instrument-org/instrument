import { type AnyRouter, os, type } from "@orpc/server";
import { isEqual } from "radashi";

import { tellApp } from "../../agent-news";
import { type ModelCaches } from "../../model-access/model-caches";
import { type WorkspaceInput } from "../../workspace";
import { platformWebSearch } from "../../platform-web-search";
import { type Snapshot } from "../../snapshot";
import { applyMainStateChange } from "../main-state";
import { appListsReads } from "../main-state/app-lists";
import { browserReads } from "../main-state/browser";
import { appCredentialsFromMain } from "./app-credentials";
import { browserFromMain } from "./browser";
import { filesFromMain } from "./files";
import { type FromMain, type MainClient } from "./from-main";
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

export type { MainClient } from "./from-main";

/**
 * The router main serves the host over the link's `main` port: the rows of
 * each of `services`, and the notice lane, which applies each notice in
 * order and hands one that fails to the telemetry service's
 * `captureException`. An exception the host captured or reports is rebuilt
 * from how it crossed before main has it (`captureFromHost`,
 * `reportUnseenFromHost`).
 */
export function serveMain(services: MainServices): AnyRouter {
  const { captureException, reportUnseenError } = services.telemetry;
  const served = {
    ...services,
    telemetry: {
      ...services.telemetry,
      captureException: captureFromHost(captureException),
      reportUnseenError: reportUnseenFromHost(reportUnseenError),
    },
  };
  const handlers = noticeHandlers(MAIN_ROWS, { services: served });
  return {
    notices: {
      post: os.input(type<Notice[]>()).handler(({ input }) => {
        applyNotices(input, handlers, (error, notice) => {
          captureException(error, {
            area: "notice",
            data: { row: notice.row },
          });
        });
      }),
    },
    services: serveRows(MAIN_ROWS.services, served, ["services"]),
  };
}

/**
 * The host's link to main: oRPC's client of what main serves
 * (`serveMain`), and the link's one notice lane, so notices keep the order
 * they were said in.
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

/** Main's services as the host reaches them over `main`. */
export function mainClientOver(main: MainLink): MainClient {
  return rowsFromMain<MainServices, typeof MAIN_ROWS.services>(
    MAIN_ROWS.services,
    Reflect.get(main.client as object, "services"),
    (notice) => main.say({ ...notice, row: `services.${notice.row}` }),
  );
}

/**
 * The workspace config the host runs on, built of main's services as the
 * host reaches them (`main`): calls, streams and notices through each
 * service, and the synchronous reads answered from `state`, the host's copy
 * of main's state, with the host's own writes to it held over it until main
 * has applied them (`heldWrites`), and a web search made here of what main
 * hands it for each (`platformWebSearch`). Everything but the start values
 * (`hostSetup.startValues`). `start` says what main has beyond what every
 * main has; what it lacks is left out, as main leaves it out of its own
 * services.
 */
export function configFromMain({
  main,
  start,
  state,
}: {
  main: MainClient;
  start: FromMain["start"];
  state: Snapshot<MainState>;
}): Omit<WorkspaceInput, keyof ModelCaches | keyof StartValues> {
  const held = heldWrites(state);
  const parts: FromMain = {
    client: main,
    hold: held.hold,
    start,
    state: held.state,
    takeIn: (fields) => {
      const sent = state.current();
      const changed = Object.fromEntries(
        Object.entries(fields).filter(
          ([field, value]) => !isEqual(value, Reflect.get(sent, field)),
        ),
      );
      if (Object.keys(changed).length > 0) {
        applyMainStateChange(state, changed);
      }
    },
  };
  const hosted = hostedFromMain(parts);
  const models = modelsFromMain(parts);
  return {
    ...appCredentialsFromMain(parts),
    ...appListsReads(parts.state),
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
      noteRefusal: (refusal) => {
        tellApp({ refusal, type: "requestRefused" });
      },
      request: models.platformSearchRequest,
    }),
  };
}
