import { type Snapshot } from "../../snapshot";
import { type MainState } from "../main-state";
import { type HostStart } from "../protocol";
import { type Notice } from "./notices";

/**
 * What each service's host side is handed to build its part of the
 * workspace config (`configFromMain`).
 */
export interface FromMain {
  /** oRPC's client of the config rows main serves (`serveConfigAsMain`), for `rowsFromMain`. */
  config: unknown;
  /** Tells main a notice, through the link's one notice lane. */
  say: (notice: Notice) => void;
  /** What main has for the workspace beyond what every main has. */
  start: Pick<
    HostStart,
    "canAnswerTabAsks" | "hasCamera" | "hasPersonHistory" | "hasWindow"
  >;
  /** The host's copy of main's state, which the synchronous reads answer from. */
  state: Snapshot<MainState>;
}
