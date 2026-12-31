import { eventIterator } from "@orpc/server";
import { z } from "zod";

import {
  askedWorkOn,
  chatsWorkedInHere,
  type WorkForElsewhere,
  workForElsewhere,
} from "../../lib/chat/running-on";
import { runsSchedules } from "../../lib/computers";
import { recordChanges } from "../../lib/record-changes";
import { runningDevicesFolder } from "../../lib/local-records/held-copies";
import { DEVICE_FILE_NAME } from "../../lib/records/device-file";
import {
  DEVICE_CONNECTIONS_FILE_NAME,
  ListedConnectionSchema,
} from "../../lib/records/device-connections-file";
import {
  DEVICE_MODELS_FILE_NAME,
  ListedModelSchema,
} from "../../lib/records/device-models-file";
import {
  DEVICE_NOTICES_FILE_NAME,
  DeviceNoticeFromSchema,
  noticesFromOtherDevices,
} from "../../lib/records/device-notices-file";
import { DEVICE_STATUS_FILE_NAME } from "../../lib/records/device-status-file";
import { isPhoneInUse } from "../../lib/records/in-use-file";
import { listWorkspaceDevices } from "../../lib/records/workspace-devices";
import { mayOtherComputersBeBehind } from "../../lib/schedule/run-schedules";
import { watchDevices } from "../../lib/synced-store/watch-devices";
import { type ChatId, ChatIdSchema } from "../../schemas/chat-id";
import { DeviceIdSchema } from "../../schemas/device-id";
import { StoreId } from "../../schemas/store-id";
import { base } from "../base";
import { distinct, liveRead } from "../live-read";
import { workspacePlaces } from "../../lib/workspace-places";

const WorkspaceDeviceSchema = z.object({
  /** The connections it lists; absent where it lists none this build can read. */
  connections: z.array(ListedConnectionSchema).optional(),
  device: DeviceIdSchema,
  form: z.enum(["desktop", "laptop"]).optional(),
  /** The same computer's other devices, which are not listed: an earlier or a second install there. */
  installs: z.array(DeviceIdSchema),
  /**
   * Set for another computer while its state here may be from before this one
   * was opened or woke, so one that is awake can read as asleep.
   */
  isBehind: z.literal(true).optional(),
  /** The models it lists; absent where it lists none this build can read. */
  models: z.array(ListedModelSchema).optional(),
  name: z.string(),
  platform: z.string(),
  /** Whether its app runs scheduled chats. */
  runsSchedules: z.boolean(),
  /** Epoch milliseconds. */
  seenAt: z.number().optional(),
  state: z
    .object({
      /** The app's version there. */
      app: z.string().optional(),
      /** Turns running there now, while it is awake. */
      busy: z.number().optional(),
      power: z.enum(["battery", "plugged-in"]).optional(),
      /** Epoch milliseconds. */
      since: z.number(),
      state: z.enum(["asleep", "awake", "closed"]),
      takesTasks: z.boolean(),
      takesTurns: z.boolean(),
    })
    .optional(),
  thisDevice: z.boolean(),
});

/**
 * How often the list is read again with nothing changed on disk, so a
 * computer that stopped writing its status reads as asleep once it is stale.
 */
const REREAD_EVERY_MS = 60_000;

/** Fires whenever a device's `device.json`, `status.json`, `models.json`, `connections.json` or `notices.json` changes, and once a minute, until `signal`. */
async function* deviceChanges(
  devicesDir: string,
  signal: AbortSignal | undefined,
): AsyncGenerator<void> {
  // In an object, so the loop reads what the listeners set since.
  const heard = { changed: false };
  let wake: (() => void) | undefined;
  const fire = () => {
    heard.changed = true;
    wake?.();
  };
  const stopWatch = watchDevices({
    devicesDir,
    isOurs: (name) =>
      name === DEVICE_FILE_NAME ||
      name === DEVICE_STATUS_FILE_NAME ||
      name === DEVICE_MODELS_FILE_NAME ||
      name === DEVICE_CONNECTIONS_FILE_NAME ||
      name === DEVICE_NOTICES_FILE_NAME,
    onChange: fire,
    // A watch that fails leaves the timer to catch up.
    onError: () => undefined,
    persistent: false,
    platform: process.platform,
  });
  const timer = setInterval(fire, REREAD_EVERY_MS);
  timer.unref();
  const aborted = () => wake?.();
  signal?.addEventListener("abort", aborted);
  try {
    while (!signal?.aborted) {
      if (heard.changed) {
        heard.changed = false;
        yield;
        continue;
      }
      await new Promise<void>((resolve) => {
        wake = resolve;
      });
      wake = undefined;
    }
  } finally {
    stopWatch();
    clearInterval(timer);
    signal?.removeEventListener("abort", aborted);
  }
}

/**
 * Every device using the workspace, this one first, with whether each
 * computer is awake, asleep or closed and the models and connections it
 * lists: Settings
 * › Computers, the message box's picker, and where scheduled chats run.
 */
