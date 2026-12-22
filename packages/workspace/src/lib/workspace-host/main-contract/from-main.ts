import { type MainState } from "../main-state";
import { type HostStart } from "../protocol";
import { type Notice } from "../crossing";

/**
 * What each service's host side is handed to build its part of the
 * workspace config (`configFromMain`).
 */
export interface FromMain {
  /** oRPC's client of the config rows main serves (`serveConfigAsMain`), for `rowsFromMain`. */
  config: unknown;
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
   * Tells main a notice, through the link's one notice lane; settles once
   * main has applied it (`noticeLane`).
   */
  say: (notice: Notice) => Promise<void>;
  /** What main has for the workspace beyond what every main has. */
  start: Pick<
    HostStart,
    | "canAnswerTabAsks"
    | "downloader"
    | "hasCamera"
    | "hasPersonHistory"
    | "hasWindow"
    | "nativeModulePath"
    | "viewRule"
  >;
  /**
   * The host's copy of main's state, which the synchronous reads answer
   * from, with the host's own writes held over it (`hold`).
   */
  state: { current(): MainState };
}
