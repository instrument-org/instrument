import { type SessionMessage } from "../../schemas/session/message";
import { type Stopper } from "../../schemas/stop-notice";
import { type StoreId } from "../../schemas/store-id";
import { startsTurn } from "../chat/starts-turn";
import { type DeviceId } from "./device-id";

/** A device's newest stop of a session. */
export interface SessionStop {
  at: Date;
  by: Stopper;
  /** The device that wrote it. */
  device: DeviceId;
  /** The message that began the turn it ended, where that turn ran on `device`. */
  turn?: StoreId.Message;
}

/**
 * The newest of the devices' stops of a session that ended the turn it is
 * on. A device can write a stop of its own turn long after another device's
 * turn began (it was asleep, or its records were slow to sync), and that one
 * says nothing about the later turn. `stops` come oldest first.
 */
export function standingStop(
  stops: readonly SessionStop[],
  messages: readonly SessionMessage.WithParts[],
  writtenBy: ReadonlyMap<string, DeviceId>,
): { at: Date; by: Stopper } | undefined {
  const stop = stops.findLast(
    ({ device, turn }) =>
      turn === undefined ||
      !messages.some(
        (message) =>
          message.id > turn &&
          writtenBy.get(message.id) !== device &&
          startsTurn(message),
      ),
  );
  return stop && { at: stop.at, by: stop.by };
}

/** The message that began a device's newest turn of a session. */
export function newestTurnOf(
  device: DeviceId,
  messages: readonly SessionMessage.WithParts[],
  writtenBy: ReadonlyMap<string, DeviceId>,
): StoreId.Message | undefined {
  return messages.findLast(
    (message) => writtenBy.get(message.id) === device && startsTurn(message),
  )?.id;
}