const live = base
  .output(eventIterator(WorkspaceDeviceSchema.array()))
  .handler(async function* ({ signal }) {
    const { devicesDir } = runningDevicesFolder();
    const device = workspacePlaces().deviceId;
    yield* distinct(
      liveRead({
        changes: [deviceChanges(devicesDir, signal)],
        read: async () =>
          (await listWorkspaceDevices({ device, devicesDir })).map((each) => ({
            ...(each.connections === undefined
              ? {}
              : { connections: each.connections }),
            device: each.device,
            ...(each.form === undefined ? {} : { form: each.form }),
            installs: each.installs,
            ...(!each.thisDevice &&
              mayOtherComputersBeBehind() && { isBehind: true as const }),
            ...(each.models === undefined ? {} : { models: each.models }),
            name: each.name,
            platform: each.platform,
            runsSchedules: each.thisDevice || runsSchedules(each.state?.app),
            ...(each.seenAt === undefined
              ? {}
              : { seenAt: each.seenAt.getTime() }),
            ...(each.state === undefined
              ? {}
              : {
                  state: {
                    ...(each.state.app === undefined
                      ? {}
                      : { app: each.state.app }),
                    ...(each.state.busy === undefined
                      ? {}
                      : { busy: each.state.busy }),
                    ...(each.state.power === undefined
                      ? {}
                      : { power: each.state.power }),
                    since: each.state.since.getTime(),
                    state: each.state.state,
                    takesTasks: each.state.takesTasks,
                    takesTurns: each.state.takesTurns,
                  },
                }),
            thisDevice: each.thisDevice,
          })),
      }),
    );
  });

const AskedWorkSchema = z.object({
  /** Epoch milliseconds. */
  at: z.number(),
  chatId: ChatIdSchema,
  from: DeviceIdSchema,
  kind: z.enum(["task", "turn"]),
  sessionId: StoreId.SessionSchema.optional(),
  title: z.string().optional(),
});

/**
 * The tasks and chat turns another computer took from the workspace's chats
 * and is running now (`askedWorkOn`), for its page in Settings › Computers.
 * Read again whenever a computer's status changes, which it writes as a
 * turn starts or ends there, and once a minute.
 */
const running = base
  .input(z.object({ device: DeviceIdSchema }))
  .output(eventIterator(AskedWorkSchema.array()))
  .handler(async function* ({ context, input, signal }) {
    const { devicesDir } = runningDevicesFolder();
    yield* distinct(
      liveRead({
        changes: [deviceChanges(devicesDir, signal)],
        read: async () =>
          (await askedWorkOn(context.services.workspace, input.device)).map(
            ({ at, ...rest }) => ({
              at: at.getTime(),
              ...rest,
            }),
          ),
      }),
    );
  });

const WorkForElsewhereSchema = z.object({
  chatId: ChatIdSchema,
  from: z.string(),
  kind: z.enum(["task", "turn"]),
  sessionId: StoreId.SessionSchema,
  title: z.string().optional(),
  waitingFor: z.string().optional(),
});

/**
 * What this computer runs for the person's other devices
 * (`workForElsewhere`), for the card at the sidebar's foot. The chats
 * worked in lately are read once, and then each chat alone as it changes.
 */
const workHere = base
  .output(eventIterator(WorkForElsewhereSchema.array()))
  .handler(async function* ({ context, signal }) {
    const { workspace } = context.services;
    const work = new Map<ChatId, WorkForElsewhere[]>();
    const readChat = async (chatId: ChatId) => {
      const found = await workForElsewhere(workspace, chatId);
      if (found.length > 0) {
        work.set(chatId, found);
      } else {
        work.delete(chatId);
      }
    };
    // Subscribed before the first read, so nothing that lands during it is missed.
    const changes = recordChanges(signal, {
      keep: ({ kind }) => kind !== "messages" && kind !== "state",
      live: false,
    });
    yield* distinct(
      (async function* () {
        for (const chatId of await chatsWorkedInHere(workspace)) {
          await readChat(chatId);
        }
        yield [...work.values()].flat();
        for await (const batch of changes) {
          for (const chatId of new Set(batch.map(({ id }) => id))) {
            await readChat(chatId);
          }
          yield [...work.values()].flat();
        }
      })(),
    );
  });

/**
 * What the chats of the person's other computers tell them, while it is
 * fresh (`device-notices-file.ts`), for the computer they are using to show.
 */
const notices = base
  .output(eventIterator(DeviceNoticeFromSchema.array()))
  .handler(async function* ({ signal }) {
    const { devicesDir } = runningDevicesFolder();
    const device = workspacePlaces().deviceId;
    yield* distinct(
      liveRead({
        changes: [deviceChanges(devicesDir, signal)],
        read: () => noticesFromOtherDevices({ device, devicesDir }),
      }),
    );
  });

/**
 * Whether another of the person's computers says they are using it now and
 * shows them this one's notices.
 */
const inUseElsewhere = base.output(z.boolean()).handler(async () => {
  const { devicesDir } = runningDevicesFolder();
  const device = workspacePlaces().deviceId;
  return (await listWorkspaceDevices({ device, devicesDir })).some(
    ({ state, thisDevice }) =>
      !thisDevice && state?.inUse === true && state.showsNotices,
  );
});

/**
 * Whether the person has the app open on a phone or an iPad while another of
 * theirs could be told (`in-use-file.ts`).
 */
const phoneInUse = base
  .output(z.boolean())
  .handler(() =>
    isPhoneInUse({ devicesDir: runningDevicesFolder().devicesDir }),
  );

export const devices = {
  inUseElsewhere,
  live,
  notices,
  phoneInUse,
  running,
  workHere,
};
