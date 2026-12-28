import { type AnyRouter, os, type } from "@orpc/server";

import { applyNotices, noticeHandlers, serveRows } from "../crossing";
import { MAIN_ROWS, type MainServices, type Notice } from "../protocol";
import { captureFromHost, reportUnseenFromHost } from "./telemetry";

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
