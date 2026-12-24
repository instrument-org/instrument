import { phoneRequestLine } from "@instrument-org/shared";

import { type askOfKind } from "../../schemas/device-ask";
import { getCurrentDate } from "../get-current-date";
import { runningDevicesFolder } from "../local-records/held-copies";
import { isPhone } from "../records/device-file";

/** The turn asks this process has logged. */
const logged = new Set<string>();

/**
 * Logs when a turn a phone asks this Mac for first reaches it through the
 * workspace's folder, once per ask. The app logs the same request as it
 * arrives by iCloud's key-value store, with the same line
 * (`phone-request-timing.ts` in Studio), so the log says which came first.
 * A measurement alone: nothing waits for it or acts on it.
 */
export async function logPhoneRequest(
  ask: NonNullable<ReturnType<typeof askOfKind<"turn">>>,
): Promise<void> {
  if (process.platform !== "darwin" || logged.has(ask.id)) {
    return;
  }
  logged.add(ask.id);
  const arrivedAt = getCurrentDate();
  const { devicesDir } = runningDevicesFolder();
  if (await isPhone({ device: ask.from, devicesDir })) {
    console.info(
      phoneRequestLine({
        arrivedAt,
        askedAt: ask.at,
        by: "folder",
        message: ask.turn.message,
      }),
    );
  }
}
