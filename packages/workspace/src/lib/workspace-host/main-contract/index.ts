import { type AnyRouter, os, type } from "@orpc/server";

import { tellApp } from "../../agent-news";
import { type ModelCaches } from "../../model-access/model-caches";
import { platformWebSearch } from "../../platform-web-search";
import { type ProcessWide } from "../../config-of-services";
import { type WorkspaceAreas } from "../../workspace-services";
import { appListsReads } from "../main-state/app-lists";
import { browserReads } from "../main-state/browser";
import { programsWithoutSandboxFrom } from "../main-state/preferences";
import { appCredentialsFromMain } from "./app-credentials";
import { browserFromMain } from "./browser";
import { filesFromMain } from "./files";
import { type FromMain, type MainClient } from "./from-main";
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
import { MAIN_ROWS, type MainServices, type Notice } from "../protocol";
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
 * The services the host's workspace runs on, built of main's services as
 * the host reaches them (`main`): calls, streams and notices through each
 * service, and the synchronous reads answered from `state`, the host's copy
 * of main's state; the model lists the host keeps in files of its own
 * (`modelCaches`); and a web search made here of what main hands it for
 * each (`platformWebSearch`). `start` says what main has beyond what every
 * main has; what it lacks is left out, as main leaves it out of its own
 * services.
 */
export function servicesFromMain({
  main,
  modelCaches,
  start,
  state,
}: {
  main: MainClient;
  modelCaches: ModelCaches;
  start: FromMain["start"];
  state: FromMain["state"];
}): WorkspaceAreas {
  const parts: FromMain = { client: main, start, state };
  const hosted = hostedFromMain(parts);
  const models = { ...modelsFromMain(parts), ...modelCaches };
  return {
    apps: { ...appCredentialsFromMain(parts), ...appListsReads(state) },
    browser: { ...browserFromMain(parts), ...browserReads(state) },
    files: filesFromMain(parts),
    hosted: {
      ...hosted,
      webSearch: platformWebSearch({
        limiter: hosted.hostedLimiter,
        noteRefusal: (refusal) => {
          tellApp({ refusal, type: "requestRefused" });
        },
        request: models.platformSearchRequest,
      }),
    },
    models,
    personData: personDataFromMain(parts),
    preferences: preferencesFromMain(parts),
    printing: printingFromMain(parts),
    tabHost: tabHostFromMain(parts),
    trash: trashFromMain(parts),
  };
}

/**
 * What the host has from main that is the whole process's rather than a
 * service the workspace's code is handed: where its errors go, and whether
 * native commands may run with no sandbox.
 */
export function processWideFromMain({
  main,
  start,
  state,
}: {
  main: MainClient;
  start: FromMain["start"];
  state: FromMain["state"];
}): ProcessWide {
  return {
    ...telemetryFromMain({ client: main, start, state }),
    programsWithoutSandbox: programsWithoutSandboxFrom(state),
  };
}
