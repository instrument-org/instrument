import { type RowsOf } from "../crossing";
import {
  type HostStart,
  type MAIN_ROWS,
  type MainServices,
  type MainState,
} from "../protocol";

/**
 * Main's services as the host reaches them (`mainClientOver`): each typed as
 * main serves it, but that each notice answers a promise that settles once
 * main has applied it (`noticeLane`).
 */
export type MainClient = RowsOf<MainServices, typeof MAIN_ROWS.services>;

/**
 * What each service's host side is handed to build its part of the
 * workspace's services (`servicesFromMain`).
 */
export interface FromMain {
  /** Main's services, as the host reaches them over its link. */
  client: MainClient;
  /** What main has for the workspace beyond what every main has. */
  start: Pick<
    HostStart,
    | "canAnswerTabAsks"
    | "downloader"
    | "hasCamera"
    | "hasPersonHistory"
    | "hasWindow"
    | "nativeModulePath"
    | "signInRelay"
    | "viewRule"
  >;
  /** The host's copy of main's state, which the synchronous reads answer from. */
  state: { current(): MainState };
}
