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
 * workspace config (`configFromMain`).
 */
export interface FromMain {
  /** Main's services, as the host reaches them over its link. */
  client: MainClient;
  /**
   * Writes the fields `write` answers over the host's copy of main's state
   * at once, read over each push from main until `applied` settles: once
   * main has applied the notice the write stands for, the host reads main's
   * state alone.
   */
  hold: (
    write: (state: MainState) => Partial<MainState>,
    applied: Promise<void>,
  ) => void;
  /**
   * Takes into the host's copy of main's state fields main answered a call
   * with, read as main has them now, as a push of them would: only where
   * they differ from the copy.
   */
  takeIn: (fields: Partial<MainState>) => void;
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
  /**
   * The host's copy of main's state, which the synchronous reads answer
   * from, with the host's own writes held over it (`hold`).
   */
  state: { current(): MainState };
}
